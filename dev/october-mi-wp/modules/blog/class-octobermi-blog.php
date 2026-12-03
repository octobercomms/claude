<?php
/**
 * Blog Autopilot module.
 *
 * The first capability: a per-site brief plus (from the next build increment) a
 * scheduled research → draft → optimise → QA → review → publish pipeline that
 * turns Claude into the site's editorial team. This increment ships the module
 * shell — its gated menu, the brief the pipeline will run on, and an engine
 * status readout — so the plumbing (module gating, dual-mode Claude client) is
 * proven end to end before the pipeline lands.
 *
 * Only booted when the module is enabled (see OctoberMI_Modules), so a site that
 * doesn't want it carries none of this.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Blog_Module extends OctoberMI_Module {

	const CAP         = 'manage_options';
	const MENU_SLUG   = 'october-mi-blog';
	const BRIEF_OPTION = 'octobermi_blog_brief';

	public function id() {
		return 'blog';
	}

	public function label() {
		return __( 'Blog Autopilot', 'october-mi' );
	}

	public function description() {
		return __( 'Research, draft, optimise and publish premium blog posts on a schedule — reviewed by a real author, or fully automatic once you trust it.', 'october-mi' );
	}

	public function activate() {
		if ( false === get_option( self::BRIEF_OPTION, false ) ) {
			add_option( self::BRIEF_OPTION, self::brief_defaults(), '', false );
		}
		OctoberMI_Blog_Scheduler::reschedule();
	}

	public function deactivate() {
		// Stop the autopilot when the capability is switched off.
		OctoberMI_Blog_Scheduler::clear();
	}

	const GENERATE_JOB = 'blog_generate';

	public function boot() {
		add_action( 'admin_menu', array( $this, 'register_menu' ), 20 );
		add_action( 'admin_post_octobermi_blog_save_brief', array( $this, 'handle_save_brief' ) );
		add_action( 'admin_post_octobermi_blog_learn', array( $this, 'handle_learn' ) );
		add_action( 'admin_post_octobermi_blog_generate', array( $this, 'handle_generate' ) );
		add_action( 'admin_post_octobermi_blog_plan', array( $this, 'handle_plan' ) );
		add_action( 'admin_post_octobermi_blog_plan_clear', array( $this, 'handle_plan_clear' ) );
		add_action( 'admin_post_octobermi_blog_plan_requeue', array( $this, 'handle_plan_requeue' ) );
		add_action( 'wp_ajax_octobermi_blog_job_status', array( $this, 'ajax_job_status' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_assets' ) );

		// Front-end structured data for generated posts.
		OctoberMI_Blog_Schema::init();

		// Autopilot scheduler (custom cron intervals + the recurring run).
		OctoberMI_Blog_Scheduler::init();

		// This module's background job handlers (registered in every request,
		// including WP-Cron, so queued jobs can run).
		OctoberMI_Jobs::register_handler(
			OctoberMI_Blog_Context_Pack::JOB_TYPE,
			array( 'OctoberMI_Blog_Context_Pack', 'run_job' )
		);
		OctoberMI_Jobs::register_handler(
			self::GENERATE_JOB,
			array( __CLASS__, 'run_generate_job' )
		);
		OctoberMI_Jobs::register_handler(
			OctoberMI_Blog_Planner::JOB_TYPE,
			array( 'OctoberMI_Blog_Planner', 'run_job' )
		);
	}

	/** Background handler: write one article and place it as a post. */
	public static function run_generate_job( $job, $job_id ) {
		OctoberMI_Jobs::progress( $job_id, 15, __( 'Writing the article with Claude…', 'october-mi' ) );
		$payload = isset( $job['payload'] ) && is_array( $job['payload'] ) ? $job['payload'] : array();

		// No explicit topic? Reserve the next one from the content plan (claiming
		// marks it used immediately, so overlapping runs can't duplicate it).
		// $claimed is what has to be handed back if this run does not finish.
		$claimed = '';
		if ( empty( $payload['topic'] ) ) {
			$planned = OctoberMI_Blog_Planner::claim_next();
			if ( '' !== $planned ) {
				$payload['topic'] = $planned;
				$claimed          = $planned;
			}
		}

		$gen = OctoberMI_Blog_Writer::generate( $payload );
		if ( is_wp_error( $gen ) ) {
			// The topic goes back in the queue. Without this a failed run
			// leaves the plan reading "Written" over a post that does not
			// exist, and the topic can never come round again.
			OctoberMI_Blog_Planner::release( $claimed );
			throw new Exception( $gen->get_error_message() );
		}

		OctoberMI_Jobs::progress( $job_id, 80, __( 'Placing the draft and structured data…', 'october-mi' ) );
		$post_id = OctoberMI_Blog_Publisher::create_from_generated( $gen, self::brief() );
		if ( is_wp_error( $post_id ) ) {
			OctoberMI_Blog_Planner::release( $claimed );
			throw new Exception( $post_id->get_error_message() );
		}

		// Tie the plan row to the post it became, so the plan can show where
		// the article went and whether it is live. Done the moment the post
		// exists, before the hero image, because a failure attaching an image
		// must not leave the row pointing at nothing.
		OctoberMI_Blog_Planner::mark_written( $claimed, $post_id );

		// Hero image: best media-library match, else generate (best-effort).
		OctoberMI_Jobs::progress( $job_id, 92, __( 'Choosing a hero image…', 'october-mi' ) );
		OctoberMI_Blog_Images::attach_hero( $post_id, $gen );

		// Keep the plan ahead of the schedule. Running dry is not an error —
		// the writer simply picks its own topic — so the blog drifts off the
		// pillar/cluster plan with nothing to show that it has. Topping up
		// while a few remain means the plan is extended from what the site
		// already covers, and the planner de-duplicates by title.
		self::replenish_plan();

		return array(
			'post_id' => (int) $post_id,
			'title'   => get_the_title( $post_id ),
			'status'  => get_post_status( $post_id ),
		);
	}

	/**
	 * Top the content plan up before it runs out.
	 *
	 * The threshold is deliberately above zero. At zero the next run has
	 * already lost its topic and writes something untethered, and nothing in
	 * the UI says so — the post looks the same, it just is not part of the
	 * plan any more. Extending while a few are left also gives the planner the
	 * existing titles to differentiate from.
	 *
	 * Silent on failure by design: a plan that could not be extended must not
	 * fail the article that has just been written and saved.
	 */
	const PLAN_LOW_WATER = 3;

	private static function replenish_plan() {
		if ( count( OctoberMI_Blog_Planner::queued() ) > self::PLAN_LOW_WATER ) {
			return;
		}
		// Don't stack planner jobs if one is already queued or running.
		$existing = OctoberMI_Jobs::latest_of_type( OctoberMI_Blog_Planner::JOB_TYPE );
		if ( $existing && in_array( (string) ( isset( $existing['status'] ) ? $existing['status'] : '' ), array( 'queued', 'running' ), true ) ) {
			return;
		}
		OctoberMI_Blog_Planner::start();
	}

	public function enqueue_assets( $hook ) {
		$page = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
		if ( self::MENU_SLUG !== $page ) {
			return;
		}
		wp_enqueue_script(
			'octobermi-blog',
			OCTOBERMI_URL . 'modules/blog/blog-admin.js',
			array(),
			OCTOBERMI_VERSION,
			true
		);
		wp_localize_script( 'octobermi-blog', 'OctoberMIBlog', array(
			'ajaxUrl' => admin_url( 'admin-ajax.php' ),
			'nonce'   => wp_create_nonce( 'octobermi_blog_status' ),
		) );
	}

	// =====================================================================
	// Brief
	// =====================================================================

	public static function brief_defaults() {
		return array(
			'topics'       => '',
			'audience'     => '',
			'tone'         => '',
			'author_id'    => 0,
			'cadence'      => 'weekly',
			'word_target'  => 1400,
			'publish_mode' => 'draft', // 'draft' (review) | 'auto' (trusted auto-publish)
			'autopilot'    => false,   // recurring auto-generation on the cadence
		);
	}

	public static function brief() {
		$stored = get_option( self::BRIEF_OPTION, array() );
		if ( ! is_array( $stored ) ) {
			$stored = array();
		}
		return array_merge( self::brief_defaults(), $stored );
	}

	/** Max on-demand generations per rolling hour (runaway guard). */
	const MAX_GENERATE_PER_HOUR = 12;

	/** '' if a model call is allowed, else a human reason it's blocked. */
	public static function engine_blocked() {
		if ( ! OctoberMI_Claude::available() ) {
			return __( 'Configure the content engine first.', 'october-mi' );
		}
		if ( OctoberMI_Usage::over_cap() ) {
			return __( 'Monthly cost cap reached — raise it in Settings to continue.', 'october-mi' );
		}
		return '';
	}

	/** As engine_blocked(), plus the per-hour generation rate limit. */
	public static function generation_blocked() {
		$blocked = self::engine_blocked();
		if ( '' !== $blocked ) {
			return $blocked;
		}
		if ( OctoberMI_Jobs::count_recent( self::GENERATE_JOB, HOUR_IN_SECONDS ) >= self::MAX_GENERATE_PER_HOUR ) {
			return __( 'Too many posts generated in the last hour — try again shortly.', 'october-mi' );
		}
		return '';
	}

	/**
	 * How long a scheduled run may slip before it counts as overdue.
	 *
	 * WP-Cron fires on site requests, not on a clock, so some drift is normal
	 * and reporting it would cry wolf on every quiet weekend. Half a day of
	 * silence is not drift.
	 */
	const OVERDUE_AFTER = 12 * HOUR_IN_SECONDS;

	/**
	 * What is going to happen next, and whether anything is.
	 *
	 * Read from the same predicates the cron entry point checks, because a
	 * readout that can disagree with the scheduler is decoration. Scheduler::run()
	 * returns early and writes only to the log when the module is off, when
	 * generation is blocked, or when the site has never been learned. Before
	 * this existed the screen went on saying "Autopilot is on. Next run in 6
	 * days" through every one of those, every week, indefinitely. A site that
	 * reached its cost cap in January showed a confident green status all year
	 * and published nothing.
	 *
	 * @return array See decide_state().
	 */
	public static function autopilot_state() {
		$brief = self::brief();
		$job   = OctoberMI_Jobs::latest_of_type( self::GENERATE_JOB );

		return self::decide_state( array(
			'engine'     => OctoberMI_Claude::available(),
			'learned'    => (bool) OctoberMI_Blog_Context_Pack::get(),
			'planned'    => count( OctoberMI_Blog_Planner::all() ) > 0,
			'autopilot'  => ! empty( $brief['autopilot'] ),
			'module_on'  => OctoberMI_Settings::is_module_enabled( 'blog' ),
			'blocker'    => self::generation_blocked(),
			'next'       => OctoberMI_Blog_Scheduler::next_run(),
			'written'    => self::generated_count(),
			'job_status' => $job && isset( $job['status'] ) ? (string) $job['status'] : '',
			'job_error'  => $job && isset( $job['error'] ) ? (string) $job['error'] : '',
			'job_at'     => $job && ! empty( $job['updated_at'] ) ? (int) strtotime( $job['updated_at'] . ' UTC' ) : 0,
			'now'        => time(),
		) );
	}

	/**
	 * The decision itself, with every input passed in.
	 *
	 * Separated from autopilot_state() so the ordering can be tested without a
	 * WordPress install, because the ordering is the whole substance: which of
	 * several true things the operator is told first.
	 *
	 * Precedence, most to least urgent:
	 *
	 *   setup       nothing can run yet — no engine, or the site was never read
	 *   off         the switch is off, which is a decision, not a fault; said
	 *                 before any blocker, since turning a blocker off would not
	 *                 start anything either way
	 *   blocked     on, but the next run will be skipped: cost cap, rate limit,
	 *                 capability switched off in Settings
	 *   unscheduled on, but no cron event exists, so nothing will fire
	 *   overdue     on and scheduled, but the run is more than OVERDUE_AFTER late
	 *   failed      on and scheduled; the last attempt errored and it will retry
	 *   first_run   on and scheduled; nothing has been produced yet
	 *   running     on, scheduled, and producing
	 *
	 * blocked and unscheduled outrank failed because they describe a condition
	 * that will stop the next run too. A failure is a past event the engine
	 * already recovered from: release() put the topic back.
	 *
	 * @param array $in Inputs; see autopilot_state().
	 * @return array {
	 *     @type string $code    One of the codes above.
	 *     @type string $blocker Why, when the code is 'blocked'.
	 *     @type int    $next    Timestamp of the next run, 0 if none.
	 *     @type int    $late    Seconds overdue, 0 if not.
	 *     @type string $error   Last failure message, when the code is 'failed'.
	 *     @type int    $failed_at When that failure was, when the code is 'failed'.
	 *     @type int    $written  How many posts exist.
	 *     @type array  $steps    Setup checklist, when the code is 'setup'.
	 * }
	 */
	public static function decide_state( array $in ) {
		$get = function ( $k, $d = null ) use ( $in ) {
			return array_key_exists( $k, $in ) ? $in[ $k ] : $d;
		};
		$now = (int) $get( 'now', 0 );
		$out = array(
			'code'      => 'running',
			'blocker'   => '',
			'next'      => (int) $get( 'next', 0 ),
			'late'      => 0,
			'error'     => '',
			'failed_at' => 0,
			'written'   => (int) $get( 'written', 0 ),
			'steps'     => array(),
		);

		if ( ! $get( 'engine' ) || ! $get( 'learned' ) ) {
			$out['code']  = 'setup';
			$out['steps'] = array(
				'engine'   => (bool) $get( 'engine' ),
				'learned'  => (bool) $get( 'learned' ),
				'planned'  => (bool) $get( 'planned' ),
				'switched' => (bool) $get( 'autopilot' ),
			);
			return $out;
		}

		if ( ! $get( 'autopilot' ) ) {
			$out['code'] = 'off';
			return $out;
		}

		if ( ! $get( 'module_on', true ) ) {
			$out['code']    = 'blocked';
			$out['blocker'] = __( 'The Blog Autopilot capability is switched off in Settings.', 'october-mi' );
			return $out;
		}

		$blocker = (string) $get( 'blocker', '' );
		if ( '' !== $blocker ) {
			$out['code']    = 'blocked';
			$out['blocker'] = $blocker;
			return $out;
		}

		if ( $out['next'] <= 0 ) {
			$out['code'] = 'unscheduled';
			return $out;
		}

		if ( $out['next'] < $now - self::OVERDUE_AFTER ) {
			$out['code'] = 'overdue';
			$out['late'] = $now - $out['next'];
			return $out;
		}

		if ( 'error' === (string) $get( 'job_status', '' ) ) {
			$out['code']      = 'failed';
			$out['error']     = (string) $get( 'job_error', '' );
			$out['failed_at'] = (int) $get( 'job_at', 0 );
			return $out;
		}

		if ( $out['written'] <= 0 ) {
			$out['code'] = 'first_run';
			return $out;
		}

		return $out;
	}

	/**
	 * "in 6 days" or "6 days overdue".
	 *
	 * human_time_diff() reports an absolute difference, so a run three weeks
	 * late and a run three weeks away produced the same four words. The only
	 * forward-looking fact on the screen was unsigned, which on a stalled cron
	 * is the reassuring reading of a failure.
	 *
	 * @param int $ts  The moment in question.
	 * @param int $now Treated as current; defaults to now.
	 * @return string Empty when there is no moment to describe.
	 */
	public static function when_label( $ts, $now = 0 ) {
		$ts  = (int) $ts;
		$now = $now > 0 ? (int) $now : time();
		if ( $ts <= 0 ) {
			return '';
		}
		$diff = $ts - $now;
		if ( abs( $diff ) < MINUTE_IN_SECONDS ) {
			return __( 'any moment', 'october-mi' );
		}
		if ( $diff > 0 ) {
			/* translators: %s: a length of time, e.g. "6 days". */
			return sprintf( __( 'in %s', 'october-mi' ), human_time_diff( $now, $ts ) );
		}
		/* translators: %s: a length of time, e.g. "6 days". */
		return sprintf( __( '%s overdue', 'october-mi' ), human_time_diff( $ts, $now ) );
	}

	/** How many posts this plugin has produced, in any status. */
	public static function generated_count() {
		$q = new WP_Query( array(
			'post_type'      => 'post',
			'post_status'    => array( 'publish', 'draft', 'future', 'pending' ),
			'meta_key'       => OctoberMI_Blog_Schema::META_GENERATED, // phpcs:ignore WordPress.DB.SlowDBQuery
			'posts_per_page' => 1,
			'fields'         => 'ids',
		) );
		return (int) $q->found_posts;
	}

	/** "every week" / "every two weeks" / "every month", for a sentence. */
	private static function cadence_label( $cadence ) {
		$map = array(
			'weekly'   => __( 'every week', 'october-mi' ),
			'biweekly' => __( 'every two weeks', 'october-mi' ),
			'monthly'  => __( 'every month', 'october-mi' ),
		);
		return isset( $map[ $cadence ] ) ? $map[ $cadence ] : __( 'on your cadence', 'october-mi' );
	}

	private static function status_label( $status ) {
		$map = array(
			'draft'   => __( 'Draft (review)', 'october-mi' ),
			'pending' => __( 'Pending review', 'october-mi' ),
			'future'  => __( 'Scheduled', 'october-mi' ),
			'publish' => __( 'Published', 'october-mi' ),
		);
		return isset( $map[ $status ] ) ? $map[ $status ] : ucfirst( (string) $status );
	}

	public function register_menu() {
		add_submenu_page(
			OctoberMI_Admin::SLUG,
			$this->label(),
			$this->label(),
			self::CAP,
			self::MENU_SLUG,
			array( $this, 'render_page' )
		);
	}

	public function handle_save_brief() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_save_brief' );

		$modes    = array( 'draft', 'auto' );
		$cadences = array( 'weekly', 'biweekly', 'monthly' );

		$brief = array(
			'topics'       => isset( $_POST['topics'] ) ? sanitize_textarea_field( wp_unslash( $_POST['topics'] ) ) : '',
			'audience'     => isset( $_POST['audience'] ) ? sanitize_textarea_field( wp_unslash( $_POST['audience'] ) ) : '',
			'tone'         => isset( $_POST['tone'] ) ? sanitize_textarea_field( wp_unslash( $_POST['tone'] ) ) : '',
			'author_id'    => isset( $_POST['author_id'] ) ? absint( $_POST['author_id'] ) : 0,
			'cadence'      => isset( $_POST['cadence'] ) && in_array( $_POST['cadence'], $cadences, true ) ? sanitize_key( $_POST['cadence'] ) : 'weekly',
			'word_target'  => isset( $_POST['word_target'] ) ? max( 300, min( 5000, absint( $_POST['word_target'] ) ) ) : 1400,
			'publish_mode' => isset( $_POST['publish_mode'] ) && in_array( $_POST['publish_mode'], $modes, true ) ? sanitize_key( $_POST['publish_mode'] ) : 'draft',
			'autopilot'    => ! empty( $_POST['autopilot'] ),
		);

		update_option( self::BRIEF_OPTION, $brief, false );

		// Apply the cadence/autopilot choice to the schedule.
		OctoberMI_Blog_Scheduler::reschedule();

		wp_safe_redirect( add_query_arg(
			array( 'page' => self::MENU_SLUG, 'octobermi_notice' => rawurlencode( __( 'Brief saved.', 'october-mi' ) ), 'octobermi_ok' => '1' ),
			admin_url( 'admin.php' )
		) );
		exit;
	}

	// =====================================================================
	// Learn my site (Context Pack)
	// =====================================================================

	public function handle_learn() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_learn' );

		$blocked = self::engine_blocked();
		if ( '' !== $blocked ) {
			$msg = $blocked;
			$ok  = false;
		} else {
			OctoberMI_Blog_Context_Pack::start();
			$msg = __( 'Learning your site… this runs in the background and takes a minute.', 'october-mi' );
			$ok  = true;
		}

		wp_safe_redirect( add_query_arg(
			array( 'page' => self::MENU_SLUG, 'octobermi_notice' => rawurlencode( $msg ), 'octobermi_ok' => $ok ? '1' : '0' ),
			admin_url( 'admin.php' )
		) );
		exit;
	}

	public function handle_generate() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_generate' );

		$blocked = self::generation_blocked();
		$topic   = isset( $_POST['topic'] ) ? sanitize_text_field( wp_unslash( $_POST['topic'] ) ) : '';
		if ( '' !== $blocked ) {
			$msg = $blocked;
			$ok  = false;
		} elseif ( '' === $topic && ! OctoberMI_Blog_Context_Pack::get() ) {
			$msg = __( 'Learn your site first, or type a specific topic — otherwise the post would be generic.', 'october-mi' );
			$ok  = false;
		} else {
			OctoberMI_Jobs::enqueue( self::GENERATE_JOB, array( 'topic' => $topic ) );
			$msg = __( 'Writing a new post… it will appear below when it\'s ready.', 'october-mi' );
			$ok  = true;
		}

		wp_safe_redirect( add_query_arg(
			array( 'page' => self::MENU_SLUG, 'octobermi_notice' => rawurlencode( $msg ), 'octobermi_ok' => $ok ? '1' : '0' ),
			admin_url( 'admin.php' )
		) );
		exit;
	}

	public function handle_plan() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_plan' );

		$blocked = self::engine_blocked();
		if ( '' !== $blocked ) {
			$msg = $blocked;
			$ok  = false;
		} elseif ( ! OctoberMI_Blog_Context_Pack::get() ) {
			$msg = __( 'Learn your site first (Company knowledge, above) so topics are grounded in your business — otherwise the plan is generic.', 'october-mi' );
			$ok  = false;
		} else {
			OctoberMI_Blog_Planner::start();
			$msg = __( 'Planning topics… the plan will appear below shortly.', 'october-mi' );
			$ok  = true;
		}

		wp_safe_redirect( add_query_arg(
			array( 'page' => self::MENU_SLUG, 'octobermi_notice' => rawurlencode( $msg ), 'octobermi_ok' => $ok ? '1' : '0' ),
			admin_url( 'admin.php' )
		) );
		exit;
	}

	public function handle_plan_clear() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_plan_clear' );
		OctoberMI_Blog_Planner::clear();
		wp_safe_redirect( add_query_arg(
			array( 'page' => self::MENU_SLUG, 'octobermi_notice' => rawurlencode( __( 'Content plan cleared.', 'october-mi' ) ), 'octobermi_ok' => '1' ),
			admin_url( 'admin.php' )
		) );
		exit;
	}

	/**
	 * Put one plan row back in the queue.
	 *
	 * A row reads "Written" from the moment it is claimed, before the article
	 * exists. A run that then fails hands it back automatically, but a row
	 * stranded before that was built, or one whose post has since been
	 * deleted, had no way home short of clearing the whole plan and losing
	 * every other topic with it.
	 */
	public function handle_plan_requeue() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_plan_requeue' );
		$index = isset( $_POST['index'] ) ? (int) $_POST['index'] : -1;
		if ( OctoberMI_Blog_Planner::requeue( $index ) ) {
			$msg = __( 'Topic put back in the queue. The next run will pick it up.', 'october-mi' );
			$ok  = true;
		} else {
			$msg = __( 'That topic is no longer in the plan.', 'october-mi' );
			$ok  = false;
		}
		wp_safe_redirect( add_query_arg(
			array( 'page' => self::MENU_SLUG, 'octobermi_notice' => rawurlencode( $msg ), 'octobermi_ok' => $ok ? '1' : '0' ),
			admin_url( 'admin.php' )
		) );
		exit;
	}

	/** Poll endpoint for the latest job of a given (whitelisted) type. */
	public function ajax_job_status() {
		check_ajax_referer( 'octobermi_blog_status', 'nonce' );
		if ( ! current_user_can( self::CAP ) ) {
			wp_send_json_error( array( 'message' => __( 'Not allowed.', 'october-mi' ) ), 403 );
		}
		$allowed = array( OctoberMI_Blog_Context_Pack::JOB_TYPE, self::GENERATE_JOB, OctoberMI_Blog_Planner::JOB_TYPE );
		$type    = isset( $_POST['type'] ) ? sanitize_key( wp_unslash( $_POST['type'] ) ) : OctoberMI_Blog_Context_Pack::JOB_TYPE;
		if ( ! in_array( $type, $allowed, true ) ) {
			wp_send_json_error( array( 'message' => __( 'Unknown job type.', 'october-mi' ) ), 400 );
		}
		$job = OctoberMI_Jobs::latest_of_type( $type );
		if ( ! $job ) {
			wp_send_json_success( array( 'status' => 'none' ) );
		}
		wp_send_json_success( array(
			'status'   => $job['status'],
			'progress' => (int) $job['progress'],
			'note'     => $job['note'],
			'error'    => $job['error'],
		) );
	}

	// =====================================================================
	// Page
	// =====================================================================

	public function render_page() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to view this page.', 'october-mi' ) );
		}

		$brief          = self::brief();
		$engine_ready   = OctoberMI_Claude::available();
		$backend        = OctoberMI_Claude::backend_label();
		$pack           = OctoberMI_Blog_Context_Pack::get();
		$learn_job      = OctoberMI_Jobs::latest_of_type( OctoberMI_Blog_Context_Pack::JOB_TYPE );
		$learn_running  = $learn_job && in_array( $learn_job['status'], array( 'queued', 'running' ), true );
		$gen_job        = OctoberMI_Jobs::latest_of_type( self::GENERATE_JOB );
		$gen_running    = $gen_job && in_array( $gen_job['status'], array( 'queued', 'running' ), true );
		$next_run       = OctoberMI_Blog_Scheduler::next_run();
		$plan           = OctoberMI_Blog_Planner::all();
		$plan_job       = OctoberMI_Jobs::latest_of_type( OctoberMI_Blog_Planner::JOB_TYPE );
		$plan_running   = $plan_job && in_array( $plan_job['status'], array( 'queued', 'running' ), true );
		$recent_posts   = get_posts( array(
			'post_type'        => 'post',
			'post_status'      => array( 'publish', 'draft', 'future', 'pending' ),
			'numberposts'      => 10,
			'orderby'          => 'date',
			'order'            => 'DESC',
			'meta_key'         => OctoberMI_Blog_Schema::META_GENERATED, // phpcs:ignore WordPress.DB.SlowDBQuery
			'suppress_filters' => false,
		) );
		$notice         = isset( $_GET['octobermi_notice'] ) ? sanitize_text_field( wp_unslash( $_GET['octobermi_notice'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
		$notice_ok      = isset( $_GET['octobermi_ok'] ) ? (bool) (int) $_GET['octobermi_ok'] : true; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
		?>
		<div class="wrap octobermi-wrap">
			<h1><?php esc_html_e( 'Blog Autopilot', 'october-mi' ); ?></h1>
			<p class="octobermi-tagline">
				<?php esc_html_e( 'Brief the engine once. It researches topics, drafts on brand, optimises for search and AI answer engines, and hands each post to your author to approve before it publishes.', 'october-mi' ); ?>
			</p>

			<?php if ( '' !== $notice ) : ?>
				<div class="notice <?php echo $notice_ok ? 'notice-success' : 'notice-error'; ?> is-dismissible">
					<p><?php echo esc_html( $notice ); ?></p>
				</div>
			<?php endif; ?>

			<?php /* Two columns on a wide screen: what the engine knows on the
			     left, what you do with it on the right. One column below 1200px. */ ?>
			<div class="octobermi-grid">
			<div class="octobermi-col octobermi-col-main">
			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Engine status', 'october-mi' ); ?></h2>
				<p>
					<?php if ( $engine_ready ) : ?>
						<span class="octobermi-ok">&#10003; <?php esc_html_e( 'Ready', 'october-mi' ); ?></span>
						&mdash;
						<?php
						/* translators: %s: which key backend is active. */
						printf( esc_html__( 'using %s.', 'october-mi' ), '<strong>' . esc_html( $backend ) . '</strong>' );
						?>
					<?php else : ?>
						<span class="octobermi-fail">&#10007; <?php esc_html_e( 'Not configured', 'october-mi' ); ?></span>
						&mdash;
						<?php
						printf(
							/* translators: %s: link to the Settings page. */
							esc_html__( 'Add a Claude API key (or connect a managed key) on the %s page.', 'october-mi' ),
							'<a href="' . esc_url( admin_url( 'admin.php?page=' . OctoberMI_Admin::SLUG ) ) . '">' . esc_html__( 'Settings', 'october-mi' ) . '</a>'
						);
						?>
					<?php endif; ?>
				</p>
				<p class="description">
					<?php esc_html_e( 'Each run takes the next topic from your content plan, writes the article against what the engine learned about your business, creates the post and attaches a hero image. It runs in the background and never blocks your site.', 'october-mi' ); ?>
					<?php
					// What happens to the finished post, and when the next one
					// starts, stated here rather than only beside the controls
					// further down: this box is where you look to find out
					// whether anything is going to happen.
					if ( isset( $brief['publish_mode'] ) && 'auto' === $brief['publish_mode'] ) {
						esc_html_e( 'Finished posts publish automatically.', 'october-mi' );
					} else {
						esc_html_e( 'Finished posts are saved as drafts for your named author to review; nothing goes live on its own.', 'october-mi' );
					}
					?>
				</p>
				<?php
				// Autopilot is off until someone turns it on, and the switch is
				// a checkbox at the foot of the brief. Nothing up here said so,
				// so the engine read as "Ready" while being, in the sense that
				// matters, switched off. State it, and say where the switch is.
				$autopilot_on = ! empty( $brief['autopilot'] );
				?>
				<p class="octobermi-autopilot-state">
					<?php if ( $autopilot_on && $next_run ) : ?>
						<strong><?php esc_html_e( 'Autopilot is on.', 'october-mi' ); ?></strong>
						<?php
						printf(
							/* translators: 1: cadence, 2: time until the next run. */
							esc_html__( 'It writes a post %1$s on its own. Next run in %2$s.', 'october-mi' ),
							esc_html( self::cadence_label( $brief['cadence'] ) ),
							esc_html( human_time_diff( time(), $next_run ) )
						);
						?>
					<?php elseif ( $autopilot_on ) : ?>
						<strong><?php esc_html_e( 'Autopilot is on, but no run is scheduled.', 'october-mi' ); ?></strong>
						<?php esc_html_e( 'Save the content brief below to schedule the next one.', 'october-mi' ); ?>
					<?php else : ?>
						<strong><?php esc_html_e( 'Autopilot is off.', 'october-mi' ); ?></strong>
						<?php esc_html_e( 'Nothing is written on a schedule until you turn it on: tick “Automatically generate a new post on the cadence above” at the foot of the content brief, then save. “Generate a post now” works either way.', 'october-mi' ); ?>
					<?php endif; ?>
				</p>
			</div>

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Company knowledge', 'october-mi' ); ?></h2>
				<p class="description">
					<?php esc_html_e( 'The engine reads your own pages and posts to learn your positioning, products, audience, voice and internal links — so every draft is specific to your business, not generic.', 'october-mi' ); ?>
				</p>

				<div id="octobermi-learn-status" class="octobermi-job-poll"
					data-jobtype="<?php echo esc_attr( OctoberMI_Blog_Context_Pack::JOB_TYPE ); ?>"
					data-running="<?php echo $learn_running ? '1' : '0'; ?>">
					<?php if ( $learn_running ) : ?>
						<p><span class="octobermi-spinner"></span>
							<span class="octobermi-learn-note"><?php echo esc_html( $learn_job['note'] ? $learn_job['note'] : __( 'Working…', 'october-mi' ) ); ?></span>
							(<span class="octobermi-learn-pct"><?php echo esc_html( (int) $learn_job['progress'] ); ?></span>%)
						</p>
					<?php elseif ( $learn_job && 'error' === $learn_job['status'] ) : ?>
						<p class="octobermi-fail"><?php echo esc_html( $learn_job['error'] ? $learn_job['error'] : __( 'Learning failed.', 'october-mi' ) ); ?></p>
					<?php endif; ?>
				</div>

				<?php if ( $pack ) : ?>
					<table class="widefat striped" style="margin:10px 0;">
						<tbody>
							<?php if ( ! empty( $pack['one_line'] ) ) : ?>
								<tr><th style="width:160px;"><?php esc_html_e( 'Value proposition', 'october-mi' ); ?></th><td><?php echo esc_html( $pack['one_line'] ); ?></td></tr>
							<?php endif; ?>
							<?php if ( ! empty( $pack['positioning'] ) ) : ?>
								<tr><th><?php esc_html_e( 'Positioning', 'october-mi' ); ?></th><td><?php echo esc_html( $pack['positioning'] ); ?></td></tr>
							<?php endif; ?>
							<?php if ( ! empty( $pack['products'] ) && is_array( $pack['products'] ) ) : ?>
								<tr><th><?php esc_html_e( 'Products', 'october-mi' ); ?></th><td><?php echo esc_html( implode( ', ', array_filter( wp_list_pluck( $pack['products'], 'name' ) ) ) ); ?></td></tr>
							<?php endif; ?>
							<?php if ( ! empty( $pack['themes'] ) && is_array( $pack['themes'] ) ) : ?>
								<tr><th><?php esc_html_e( 'Themes to own', 'october-mi' ); ?></th><td><?php echo esc_html( implode( ', ', $pack['themes'] ) ); ?></td></tr>
							<?php endif; ?>
							<?php if ( ! empty( $pack['voice']['summary'] ) ) : ?>
								<tr><th><?php esc_html_e( 'Voice', 'october-mi' ); ?></th><td><?php echo esc_html( $pack['voice']['summary'] ); ?></td></tr>
							<?php endif; ?>
							<tr><th><?php esc_html_e( 'Learned from', 'october-mi' ); ?></th><td>
								<?php
								$counts = isset( $pack['source_counts'] ) ? $pack['source_counts'] : array();
								$links  = isset( $pack['internal_links'] ) ? count( (array) $pack['internal_links'] ) : 0;
								printf(
									/* translators: 1: page count, 2: post count, 3: internal link count. */
									esc_html__( '%1$d pages, %2$d posts — %3$d internal links mapped', 'october-mi' ),
									(int) ( isset( $counts['pages'] ) ? $counts['pages'] : 0 ),
									(int) ( isset( $counts['posts'] ) ? $counts['posts'] : 0 ),
									(int) $links
								);
								if ( ! empty( $pack['learned_at'] ) ) {
									echo ' · ' . esc_html( human_time_diff( (int) $pack['learned_at'], time() ) . ' ' . __( 'ago', 'october-mi' ) );
								}
								?>
							</td></tr>
						</tbody>
					</table>
				<?php elseif ( ! $learn_running ) : ?>
					<p><em><?php esc_html_e( 'Not learned yet.', 'october-mi' ); ?></em></p>
				<?php endif; ?>

				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="octobermi_blog_learn" />
					<?php wp_nonce_field( 'octobermi_blog_learn' ); ?>
					<button type="submit" class="button" <?php disabled( ! $engine_ready || $learn_running ); ?>>
						<?php echo $pack ? esc_html__( 'Re-learn my site', 'october-mi' ) : esc_html__( 'Learn my site', 'october-mi' ); ?>
					</button>
					<?php if ( ! $engine_ready ) : ?>
						<span class="description"><?php esc_html_e( 'Configure the content engine first.', 'october-mi' ); ?></span>
					<?php endif; ?>
				</form>
			</div>

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Content plan', 'october-mi' ); ?></h2>
				<p class="description"><?php esc_html_e( 'A pillar/cluster plan of specific topics, grounded in what the engine knows about your business. Autopilot works through this so the blog builds topical authority instead of scattering one-off posts.', 'october-mi' ); ?></p>

				<div id="octobermi-plan-status" class="octobermi-job-poll"
					data-jobtype="<?php echo esc_attr( OctoberMI_Blog_Planner::JOB_TYPE ); ?>"
					data-running="<?php echo $plan_running ? '1' : '0'; ?>">
					<?php if ( $plan_running ) : ?>
						<p><span class="octobermi-spinner"></span>
							<span class="octobermi-learn-note"><?php echo esc_html( $plan_job['note'] ? $plan_job['note'] : __( 'Working…', 'october-mi' ) ); ?></span>
							(<span class="octobermi-learn-pct"><?php echo esc_html( (int) $plan_job['progress'] ); ?></span>%)
						</p>
					<?php elseif ( $plan_job && 'error' === $plan_job['status'] ) : ?>
						<p class="octobermi-fail"><?php echo esc_html( $plan_job['error'] ? $plan_job['error'] : __( 'Planning failed.', 'october-mi' ) ); ?></p>
					<?php endif; ?>
				</div>

				<?php if ( ! empty( $plan ) ) : ?>
					<table class="widefat striped" style="margin:10px 0;">
						<thead>
							<tr>
								<th><?php esc_html_e( 'Topic', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Cluster', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Status', 'october-mi' ); ?></th>
							</tr>
						</thead>
						<tbody>
							<?php foreach ( $plan as $item ) : ?>
								<tr>
									<td><strong><?php echo esc_html( $item['title'] ); ?></strong>
										<?php if ( ! empty( $item['angle'] ) ) : ?><br /><span class="description"><?php echo esc_html( $item['angle'] ); ?></span><?php endif; ?>
									</td>
									<td><?php echo esc_html( isset( $item['cluster'] ) ? $item['cluster'] : '' ); ?></td>
									<td>
										<?php if ( isset( $item['status'] ) && 'used' === $item['status'] ) : ?>
											<span class="octobermi-ok"><?php esc_html_e( 'Written', 'october-mi' ); ?></span>
										<?php else : ?>
											<?php esc_html_e( 'Queued', 'october-mi' ); ?>
										<?php endif; ?>
									</td>
								</tr>
							<?php endforeach; ?>
						</tbody>
					</table>
				<?php elseif ( ! $plan_running ) : ?>
					<p><em><?php esc_html_e( 'No plan yet — generate one, or just write posts ad hoc below.', 'october-mi' ); ?></em></p>
				<?php endif; ?>

				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="octobermi_blog_plan" />
					<?php wp_nonce_field( 'octobermi_blog_plan' ); ?>
					<button type="submit" class="button" <?php disabled( ! $engine_ready || $plan_running ); ?>>
						<?php echo ! empty( $plan ) ? esc_html__( 'Add more topics', 'october-mi' ) : esc_html__( 'Plan topics', 'october-mi' ); ?>
					</button>
				</form>
				<?php if ( ! empty( $plan ) ) : ?>
					<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" onsubmit="return confirm('<?php echo esc_js( __( 'Clear the whole content plan?', 'october-mi' ) ); ?>');">
						<input type="hidden" name="action" value="octobermi_blog_plan_clear" />
						<?php wp_nonce_field( 'octobermi_blog_plan_clear' ); ?>
						<button type="submit" class="button button-link-delete"><?php esc_html_e( 'Clear plan', 'october-mi' ); ?></button>
					</form>
				<?php endif; ?>
			</div>
			</div><!-- /col-main -->
			<div class="octobermi-col octobermi-col-side">

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Create content', 'october-mi' ); ?></h2>
				<p class="description"><?php esc_html_e( 'Generate a post now, or let the schedule run it. Drafts land in the queue below for a named author to review before publishing.', 'october-mi' ); ?></p>

				<div id="octobermi-gen-status" class="octobermi-job-poll"
					data-jobtype="<?php echo esc_attr( self::GENERATE_JOB ); ?>"
					data-running="<?php echo $gen_running ? '1' : '0'; ?>">
					<?php if ( $gen_running ) : ?>
						<p><span class="octobermi-spinner"></span>
							<span class="octobermi-learn-note"><?php echo esc_html( $gen_job['note'] ? $gen_job['note'] : __( 'Working…', 'october-mi' ) ); ?></span>
							(<span class="octobermi-learn-pct"><?php echo esc_html( (int) $gen_job['progress'] ); ?></span>%)
						</p>
					<?php elseif ( $gen_job && 'error' === $gen_job['status'] ) : ?>
						<p class="octobermi-fail"><?php echo esc_html( $gen_job['error'] ? $gen_job['error'] : __( 'Generation failed.', 'october-mi' ) ); ?></p>
					<?php endif; ?>
				</div>

				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="octobermi_blog_generate" />
					<?php wp_nonce_field( 'octobermi_blog_generate' ); ?>
					<p>
						<label for="octobermi_gen_topic"><strong><?php esc_html_e( 'Topic', 'october-mi' ); ?></strong> <span class="description"><?php esc_html_e( '(optional)', 'october-mi' ); ?></span></label><br />
						<input type="text" id="octobermi_gen_topic" name="topic" class="large-text" placeholder="<?php esc_attr_e( 'Leave blank to let the engine choose the strongest topic from what it knows', 'october-mi' ); ?>" />
					</p>
					<button type="submit" class="button button-primary" <?php disabled( ! $engine_ready || $gen_running ); ?>>
						<?php esc_html_e( 'Generate a post now', 'october-mi' ); ?>
					</button>
					<?php if ( ! $engine_ready ) : ?>
						<span class="description"><?php esc_html_e( 'Configure the content engine first.', 'october-mi' ); ?></span>
					<?php endif; ?>
				</form>

				<?php if ( ! empty( $recent_posts ) ) : ?>
					<h3 style="margin-top:20px;"><?php esc_html_e( 'Editorial queue', 'october-mi' ); ?></h3>
					<table class="widefat striped">
						<thead>
							<tr>
								<th><?php esc_html_e( 'Title', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Status', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Author', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Date', 'october-mi' ); ?></th>
								<th></th>
							</tr>
						</thead>
						<tbody>
							<?php foreach ( $recent_posts as $rp ) : ?>
								<?php $edit = get_edit_post_link( $rp->ID ); $view = get_permalink( $rp->ID ); $st = get_post_status( $rp ); ?>
								<tr>
									<td><?php echo esc_html( get_the_title( $rp ) ); ?></td>
									<td><?php echo esc_html( self::status_label( $st ) ); ?></td>
									<td><?php echo esc_html( get_the_author_meta( 'display_name', $rp->post_author ) ); ?></td>
									<td><?php echo esc_html( get_the_date( '', $rp ) ); ?></td>
									<td>
										<?php if ( $edit ) : ?><a href="<?php echo esc_url( $edit ); ?>"><?php esc_html_e( 'Edit', 'october-mi' ); ?></a><?php endif; ?>
										<?php if ( 'publish' === $st && $view ) : ?> &middot; <a href="<?php echo esc_url( $view ); ?>" target="_blank" rel="noopener"><?php esc_html_e( 'View', 'october-mi' ); ?></a><?php endif; ?>
									</td>
								</tr>
							<?php endforeach; ?>
						</tbody>
					</table>
				<?php elseif ( ! $gen_running ) : ?>
					<p><em><?php esc_html_e( 'No posts generated yet.', 'october-mi' ); ?></em></p>
				<?php endif; ?>
			</div>

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Content brief', 'october-mi' ); ?></h2>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="octobermi_blog_save_brief" />
					<?php wp_nonce_field( 'octobermi_blog_save_brief' ); ?>

					<table class="form-table" role="presentation">
						<tr>
							<th scope="row"><label for="octobermi_topics"><?php esc_html_e( 'Topics & focus', 'october-mi' ); ?></label></th>
							<td>
								<textarea id="octobermi_topics" name="topics" rows="3" class="large-text" placeholder="<?php esc_attr_e( 'What themes should the blog own? Products, services, questions your customers ask…', 'october-mi' ); ?>"><?php echo esc_textarea( $brief['topics'] ); ?></textarea>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_audience"><?php esc_html_e( 'Audience', 'october-mi' ); ?></label></th>
							<td>
								<textarea id="octobermi_audience" name="audience" rows="2" class="large-text" placeholder="<?php esc_attr_e( 'Who are we writing for? Roles, industries, the problems they need solved.', 'october-mi' ); ?>"><?php echo esc_textarea( $brief['audience'] ); ?></textarea>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_tone"><?php esc_html_e( 'Tone of voice', 'october-mi' ); ?></label></th>
							<td>
								<textarea id="octobermi_tone" name="tone" rows="2" class="large-text" placeholder="<?php esc_attr_e( 'How should it sound? e.g. authoritative but warm; active voice; no jargon or hype words.', 'october-mi' ); ?>"><?php echo esc_textarea( $brief['tone'] ); ?></textarea>
								<p class="description"><?php esc_html_e( 'When connected, the engine also learns voice automatically from your existing pages and posts.', 'october-mi' ); ?></p>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_author"><?php esc_html_e( 'Attributed author', 'october-mi' ); ?></label></th>
							<td>
								<?php
								wp_dropdown_users( array(
									'name'             => 'author_id',
									'id'               => 'octobermi_author',
									'selected'         => (int) $brief['author_id'],
									'show_option_none' => __( '— Select an author —', 'october-mi' ),
									'option_none_value'=> 0,
									'capability'       => array( 'edit_posts' ),
								) );
								?>
								<p class="description"><?php esc_html_e( 'Every post is bylined to a real person for E-E-A-T. Pick who is accountable for this content.', 'october-mi' ); ?></p>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_cadence"><?php esc_html_e( 'Cadence', 'october-mi' ); ?></label></th>
							<td>
								<select id="octobermi_cadence" name="cadence">
									<option value="weekly" <?php selected( $brief['cadence'], 'weekly' ); ?>><?php esc_html_e( 'Weekly', 'october-mi' ); ?></option>
									<option value="biweekly" <?php selected( $brief['cadence'], 'biweekly' ); ?>><?php esc_html_e( 'Every two weeks', 'october-mi' ); ?></option>
									<option value="monthly" <?php selected( $brief['cadence'], 'monthly' ); ?>><?php esc_html_e( 'Monthly', 'october-mi' ); ?></option>
								</select>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_words"><?php esc_html_e( 'Target length', 'october-mi' ); ?></label></th>
							<td>
								<input type="number" id="octobermi_words" name="word_target" min="300" max="5000" step="100" value="<?php echo esc_attr( (int) $brief['word_target'] ); ?>" />
								<span class="description"><?php esc_html_e( 'words (benchmarked against the live search results when connected)', 'october-mi' ); ?></span>
							</td>
						</tr>
						<tr>
							<th scope="row"><?php esc_html_e( 'Publishing', 'october-mi' ); ?></th>
							<td>
								<fieldset>
									<label><input type="radio" name="publish_mode" value="draft" <?php checked( $brief['publish_mode'], 'draft' ); ?> /> <?php esc_html_e( 'Save as draft for review (recommended)', 'october-mi' ); ?></label><br />
									<label><input type="radio" name="publish_mode" value="auto" <?php checked( $brief['publish_mode'], 'auto' ); ?> /> <?php esc_html_e( 'Publish automatically (trusted auto-publish)', 'october-mi' ); ?></label>
								</fieldset>
								<p class="description"><?php esc_html_e( 'Premium sites should keep review on: a named author approving each post is itself the trust signal Google rewards.', 'october-mi' ); ?></p>
							</td>
						</tr>
						<tr>
							<th scope="row"><?php esc_html_e( 'Autopilot', 'october-mi' ); ?></th>
							<td>
								<label><input type="checkbox" name="autopilot" value="1" <?php checked( ! empty( $brief['autopilot'] ) ); ?> /> <?php esc_html_e( 'Automatically generate a new post on the cadence above', 'october-mi' ); ?></label>
								<p class="description">
									<?php
									if ( $next_run ) {
										printf(
											/* translators: %s: human-readable time until the next run. */
											esc_html__( 'Next automatic post in %s.', 'october-mi' ),
											esc_html( human_time_diff( time(), $next_run ) )
										);
									} else {
										esc_html_e( 'Off. Turn on to run hands-free; each post still lands per your publishing choice above.', 'october-mi' );
									}
									?>
								</p>
							</td>
						</tr>
					</table>

					<p><button type="submit" class="button button-primary"><?php esc_html_e( 'Save brief', 'october-mi' ); ?></button></p>
				</form>
			</div>
			</div><!-- /col-side -->
			</div><!-- /octobermi-grid -->
		</div>
		<?php
	}
}
