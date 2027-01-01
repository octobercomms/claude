<?php
/**
 * Claude client — the single place the plugin talks to a model.
 *
 * Two backends, chosen automatically from Settings:
 *
 *   1. DIRECT (standalone / "use my own key"): the site calls the Anthropic API
 *      directly with a key stored — encrypted at rest — in this plugin. The key
 *      is read server-side only and is never sent to the browser or logged.
 *
 *   2. PROXIED (managed / "use an October-managed key"): the site NEVER holds a
 *      raw key. It signs a request with its pairing secret and the platform
 *      performs the model call on its behalf, returning normalised text. This is
 *      what makes managed keys revocable: October rotates the site's
 *      refresh_secret from its dashboard and every call from that site stops —
 *      no key was ever left on the client's server to keep spending.
 *
 * All calls are meant to run inside background jobs, never in a page request:
 * the timeouts here are long by web standards on purpose.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Claude {

	const API_URL     = 'https://api.anthropic.com/v1/messages';
	const API_VERSION = '2023-06-01';

	/** Sensible model defaults; each can be overridden per call. */
	const MODEL_FAST   = 'claude-haiku-4-5-20251001'; // triage / cheap passes
	const MODEL_DRAFT  = 'claude-sonnet-5';           // drafting
	const MODEL_POLISH = 'claude-opus-5';             // final editorial polish

	/**
	 * Token budgets for a step that must return a complete JSON object.
	 *
	 * MODEL_DRAFT and MODEL_POLISH run adaptive thinking whenever `thinking` is
	 * absent from the request, and max_tokens caps thinking plus visible text
	 * together. A budget sized for the JSON alone therefore gets spent on
	 * reasoning and the object is cut off mid-string, which is what broke the
	 * blog profile step: 2200 tokens, no JSON that parsed, and an error that
	 * blamed the parser. Headroom is only billed when it is used, so these are
	 * set well above what the output needs.
	 *
	 * STRUCTURED_MAX is the ceiling the platform proxy also allows; raising
	 * this past that silently clamps on the managed-key path.
	 */
	const STRUCTURED_MAX = 16000;

	/** Stop reason from the most recent complete(); see last_stop_reason(). */
	private static $last_stop_reason = '';

	/**
	 * Can we make a model call at all right now?
	 * True when a managed key is available (paired + platform key source), or a
	 * local key has been entered.
	 */
	public static function available() {
		if ( OctoberMI_Settings::is_managed_key() ) {
			return true;
		}
		return '' !== (string) OctoberMI_Settings::get( 'claude_api_key' );
	}

	/** Human label for which backend is active, for the admin UI. */
	public static function backend_label() {
		if ( OctoberMI_Settings::is_managed_key() ) {
			return __( 'October-managed key (via platform)', 'october-mi' );
		}
		if ( '' !== (string) OctoberMI_Settings::get( 'claude_api_key' ) ) {
			return __( 'Your own Claude API key', 'october-mi' );
		}
		return __( 'Not configured', 'october-mi' );
	}

	/**
	 * Run a completion.
	 *
	 * @param array $args {
	 *   @type string       $model       Model id (defaults to MODEL_DRAFT).
	 *   @type string       $system      Optional system prompt.
	 *   @type array        $messages    Anthropic-format messages array.
	 *   @type int          $max_tokens  Defaults to 4096.
	 *   @type float        $temperature Optional.
	 *   @type array        $output_config Optional structured-output spec,
	 *                      { format: { type: 'json_schema', schema: [...] } }.
	 *                      Any step that returns JSON should send one: it is
	 *                      the difference between the API guaranteeing a reply
	 *                      that parses and the model hand-escaping thousands
	 *                      of characters of HTML inside a JSON string, which
	 *                      it gets wrong eventually.
	 * }
	 * @return string|WP_Error Concatenated text, or WP_Error on failure.
	 */
	public static function complete( array $args ) {
		self::$last_stop_reason = '';
		$result = self::dispatch( $args );

		// A schema is an improvement, never a precondition. If the API or the
		// platform will not take output_config — an older Corbel build, an older
		// API version, a model that does not support it — ask again without
		// it. The reply then has to be parsed the old way, which is what
		// json_from_reply and repair_json are still there for.
		if ( is_wp_error( $result ) && ! empty( $args['output_config'] ) && self::schema_was_rejected( $result ) ) {
			OctoberMI_Log::error( 'claude', 'Structured output refused; retrying without the schema', array(
				'why' => $result->get_error_message(),
			) );
			unset( $args['output_config'] );
			self::$last_stop_reason = '';
			return self::dispatch( $args );
		}
		return $result;
	}

	/** Send to whichever backend this site is configured for. */
	private static function dispatch( array $args ) {
		if ( OctoberMI_Settings::is_managed_key() ) {
			return self::complete_via_platform( $args );
		}
		return self::complete_direct( $args );
	}

	/**
	 * Was the schema what the request was refused for?
	 *
	 * Narrow on purpose. A refusal about the messages, the model or the token
	 * budget is a real fault and retrying it only bills for the same failure
	 * twice.
	 */
	private static function schema_was_rejected( $error ) {
		$msg = is_wp_error( $error ) ? $error->get_error_message() : (string) $error;
		return (bool) preg_match( '/output_config|output_format|json_schema|structured output/i', $msg );
	}

	/**
	 * Why the model stopped on the most recent complete() call.
	 *
	 * 'max_tokens' means the reply was cut off mid-sentence. Empty means the
	 * backend did not report one, which is the normal case on the managed path
	 * until the platform redeploys with stop_reason in its envelope — so never
	 * read an empty value as "finished cleanly".
	 *
	 * Held in a static rather than returned, because complete() returns the
	 * reply text and three call sites rely on that. One model call runs at a
	 * time inside a request or background job, so there is nothing to race.
	 */
	public static function last_stop_reason() {
		return self::$last_stop_reason;
	}

	/**
	 * Does this reply look like JSON that stopped mid-structure?
	 *
	 * The authoritative signal is stop_reason, but it is not always there, so
	 * this reads the text itself: walk the reply from the first bracket,
	 * tracking string and escape state, and report whether it ended inside a
	 * string or with structure still open. Tracking string state is the whole
	 * point — a brace inside a value ("the {old} mill") would fool a counter.
	 */
	public static function looks_truncated( $text ) {
		$t = self::strip_fences( $text );
		$start = strcspn( $t, '{[' );
		if ( $start >= strlen( $t ) ) {
			return false; // No JSON was ever started; that is a different fault.
		}
		$depth  = 0;
		$in_str = false;
		$esc    = false;
		$len    = strlen( $t );
		// Byte-wise is safe for structure: UTF-8 continuation bytes are >= 0x80
		// and never collide with the ASCII characters tested here.
		for ( $i = $start; $i < $len; $i++ ) {
			$ch = $t[ $i ];
			if ( $in_str ) {
				if ( $esc ) {
					$esc = false;
				} elseif ( '\\' === $ch ) {
					$esc = true;
				} elseif ( '"' === $ch ) {
					$in_str = false;
				}
				continue;
			}
			if ( '"' === $ch ) {
				$in_str = true;
			} elseif ( '{' === $ch || '[' === $ch ) {
				$depth++;
			} elseif ( '}' === $ch || ']' === $ch ) {
				$depth--;
			}
		}
		return $in_str || $depth > 0;
	}

	/**
	 * A message that names why a reply could not be read as JSON.
	 *
	 * The old message quoted 180 characters of the reply and nothing else,
	 * which looked like evidence while telling you nothing: a reply cut off by
	 * the token limit and a reply that was never JSON produced the same text.
	 * Every branch here states which of those happened.
	 */
	public static function parse_failure_message( $reply ) {
		$raw = (string) $reply;
		if ( '' === trim( $raw ) ) {
			return __( 'The model returned an empty reply.', 'october-mi' );
		}
		$len  = function_exists( 'mb_strlen' ) ? mb_strlen( $raw ) : strlen( $raw );
		$stop = self::last_stop_reason();

		if ( 'max_tokens' === $stop || self::looks_truncated( $raw ) ) {
			return sprintf(
				/* translators: 1: character count, 2: stop reason reported by the API. */
				__( 'The model ran out of room and its reply was cut off before the JSON closed (%1$s characters back, stop reason: %2$s). This step needs a higher token limit, not a retry.', 'october-mi' ),
				number_format_i18n( $len ),
				'' !== $stop ? $stop : __( 'not reported', 'october-mi' )
			);
		}

		// "Syntax error" over ten thousand characters is not something anyone
		// can act on, so say which character and show it.
		$fault = self::json_fault( self::strip_fences( $raw ) );
		if ( $fault ) {
			return sprintf(
				/* translators: 1: character count, 2: what is wrong, 3: position, 4: the surrounding text. */
				__( 'The reply arrived complete but is not valid JSON (%1$s characters): %2$s, at character %3$s. Around it: “…%4$s…”', 'october-mi' ),
				number_format_i18n( $len ),
				$fault['reason'],
				number_format_i18n( $fault['offset'] ),
				$fault['context']
			);
		}
		json_decode( self::strip_fences( $raw ), true );
		return sprintf(
			/* translators: 1: character count, 2: JSON error, 3: excerpt of the reply. */
			__( 'The reply arrived complete but is not valid JSON (%1$s characters, %2$s). It began: “%3$s”', 'october-mi' ),
			number_format_i18n( $len ),
			json_last_error_msg(),
			self::snippet( $raw, 180 )
		);
	}

	/** One line of a reply, whitespace collapsed, for a log or a message. */
	public static function snippet( $text, $limit = 180 ) {
		$s = trim( preg_replace( '/\s+/u', ' ', (string) $text ) );
		if ( function_exists( 'mb_substr' ) ) {
			return mb_substr( $s, 0, (int) $limit );
		}
		return substr( $s, 0, (int) $limit );
	}

	/** Drop a ```json fence, as json_from_reply does, so both see one shape. */
	private static function strip_fences( $text ) {
		$t = trim( (string) $text );
		$t = preg_replace( '/^\s*```[a-zA-Z0-9]*\s*/', '', $t );
		return preg_replace( '/\s*```\s*$/', '', $t );
	}

	/** Convenience: a single user prompt. */
	public static function ask( $prompt, array $opts = array() ) {
		$opts['messages'] = array(
			array( 'role' => 'user', 'content' => (string) $prompt ),
		);
		return self::complete( $opts );
	}

	// =====================================================================
	// Backends
	// =====================================================================

	private static function build_body( array $args ) {
		$body = array(
			'model'      => ! empty( $args['model'] ) ? (string) $args['model'] : self::MODEL_DRAFT,
			'max_tokens' => isset( $args['max_tokens'] ) ? (int) $args['max_tokens'] : 4096,
			'messages'   => isset( $args['messages'] ) && is_array( $args['messages'] ) ? $args['messages'] : array(),
		);
		if ( ! empty( $args['system'] ) ) {
			$body['system'] = (string) $args['system'];
		}
		if ( isset( $args['temperature'] ) ) {
			$body['temperature'] = (float) $args['temperature'];
		}
		// Structured outputs: a JSON Schema the API guarantees the reply obeys.
		// See complete()'s note on why a step that returns JSON should send one.
		if ( ! empty( $args['output_config'] ) && is_array( $args['output_config'] ) ) {
			$body['output_config'] = $args['output_config'];
		}
		return $body;
	}

	private static function complete_direct( array $args ) {
		$key = (string) OctoberMI_Settings::get( 'claude_api_key' );
		if ( '' === $key ) {
			return new WP_Error( 'octobermi_no_key', __( 'No Claude API key is configured.', 'october-mi' ) );
		}

		$body = self::build_body( $args );
		$response = wp_remote_post( self::API_URL, array(
			// Runs in a background job; large drafts can take a while.
			'timeout' => 120,
			'headers' => array(
				'content-type'      => 'application/json',
				'x-api-key'         => $key,
				'anthropic-version' => self::API_VERSION,
			),
			'body'    => wp_json_encode( $body ),
		) );

		$text = self::parse_anthropic( $response );

		// Record token usage for the monthly cost estimate/cap.
		if ( ! is_wp_error( $text ) && ! is_wp_error( $response ) ) {
			$decoded = json_decode( wp_remote_retrieve_body( $response ), true );
			if ( is_array( $decoded ) && ! empty( $decoded['usage'] ) ) {
				OctoberMI_Usage::record(
					isset( $decoded['model'] ) ? $decoded['model'] : $body['model'],
					isset( $decoded['usage']['input_tokens'] ) ? (int) $decoded['usage']['input_tokens'] : 0,
					isset( $decoded['usage']['output_tokens'] ) ? (int) $decoded['usage']['output_tokens'] : 0
				);
			}
		}

		return $text;
	}

	private static function complete_via_platform( array $args ) {
		// The raw key never touches this site. Send the request spec; the
		// platform enforces its own model allow-list and holds the key.
		$response = OctoberMI_Client::send(
			'generate',
			array( 'request' => self::build_body( $args ) ),
			'ai.generate',
			// Generation runs in a background job — allow a long timeout.
			array( 'blocking' => true, 'retries' => 1, 'timeout' => 120 )
		);

		if ( is_wp_error( $response ) ) {
			return $response;
		}
		$code = (int) wp_remote_retrieve_response_code( $response );
		$data = json_decode( wp_remote_retrieve_body( $response ), true );

		if ( $code < 200 || $code >= 300 ) {
			$msg = ( is_array( $data ) && ! empty( $data['message'] ) )
				? $data['message']
				: __( 'The platform declined the generation request.', 'october-mi' );
			// 401/403/409 here means the pairing was revoked from the October side.
			if ( in_array( $code, array( 401, 403, 409 ), true ) ) {
				$msg = __( 'The platform connection was revoked. Re-pair the site or switch to your own Claude API key.', 'october-mi' );
			}
			return new WP_Error( 'octobermi_platform_generate', $msg );
		}

		// A platform build that predates stop_reason in the envelope leaves this
		// empty, so the text-based truncation check stays load-bearing on this
		// path rather than being a backstop.
		if ( is_array( $data ) && ! empty( $data['stop_reason'] ) ) {
			self::$last_stop_reason = (string) $data['stop_reason'];
		}

		// What this site has spent this month on the key October manages. The
		// site cannot work this out for itself — it never sees the key, the
		// model's usage figures or the prices — so the platform reports it
		// with each generation. Absent on an older platform build, which is
		// why the screen treats a missing figure as missing rather than zero.
		if ( is_array( $data ) && ! empty( $data['spend'] ) ) {
			OctoberMI_Usage::record_platform( $data['spend'] );
		}

		// Be tolerant of the platform's envelope shape ({text}, an Anthropic
		// message object, {completion}, …) so a minor contract drift on the Corbel
		// side doesn't silently yield empty output.
		return self::text_from_payload( $data );
	}

	/**
	 * Pull assistant text out of whatever shape a backend returned:
	 * a plain string, {text}, {completion}, {output_text}, or an Anthropic
	 * message object with a content[] array.
	 */
	public static function text_from_payload( $data ) {
		if ( is_string( $data ) ) {
			return $data;
		}
		if ( ! is_array( $data ) ) {
			return '';
		}
		foreach ( array( 'text', 'completion', 'output_text', 'output', 'result' ) as $k ) {
			if ( isset( $data[ $k ] ) && is_string( $data[ $k ] ) && '' !== $data[ $k ] ) {
				return $data[ $k ];
			}
		}
		if ( ! empty( $data['content'] ) && is_array( $data['content'] ) ) {
			$text = '';
			foreach ( $data['content'] as $block ) {
				if ( isset( $block['text'] ) ) {
					$text .= $block['text'];
				}
			}
			if ( '' !== $text ) {
				return $text;
			}
		}
		return '';
	}

	/**
	 * Extract a JSON value from a model reply that may be wrapped in prose or
	 * ```json fences, or be a bare object/array. Returns array|null.
	 */
	public static function json_from_reply( $text ) {
		$t = trim( (string) $text );
		if ( '' === $t ) {
			return null;
		}
		// Strip a leading ```json / ``` fence and trailing ```.
		$t = preg_replace( '/^\s*```[a-zA-Z0-9]*\s*/', '', $t );
		$t = preg_replace( '/\s*```\s*$/', '', $t );

		$decoded = json_decode( $t, true );
		if ( is_array( $decoded ) ) {
			return $decoded;
		}
		// Fall back to the widest {...} or [...] span in the text.
		$candidates = array();
		$oo = strpos( $t, '{' );
		$oc = strrpos( $t, '}' );
		if ( false !== $oo && false !== $oc && $oc > $oo ) {
			$candidates[] = substr( $t, $oo, $oc - $oo + 1 );
		}
		$ao = strpos( $t, '[' );
		$ac = strrpos( $t, ']' );
		if ( false !== $ao && false !== $ac && $ac > $ao ) {
			$candidates[] = substr( $t, $ao, $ac - $ao + 1 );
		}
		foreach ( $candidates as $c ) {
			$decoded = json_decode( $c, true );
			if ( is_array( $decoded ) ) {
				return $decoded;
			}
		}
		// Last resort: repair the faults a model reliably makes when it has to
		// put a long HTML document inside a JSON string, then try again.
		foreach ( array_merge( array( $t ), $candidates ) as $c ) {
			$decoded = json_decode( self::repair_json( $c ), true );
			if ( is_array( $decoded ) ) {
				return $decoded;
			}
		}
		return null;
	}

	/**
	 * Repair the two faults that make an otherwise complete reply invalid.
	 *
	 * A 1,400-word article is several thousand characters of HTML living
	 * inside one JSON string, and that is where this breaks:
	 *
	 *   a raw newline or tab inside a string. JSON requires \n and \t, but a
	 *   model laying out readable HTML writes real line breaks. This is the
	 *   common one, and the reply is otherwise perfectly well formed.
	 *
	 *   a trailing comma before } or ], which JSON does not allow.
	 *
	 * Both are rewritten here rather than thrown away, because the article is
	 * sitting right there and the alternative is to bill for it twice.
	 *
	 * What this deliberately does NOT repair is an unescaped double quote
	 * inside a value (`<a href="x">` written raw). From the outside that is
	 * indistinguishable from the string ending early, so any fix would be a
	 * guess at where the author meant the value to stop, and a wrong guess
	 * silently truncates the article mid-sentence. json_fault() names that
	 * case instead.
	 */
	public static function repair_json( $text ) {
		$t      = (string) $text;
		$len    = strlen( $t );
		$out    = '';
		$in_str = false;
		$esc    = false;
		for ( $i = 0; $i < $len; $i++ ) {
			$ch = $t[ $i ];
			if ( $in_str ) {
				if ( $esc ) {
					$out .= $ch;
					$esc  = false;
					continue;
				}
				if ( '\\' === $ch ) {
					$out .= $ch;
					$esc  = true;
					continue;
				}
				if ( '"' === $ch ) {
					$out   .= $ch;
					$in_str = false;
					continue;
				}
				if ( "\n" === $ch ) { $out .= '\\n'; continue; }
				if ( "\r" === $ch ) { $out .= '\\r'; continue; }
				if ( "\t" === $ch ) { $out .= '\\t'; continue; }
				// Any other C0 control byte is illegal unescaped; \u-escape it.
				if ( ord( $ch ) < 0x20 ) {
					$out .= sprintf( '\\u%04x', ord( $ch ) );
					continue;
				}
				$out .= $ch;
				continue;
			}
			if ( '"' === $ch ) {
				$in_str = true;
			}
			$out .= $ch;
		}
		// Trailing comma before a close, outside strings. Done on the repaired
		// text, where every string is now free of stray punctuation.
		return preg_replace( '/,(\s*[}\]])/', '$1', $out );
	}

	/**
	 * Where the JSON first goes wrong, in words.
	 *
	 * json_last_error_msg() says "Syntax error" and nothing else, which is how
	 * a 10,000-character reply becomes an unanswerable question. This walks the
	 * text and reports the first offending character with the text either side,
	 * so the fault is a thing you can look at.
	 *
	 * @return array|null  {offset, reason, context} or null if nothing is found.
	 */
	public static function json_fault( $text ) {
		$t      = (string) $text;
		$len    = strlen( $t );
		$in_str     = false;
		$esc        = false;
		$depth      = 0;
		$last_close = null; // Offset of the quote that closed the last string.
		for ( $i = 0; $i < $len; $i++ ) {
			$ch = $t[ $i ];
			if ( $in_str ) {
				if ( $esc ) {
					$esc = false;
					continue;
				}
				if ( '\\' === $ch ) {
					$esc = true;
					continue;
				}
				if ( '"' === $ch ) {
					$in_str     = false;
					$last_close = $i;
					continue;
				}
				if ( ord( $ch ) < 0x20 ) {
					$name = "\n" === $ch ? 'line break' : ( "\t" === $ch ? 'tab' : 'control character' );
					return array(
						'offset'  => $i,
						'reason'  => sprintf(
							/* translators: 1: the kind of character found. */
							__( 'a raw %s inside a text value, which JSON does not allow unescaped', 'october-mi' ),
							$name
						),
						'context' => self::around( $t, $i ),
					);
				}
				continue;
			}
			if ( '"' === $ch ) {
				$in_str = true;
				continue;
			}
			if ( '{' === $ch || '[' === $ch ) {
				$depth++;
				continue;
			}
			if ( '}' === $ch || ']' === $ch ) {
				$depth--;
				continue;
			}
			if ( ',' === $ch || ':' === $ch || '' === trim( $ch ) ) {
				continue;
			}
			// Anything else out here is either a literal (true/false/null or a
			// number) or the tell-tale of an unescaped quote: the string ended
			// early and its remaining content is now sitting in the structure.
			// `"<a href="https://x">"` balances its quotes, so the scan above
			// sees nothing wrong — but `https://x` out here is not JSON.
			if ( preg_match( '/\G(true|false|null|-?\d+(\.\d+)?([eE][+-]?\d+)?)/', $t, $m, 0, $i ) ) {
				$i += strlen( $m[0] ) - 1;
				continue;
			}
			return array(
				'offset'  => null !== $last_close ? $last_close : $i,
				'reason'  => __( 'a double quote inside the content that was not escaped, so a text value ended early', 'october-mi' ),
				'context' => self::around( $t, null !== $last_close ? $last_close : $i ),
			);
		}
		if ( $in_str ) {
			return array(
				'offset'  => $len,
				'reason'  => __( 'a text value that is never closed — usually a double quote inside the content that was not escaped', 'october-mi' ),
				'context' => self::around( $t, $len ),
			);
		}
		if ( 0 !== $depth ) {
			return array(
				'offset'  => $len,
				'reason'  => sprintf(
					/* translators: %d: how many brackets are unbalanced. */
					__( '%d unclosed bracket(s) at the end', 'october-mi' ),
					abs( $depth )
				),
				'context' => self::around( $t, $len ),
			);
		}
		return null;
	}

	/** A readable window of text either side of an offset. */
	private static function around( $text, $offset, $span = 60 ) {
		$start = max( 0, $offset - $span );
		$slice = substr( (string) $text, $start, $span * 2 );
		return trim( preg_replace( '/\s+/u', ' ', $slice ) );
	}

	/** Turn an Anthropic /v1/messages response into text or a WP_Error. */
	private static function parse_anthropic( $response ) {
		if ( is_wp_error( $response ) ) {
			return $response;
		}
		$code = (int) wp_remote_retrieve_response_code( $response );
		$data = json_decode( wp_remote_retrieve_body( $response ), true );

		if ( $code < 200 || $code >= 300 ) {
			$msg = ( is_array( $data ) && isset( $data['error']['message'] ) )
				? $data['error']['message']
				/* translators: %d: HTTP status code. */
				: sprintf( __( 'Claude API error (HTTP %d).', 'october-mi' ), $code );
			return new WP_Error( 'octobermi_claude_http', $msg );
		}

		if ( is_array( $data ) && ! empty( $data['stop_reason'] ) ) {
			self::$last_stop_reason = (string) $data['stop_reason'];
		}

		$text = '';
		if ( is_array( $data ) && ! empty( $data['content'] ) && is_array( $data['content'] ) ) {
			foreach ( $data['content'] as $block ) {
				if ( isset( $block['type'], $block['text'] ) && 'text' === $block['type'] ) {
					$text .= $block['text'];
				}
			}
		}
		return $text;
	}
}
