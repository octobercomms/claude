<?php
/**
 * Topic planner — the pillar/cluster content plan.
 *
 * Instead of choosing a topic ad hoc each time, the engine builds a plan of
 * specific, clustered titles grounded in the company's own knowledge, then works
 * through it one post per cycle and never repeats. This is what gives the blog
 * topical authority rather than a scatter of one-off posts.
 *
 * Standalone, topics come from the company knowledge (no invented search
 * volumes). When connected, the platform can enrich the plan with real
 * keyword/SERP data (see the Corbel brief) — this class stays the store either way.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Blog_Planner {

	const OPTION   = 'octobermi_blog_plan';
	const JOB_TYPE = 'blog_plan';

	/** @return array plan items: { title, angle, cluster, status, created }. */
	public static function all() {
		$plan = get_option( self::OPTION, array() );
		return is_array( $plan ) ? $plan : array();
	}

	/**
	 * The distinct pillars in the plan, in the order they first appear.
	 *
	 * These are what the categories should be. The planner is already asked
	 * for "~12 topics organised into 3-4 clusters", so a site's category
	 * scheme has been generated every time anyone pressed Plan; it was simply
	 * stored as a label on each row and never used as anything.
	 *
	 * Deriving the proposal from here rather than asking the model a second
	 * question is deliberate. Two prompts about the same site will disagree,
	 * and then the plan says one thing and the archive says another.
	 *
	 * @return string[]
	 */
	public static function clusters() {
		$out  = array();
		$seen = array();
		foreach ( self::all() as $item ) {
			$name = isset( $item['cluster'] ) ? trim( (string) $item['cluster'] ) : '';
			if ( '' === $name ) {
				continue;
			}
			$key = strtolower( $name );
			if ( isset( $seen[ $key ] ) ) {
				continue;
			}
			$seen[ $key ] = true;
			$out[]        = $name;
		}
		return $out;
	}

	/**
	 * Which pillar a written post came from, if the plan still records it.
	 *
	 * Used to suggest a name when posts keep failing to find a category: the
	 * pillar they were planned under is a better first guess than anything
	 * worked out afresh from their titles, and it costs nothing.
	 *
	 * @param int $post_id
	 * @return string '' when the post is not in the plan or has no pillar.
	 */
	public static function cluster_for_post( $post_id ) {
		$post_id = (int) $post_id;
		if ( $post_id <= 0 ) {
			return '';
		}
		foreach ( self::all() as $item ) {
			if ( isset( $item['post_id'] ) && (int) $item['post_id'] === $post_id ) {
				return isset( $item['cluster'] ) ? trim( (string) $item['cluster'] ) : '';
			}
		}
		return '';
	}

	public static function queued() {
		return array_values( array_filter( self::all(), function ( $i ) {
			return empty( $i['status'] ) || 'queued' === $i['status'];
		} ) );
	}

	public static function start() {
		return OctoberMI_Jobs::enqueue( self::JOB_TYPE, array() );
	}

	/** Wipe the whole plan (e.g. to re-plan after re-learning the site). */
	public static function clear() {
		delete_option( self::OPTION );
	}

	/**
	 * Drop the topics that have not been written, keeping the record of those
	 * that have.
	 *
	 * clear() is the destructive one, and it was the only option on the
	 * screen: a button sitting permanently beside "Add more topics" that also
	 * deleted every row connecting a post to the plan it came from. Under a
	 * screen where that record is what answers "where did this post come
	 * from", one click lost it. Re-planning only ever needs the unwritten
	 * ones gone.
	 *
	 * @return int How many topics were dropped.
	 */
	public static function clear_unwritten() {
		$plan = self::all();
		$keep = array_values( array_filter( $plan, function ( $i ) {
			return isset( $i['status'] ) && 'used' === $i['status'];
		} ) );
		$gone = count( $plan ) - count( $keep );
		if ( $gone > 0 ) {
			update_option( self::OPTION, $keep, false );
		}
		return $gone;
	}

	/**
	 * Reserve the next unused topic and return it as a writer-ready string, or ''
	 * if the plan is dry. Marking used at claim time (rather than after the post
	 * is written) prevents two overlapping generate runs from picking the same
	 * topic and producing duplicate articles.
	 */
	public static function claim_next() {
		$plan = self::all();
		foreach ( $plan as $i => $item ) {
			if ( empty( $item['status'] ) || 'queued' === $item['status'] ) {
				$plan[ $i ]['status'] = 'used';
				update_option( self::OPTION, $plan, false );

				$topic = $item['title'];
				if ( ! empty( $item['angle'] ) ) {
					$topic .= ' — ' . $item['angle'];
				}
				return $topic;
			}
		}
		return '';
	}

	/**
	 * Put a claimed topic back in the queue.
	 *
	 * claim_next() marks a topic used before the article exists, so two runs
	 * cannot write the same post. The cost is that a run which then fails
	 * takes the topic down with it: the plan shows "Written" with nothing
	 * behind it, and the only way back is to rebuild the plan. So every exit
	 * from a generate job that did not produce a post releases the claim.
	 *
	 * @param string $topic The topic string returned by claim_next().
	 * @return bool Whether a row was released.
	 */
	public static function release( $topic ) {
		$plan = self::all();
		$i    = self::find_claimed( $plan, $topic );
		if ( null === $i ) {
			return false;
		}
		$plan[ $i ]['status'] = 'queued';
		unset( $plan[ $i ]['post_id'], $plan[ $i ]['written'] );
		update_option( self::OPTION, $plan, false );
		return true;
	}

	/**
	 * Record which post a claimed topic became.
	 *
	 * Without this the plan can say "Written" and nothing more: no way to open
	 * the post, no way to see whether it is a draft or live. The row is the
	 * only place the two are connected, because the post itself does not know
	 * which plan item it came from.
	 *
	 * @param string $topic   The topic string returned by claim_next().
	 * @param int    $post_id The post that was created from it.
	 * @return bool Whether a row was updated.
	 */
	public static function mark_written( $topic, $post_id ) {
		$post_id = (int) $post_id;
		if ( $post_id <= 0 ) {
			return false;
		}
		$plan = self::all();
		$i    = self::find_claimed( $plan, $topic );
		if ( null === $i ) {
			return false;
		}
		$plan[ $i ]['post_id'] = $post_id;
		$plan[ $i ]['written'] = time();
		update_option( self::OPTION, $plan, false );
		return true;
	}

	/**
	 * Put one row back in the queue by its position in the plan.
	 *
	 * release() only fires from a run that is still in progress. A row stranded
	 * before that existed — or whose post has since been deleted — stays
	 * "Written" forever with nothing behind it, and the only cure was to clear
	 * the whole plan. This is the per-row cure.
	 *
	 * @param int $index Position in the plan as stored.
	 * @return bool Whether a row was requeued.
	 */
	public static function requeue( $index ) {
		$plan  = self::all();
		$index = (int) $index;
		if ( ! isset( $plan[ $index ] ) ) {
			return false;
		}
		$plan[ $index ]['status'] = 'queued';
		unset( $plan[ $index ]['post_id'], $plan[ $index ]['written'] );
		update_option( self::OPTION, $plan, false );
		return true;
	}

	/**
	 * Index of the claimed row a topic string refers to, or null.
	 *
	 * Matches on the title, which is what claim_next() hands out (with the
	 * angle appended), because a job only ever carries the topic string.
	 *
	 * @param array  $plan  The plan as stored.
	 * @param string $topic The topic string returned by claim_next().
	 * @return int|null
	 */
	private static function find_claimed( array $plan, $topic ) {
		$topic = trim( (string) $topic );
		if ( '' === $topic ) {
			return null;
		}
		foreach ( $plan as $i => $item ) {
			if ( empty( $item['title'] ) || 'used' !== ( isset( $item['status'] ) ? $item['status'] : '' ) ) {
				continue;
			}
			$full = $item['title'];
			if ( ! empty( $item['angle'] ) ) {
				$full .= ' — ' . $item['angle'];
			}
			if ( $full === $topic || $item['title'] === $topic ) {
				return $i;
			}
		}
		return null;
	}

	/**
	 * When each queued topic is expected to be written.
	 *
	 * The plan is worked through one topic per run, in order, so the nth
	 * queued topic lands n cadences after the next run. That is arithmetic,
	 * not a promise: WP-Cron only fires when the site gets a request, so on a
	 * quiet site every date slips together. Hence "expected", and hence the
	 * clamp below.
	 *
	 * A next run already in the past means cron has not fired yet. Projecting
	 * from that timestamp would date the first few topics in the past, which
	 * reads as a backlog of failures rather than a schedule waiting on a
	 * visitor. Counting from now instead is the truer answer: that is when the
	 * next request will set it off.
	 *
	 * @param int $next_run Timestamp of the next scheduled run, 0 if none.
	 * @param int $interval Seconds between runs.
	 * @return array Plan index => expected timestamp, for queued rows only.
	 *               Empty when nothing is scheduled.
	 */
	public static function projected_dates( $next_run, $interval ) {
		$next_run = (int) $next_run;
		$interval = (int) $interval;
		if ( $next_run <= 0 || $interval <= 0 ) {
			return array();
		}
		$first = max( $next_run, time() );
		$out   = array();
		$n     = 0;
		foreach ( self::all() as $i => $item ) {
			if ( ! empty( $item['status'] ) && 'queued' !== $item['status'] ) {
				continue;
			}
			$out[ $i ] = $first + ( $n * $interval );
			$n++;
		}
		return $out;
	}

	// =====================================================================
	// Job handler
	// =====================================================================

	public static function run_job( $job, $job_id ) {
		OctoberMI_Jobs::progress( $job_id, 20, __( 'Planning topic clusters…', 'october-mi' ) );

		$pack = OctoberMI_Blog_Context_Pack::get();
		$brief = OctoberMI_Blog_Module::brief();

		$response = OctoberMI_Claude::complete( array(
			'model'      => OctoberMI_Claude::MODEL_DRAFT,
			'max_tokens' => OctoberMI_Claude::STRUCTURED_MAX,
			'system'     => 'You are a content strategist building a topical-authority plan (pillars and clusters). '
				. 'Propose specific, non-generic blog topics grounded ONLY in the company knowledge and audience given. '
				. 'Do NOT invent search-volume numbers. Reply with ONE JSON object and nothing else.',
			'messages'   => array(
				array( 'role' => 'user', 'content' => self::prompt( $pack, $brief ) ),
			),
		) );

		if ( is_wp_error( $response ) ) {
			throw new Exception( $response->get_error_message() );
		}
		$parsed = OctoberMI_Claude::json_from_reply( $response );
		$topics = self::topics_from( $parsed );
		if ( empty( $topics ) ) {
			$why = OctoberMI_Claude::parse_failure_message( $response );
			OctoberMI_Log::error( 'blog.plan', 'Unparseable topic-plan reply', array(
				'why'         => $why,
				'stop_reason' => OctoberMI_Claude::last_stop_reason(),
				'length'      => strlen( (string) $response ),
				'reply_head'  => self::snippet( $response, 500 ),
			) );
			throw new Exception( sprintf(
				/* translators: %s: why the reply could not be read. */
				__( 'The model did not return a usable topic plan. %s', 'october-mi' ),
				$why
			) );
		}

		// Merge new topics into the existing plan, de-duplicating by title.
		$existing = self::all();
		$seen     = array();
		foreach ( $existing as $i ) {
			$seen[ strtolower( trim( $i['title'] ) ) ] = true;
		}
		$now = time();
		foreach ( $topics as $t ) {
			if ( is_string( $t ) ) {
				$t = array( 'title' => $t );
			}
			if ( ! is_array( $t ) ) {
				continue;
			}
			if ( empty( $t['title'] ) ) {
				continue;
			}
			$key = strtolower( trim( $t['title'] ) );
			if ( isset( $seen[ $key ] ) ) {
				continue;
			}
			$seen[ $key ] = true;
			$existing[]   = array(
				'title'   => sanitize_text_field( (string) $t['title'] ),
				'angle'   => isset( $t['angle'] ) ? sanitize_text_field( (string) $t['angle'] ) : '',
				'cluster' => isset( $t['cluster'] ) ? sanitize_text_field( (string) $t['cluster'] ) : '',
				'status'  => 'queued',
				'created' => $now,
			);
		}
		update_option( self::OPTION, $existing, false );

		return array( 'total' => count( $existing ), 'queued' => count( self::queued() ) );
	}

	private static function prompt( $pack, $brief ) {
		$knowledge = is_array( $pack ) ? wp_json_encode( array(
			'one_line'        => isset( $pack['one_line'] ) ? $pack['one_line'] : '',
			'positioning'     => isset( $pack['positioning'] ) ? $pack['positioning'] : '',
			'products'        => isset( $pack['products'] ) ? $pack['products'] : array(),
			'icp'             => isset( $pack['icp'] ) ? $pack['icp'] : array(),
			'themes'          => isset( $pack['themes'] ) ? $pack['themes'] : array(),
			'differentiators' => isset( $pack['differentiators'] ) ? $pack['differentiators'] : array(),
		) ) : '(site not learned yet)';

		$schema = '{ "topics": [ { "title": "specific post title", "angle": "the unique angle/intent", "cluster": "which pillar it belongs to" } ] }';

		return 'Build a plan of ~12 blog topics organised into 3-4 clusters for the company that operates ' . home_url( '/' ) . ".\n\n"
			. 'Return EXACTLY: ' . $schema . "\n\n"
			. "Rules: base every topic STRICTLY on the company knowledge below — match this company's actual industry, products and audience. "
			. "Do NOT drift to a generic industry (e.g. SaaS, marketing agencies, project-management tools) unless the knowledge clearly supports it. "
			. "Cover a mix of search intents; no generic filler; no invented statistics or volumes.\n\n"
			. "=== COMPANY KNOWLEDGE ===\n" . $knowledge . "\n\n"
			. "=== BRIEF ===\nTopics/focus: " . ( $brief['topics'] ? $brief['topics'] : '(infer from the knowledge)' )
			. "\nAudience: " . ( $brief['audience'] ? $brief['audience'] : '(infer from the knowledge)' );
	}

	/** Normalise the parsed reply into a plain list of topic items. */
	private static function topics_from( $parsed ) {
		if ( ! is_array( $parsed ) ) {
			return array();
		}
		foreach ( array( 'topics', 'plan', 'items', 'posts' ) as $k ) {
			if ( ! empty( $parsed[ $k ] ) && is_array( $parsed[ $k ] ) ) {
				return $parsed[ $k ];
			}
		}
		// A bare list (numeric keys) is itself the topics array.
		if ( array_keys( $parsed ) === range( 0, count( $parsed ) - 1 ) ) {
			return $parsed;
		}
		return array();
	}

	/** A short, whitespace-collapsed excerpt of a model reply for diagnostics. */
	private static function snippet( $text, $len = 180 ) {
		$t = trim( preg_replace( '/\s+/u', ' ', (string) $text ) );
		if ( '' === $t ) {
			return '(empty reply)';
		}
		return function_exists( 'mb_substr' ) ? mb_substr( $t, 0, $len ) : substr( $t, 0, $len );
	}
}
