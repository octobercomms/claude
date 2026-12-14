<?php
/**
 * Writer — turns the brief + the learned Context Pack into a structured, on-brand,
 * search- and AI-answer-optimised article.
 *
 * The whole premise of the product lives here: we don't ask the model to "write an
 * article", we give it the company's real knowledge and a tight editorial spec, and
 * make it draft inside those constraints. Output is strict JSON so the publisher can
 * place every field precisely.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Blog_Writer {

	/**
	 * Generate one article.
	 *
	 * @param array $args { @type string $topic Optional explicit topic/angle. }
	 * @return array|WP_Error Decoded article fields.
	 */
	public static function generate( array $args = array() ) {
		$brief = OctoberMI_Blog_Module::brief();
		$pack  = OctoberMI_Blog_Context_Pack::get();
		$topic = isset( $args['topic'] ) ? trim( (string) $args['topic'] ) : '';

		$word_target = max( 300, (int) $brief['word_target'] );
		// Room for the article AND the reasoning that precedes it: MODEL_DRAFT
		// thinks adaptively unless told not to, and max_tokens covers both. The
		// old ceiling counted the HTML only, so a long brief spent its budget
		// thinking and returned an article that stopped mid-tag.
		$max_tokens = min( OctoberMI_Claude::STRUCTURED_MAX, max( 6000, $word_target * 3 + 4000 ) );

		$request = array(
			'model'      => OctoberMI_Claude::MODEL_DRAFT,
			'max_tokens' => $max_tokens,
			// No temperature. MODEL_DRAFT rejects a non-default sampling value
			// with a 400, and voice is already specified in the system prompt.
			'system'     => self::system_prompt(),
			'messages'   => array(
				array( 'role' => 'user', 'content' => self::user_prompt( $brief, $pack, $topic ) ),
			),
			// The article is several thousand characters of HTML inside one
			// JSON string, and a model escaping that by hand gets it wrong
			// eventually. On 10 Dec 2026 it wrote the phrase the “people also
			// search for” box into the body with the quotes unescaped; the
			// value ended at character 2,612, the whole reply was rejected, and
			// a week's post was paid for and thrown away. With a schema the API
			// guarantees the reply parses, so that cannot happen again.
			'output_config' => array(
				'format' => array(
					'type'   => 'json_schema',
					'schema' => self::article_schema(),
				),
			),
		);

		$data = self::attempt( $request );
		if ( ! is_wp_error( $data ) ) {
			return $data;
		}

		// One retry, and only for a reply that arrived whole and could not be
		// read. Autopilot writes weekly, so a single unreadable reply used to
		// cost a post and seven days of silence; a second ask costs one call.
		// Deliberately NOT retried when the reply was cut off by the token
		// limit: the same budget produces the same truncation, so that is a
		// setting to change, not a dice roll to re-roll.
		if ( 'octobermi_writer_parse' !== $data->get_error_code() ) {
			return $data;
		}
		if ( 'max_tokens' === OctoberMI_Claude::last_stop_reason() ) {
			return $data;
		}
		OctoberMI_Log::error( 'blog.writer', 'Retrying the article once', array(
			'why' => $data->get_error_message(),
		) );
		return self::attempt( $request );
	}

	/** One article request, decoded, or a WP_Error naming what went wrong. */
	private static function attempt( array $request ) {
		$response = OctoberMI_Claude::complete( $request );
		if ( is_wp_error( $response ) ) {
			return $response;
		}
		$data = OctoberMI_Claude::json_from_reply( $response );
		if ( null === $data || empty( $data['title'] ) || empty( $data['body_html'] ) ) {
			$why = OctoberMI_Claude::parse_failure_message( $response );
			OctoberMI_Log::error( 'blog.writer', 'Unparseable article reply', array(
				'why'         => $why,
				'stop_reason' => OctoberMI_Claude::last_stop_reason(),
				'length'      => strlen( (string) $response ),
				'reply_head'  => OctoberMI_Claude::snippet( $response, 400 ),
			) );
			return new WP_Error( 'octobermi_writer_parse', sprintf(
				/* translators: %s: why the reply could not be read. */
				__( 'The model did not return a usable article. %s', 'october-mi' ),
				$why
			) );
		}
		return $data;
	}

	/**
	 * The shape every article reply must have.
	 *
	 * Mirrors the JSON block in user_prompt(), which stays because the schema
	 * constrains the shape and the prompt explains what each field is for.
	 *
	 * Structured outputs will not take minLength/maxLength or numeric bounds,
	 * and every object needs additionalProperties:false, so lengths stay in
	 * the prompt where they were always advisory anyway. Every property is
	 * listed in `required` so the publisher never has to test whether a key
	 * exists before reading it.
	 *
	 * @return array
	 */
	private static function article_schema() {
		$str = array( 'type' => 'string' );
		return array(
			'type'                 => 'object',
			'additionalProperties' => false,
			'required'             => array(
				'title', 'slug', 'meta_description', 'excerpt', 'body_html',
				'category', 'tags', 'faq', 'hero_image_prompt', 'internal_links_used',
			),
			'properties'           => array(
				'title'               => $str,
				'slug'                => $str,
				'meta_description'    => $str,
				'excerpt'             => $str,
				'body_html'           => $str,
				// '' when none of the site's categories fit. An enum would be
				// tempting here and is wrong: the list changes while a draft is
				// in flight, and a category that has just been renamed would
				// fail the schema rather than fall through to the default.
				'category'            => $str,
				'tags'                => array( 'type' => 'array', 'items' => $str ),
				'faq'                 => array(
					'type'  => 'array',
					'items' => array(
						'type'                 => 'object',
						'additionalProperties' => false,
						'required'             => array( 'q', 'a' ),
						'properties'           => array( 'q' => $str, 'a' => $str ),
					),
				),
				'hero_image_prompt'   => $str,
				'internal_links_used' => array( 'type' => 'array', 'items' => $str ),
			),
		);
	}

	// =====================================================================
	// Prompt
	// =====================================================================

	private static function system_prompt() {
		return implode( ' ', array(
			'You are a senior editor writing for a premium brand. You produce genuinely useful, specific, non-generic content that a knowledgeable human would be proud to publish.',
			'Rules:',
			'(1) Be concrete — use real examples, specifics from the company knowledge provided, and a clear point of view. Never pad or write filler.',
			'(2) Structure for both Google and AI answer engines: use question-style H2 headings, and put a direct 40–60 word answer immediately under each heading before you elaborate. Use lists and tables where they genuinely help.',
			'(3) Demonstrate expertise (E-E-A-T) in the brand\'s own voice.',
			'(4) NEVER invent statistics, studies, quotes, or sources. If you cannot support a number, do not state it. Do not fabricate citations.',
			'(5) Avoid hype / AI-tell phrasing (e.g. "in today\'s fast-paced world", "unlock", "elevate", "seamless", "game-changer", "industry-leading").',
			'(6) Weave in 2–4 of the provided internal links using natural anchor text; do not invent URLs.',
			'(7) Write in clean HTML using only these tags: h2, h3, p, ul, ol, li, strong, em, a, blockquote, table, thead, tbody, tr, th, td. No h1, no inline styles, no scripts.',
			'Output ONE JSON object and nothing else — no prose, no code fences.',
		) );
	}

	private static function user_prompt( array $brief, $pack, $topic ) {
		$knowledge = self::knowledge_block( $pack );
		$links     = self::links_block( $pack );
		$recent    = self::recent_titles_block();

		$author = '';
		if ( ! empty( $brief['author_id'] ) ) {
			$u = get_userdata( (int) $brief['author_id'] );
			if ( $u ) {
				$author = $u->display_name;
			}
		}

		$schema = <<<JSON
{
  "title": "specific, compelling, not clickbait",
  "slug": "kebab-case-url-slug",
  "meta_description": "150-160 characters, benefit-led",
  "excerpt": "one or two sentence standfirst",
  "body_html": "the full article as clean HTML (allowed tags only)",
  "category": "exactly one name from the category list below, copied character for character, or \"\" if none of them fit",
  "tags": ["3-6 relevant tags"],
  "faq": [{"q":"real question a reader/searcher would ask","a":"concise 40-60 word answer"}],
  "hero_image_prompt": "art-directed prompt for a bespoke hero image (no text in image)",
  "internal_links_used": ["the exact URLs you linked to"]
}
JSON;

		$parts = array();
		$parts[] = 'Write ONE article for this company. Return EXACTLY the JSON shape below (keep keys):';
		$parts[] = $schema;
		$parts[] = self::categories_block();
		$parts[] = "=== COMPANY KNOWLEDGE ===\n" . $knowledge;
		$parts[] = "=== BRIEF ===\n"
			. 'Topics/focus: ' . ( $brief['topics'] ? $brief['topics'] : '(infer from company knowledge)' ) . "\n"
			. 'Audience: ' . ( $brief['audience'] ? $brief['audience'] : '(infer)' ) . "\n"
			. 'Tone of voice: ' . ( $brief['tone'] ? $brief['tone'] : '(match the brand voice above)' ) . "\n"
			. 'Target length: ~' . (int) $brief['word_target'] . " words\n"
			. ( $author ? 'Bylined author: ' . $author . " (write in a way a named expert can stand behind)\n" : '' );
		$parts[] = "=== AVAILABLE INTERNAL LINKS (use 2-4, natural anchors) ===\n" . $links;
		$parts[] = "=== ALREADY PUBLISHED (choose a DIFFERENT, specific angle) ===\n" . $recent;
		if ( '' !== $topic ) {
			$parts[] = '=== REQUIRED TOPIC/ANGLE ===' . "\n" . $topic;
		} else {
			$parts[] = 'Choose the single strongest, most specific topic for this audience that has not already been covered above.';
		}

		return implode( "\n\n", $parts );
	}

	/**
	 * The categories the site already has, for the model to choose between.
	 *
	 * A list to pick from, never an invitation to invent one. A blog that
	 * coins a new category per post is worse than one that files everything
	 * under Uncategorized: the first looks deliberate and is not, and nobody
	 * notices until the archive has forty categories holding one post each.
	 * Uncategorized is excluded from the list, because offering it as a choice
	 * is offering the model the answer we are trying to stop it giving.
	 *
	 * Resolution happens in the publisher against this same set, so a name
	 * that comes back altered or invented falls through to the brief's default
	 * rather than creating a term.
	 */
	private static function categories_block() {
		$names = self::category_names();
		if ( empty( $names ) ) {
			return '=== CATEGORIES ===' . "\n" . 'This site has no categories to choose from. Return "" for category.';
		}
		return "=== CATEGORIES ===\n"
			. "Choose the ONE that fits best, copied exactly. Do not invent a category that is not on this list; return \"\" instead.\n"
			. '- ' . implode( "\n- ", $names );
	}

	/**
	 * Every category name on the site bar the default.
	 *
	 * Public because the publisher resolves against the same set: two lists
	 * that could disagree is how a model's valid answer becomes an invalid
	 * one between the prompt and the post.
	 *
	 * @return string[]
	 */
	public static function category_names() {
		$default = (int) get_option( 'default_category' );
		$terms   = get_terms( array(
			'taxonomy'   => 'category',
			'hide_empty' => false,
			'exclude'    => $default > 0 ? array( $default ) : array(),
			'number'     => 60,
		) );
		if ( is_wp_error( $terms ) || empty( $terms ) ) {
			return array();
		}
		return array_values( array_map( function ( $t ) { return $t->name; }, $terms ) );
	}

	private static function knowledge_block( $pack ) {
		if ( ! is_array( $pack ) ) {
			return '(The site has not been learned yet — infer carefully from the brief and do not invent specifics.)';
		}
		$out = array();
		foreach ( array( 'company_name', 'one_line', 'positioning', 'category' ) as $k ) {
			if ( ! empty( $pack[ $k ] ) ) {
				$out[] = ucfirst( str_replace( '_', ' ', $k ) ) . ': ' . ( is_array( $pack[ $k ] ) ? wp_json_encode( $pack[ $k ] ) : $pack[ $k ] );
			}
		}
		if ( ! empty( $pack['products'] ) ) {
			$names = array_filter( wp_list_pluck( (array) $pack['products'], 'name' ) );
			if ( $names ) {
				$out[] = 'Products/services: ' . implode( ', ', $names );
			}
		}
		if ( ! empty( $pack['icp'] ) && is_array( $pack['icp'] ) ) {
			$out[] = 'Ideal customer: ' . wp_json_encode( $pack['icp'] );
		}
		if ( ! empty( $pack['voice'] ) && is_array( $pack['voice'] ) ) {
			$out[] = 'Brand voice: ' . wp_json_encode( $pack['voice'] );
		}
		if ( ! empty( $pack['differentiators'] ) ) {
			$out[] = 'Differentiators: ' . implode( '; ', (array) $pack['differentiators'] );
		}
		return implode( "\n", $out );
	}

	private static function links_block( $pack ) {
		$links = ( is_array( $pack ) && ! empty( $pack['internal_links'] ) ) ? (array) $pack['internal_links'] : array();
		if ( empty( $links ) ) {
			return '(none available)';
		}
		$rows = array();
		foreach ( array_slice( $links, 0, 25 ) as $l ) {
			if ( empty( $l['url'] ) ) {
				continue;
			}
			$rows[] = '- ' . ( isset( $l['title'] ) ? $l['title'] : '' ) . ' — ' . $l['url'];
		}
		return implode( "\n", $rows );
	}

	private static function recent_titles_block() {
		$posts = get_posts( array(
			'post_type'        => 'post',
			'post_status'      => array( 'publish', 'draft', 'future', 'pending' ),
			'numberposts'      => 20,
			'orderby'          => 'date',
			'order'            => 'DESC',
			'suppress_filters' => false,
			'fields'           => 'ids',
		) );
		if ( empty( $posts ) ) {
			return '(none)';
		}
		$titles = array();
		foreach ( $posts as $id ) {
			$titles[] = '- ' . get_the_title( $id );
		}
		return implode( "\n", $titles );
	}

}
