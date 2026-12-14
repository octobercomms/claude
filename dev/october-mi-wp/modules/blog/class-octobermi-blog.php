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
		OctoberMI_Blog_Alerts::ensure_scheduled();
	}

	public function deactivate() {
		// Stop the autopilot when the capability is switched off.
		OctoberMI_Blog_Scheduler::clear();
		// And stop the watchdog, or switching the capability off would email
		// to say the capability is off.
		OctoberMI_Blog_Alerts::clear();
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
		add_action( 'admin_post_octobermi_blog_autopilot', array( $this, 'handle_autopilot' ) );
		add_action( 'admin_post_octobermi_blog_alerts', array( $this, 'handle_alerts' ) );
		add_action( 'admin_post_octobermi_blog_categories', array( $this, 'handle_categories' ) );
		add_action( 'wp_ajax_octobermi_blog_job_status', array( $this, 'ajax_job_status' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_assets' ) );

		// Front-end structured data for generated posts.
		OctoberMI_Blog_Schema::init();

		// Autopilot scheduler (custom cron intervals + the recurring run).
		OctoberMI_Blog_Scheduler::init();

		// The watchdog that emails if autopilot stops. Deliberately booted
		// beside the scheduler rather than inside it: its whole value is that
		// it keeps its own time, so it can still report a scheduler that has
		// stopped keeping any.
		OctoberMI_Blog_Alerts::init();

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
			// Where a post goes when the model's category choice matches
			// nothing on the site. 0 leaves it to WordPress, which means
			// Uncategorized.
			'default_category' => 0,
			'autopilot'    => false,   // recurring auto-generation on the cadence
			// Email if autopilot stops. On by default, because the promise
			// this module makes is that you can stop looking at it, and that
			// promise is only safe if something tells you when to look again.
			'alerts'       => true,
			'alert_email'  => '',      // empty means the site admin address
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

	/**
	 * Why a model call cannot run right now: a machine-readable code and the
	 * sentence that goes with it.
	 *
	 * One function returns both halves because two callers need different
	 * ones. The screen needs the sentence. The stop alert needs the code,
	 * because one of the three conditions below is transient: a burst of
	 * manual generation trips the per-hour limit, and an alert reading the
	 * sentence alone would email "autopilot has stopped" over something that
	 * clears itself within the hour. Deciding this in two places, in the same
	 * order, is a drift waiting to happen.
	 *
	 * @param bool $with_rate Whether to include the per-hour generation limit.
	 * @return array code: '' when nothing blocks, else engine|cap|rate.
	 *               message: the same thing in words, '' when nothing blocks.
	 */
	public static function blocker( $with_rate = true ) {
		if ( ! OctoberMI_Claude::available() ) {
			return array(
				'code'    => 'engine',
				'message' => __( 'Configure the content engine first.', 'october-mi' ),
			);
		}
		if ( OctoberMI_Usage::over_cap() ) {
			return array(
				'code'    => 'cap',
				'message' => __( 'Monthly cost cap reached — raise it in Settings to continue.', 'october-mi' ),
			);
		}
		if ( $with_rate && OctoberMI_Jobs::count_recent( self::GENERATE_JOB, HOUR_IN_SECONDS ) >= self::MAX_GENERATE_PER_HOUR ) {
			return array(
				'code'    => 'rate',
				'message' => __( 'Too many posts generated in the last hour — try again shortly.', 'october-mi' ),
			);
		}
		return array( 'code' => '', 'message' => '' );
	}

	/** '' if a model call is allowed, else a human reason it's blocked. */
	public static function engine_blocked() {
		return self::blocker( false )['message'];
	}

	/** As engine_blocked(), plus the per-hour generation rate limit. */
	public static function generation_blocked() {
		return self::blocker()['message'];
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
		$brief   = self::brief();
		$job     = OctoberMI_Jobs::latest_of_type( self::GENERATE_JOB );
		$blocked = self::blocker();
		$latest  = self::latest_generated();

		return self::decide_state( array(
			'engine'       => OctoberMI_Claude::available(),
			'learned'      => (bool) OctoberMI_Blog_Context_Pack::get(),
			'planned'      => count( OctoberMI_Blog_Planner::all() ) > 0,
			'autopilot'    => ! empty( $brief['autopilot'] ),
			'module_on'    => OctoberMI_Settings::is_module_enabled( 'blog' ),
			'blocker'      => $blocked['message'],
			'blocker_code' => $blocked['code'],
			'next'         => OctoberMI_Blog_Scheduler::next_run(),
			'written'      => self::generated_count(),
			'interval'     => OctoberMI_Blog_Scheduler::interval( $brief['cadence'] ),
			'last_post_at' => $latest ? (int) get_post_timestamp( $latest ) : 0,
			'job_status'   => $job && isset( $job['status'] ) ? (string) $job['status'] : '',
			'job_error'    => $job && isset( $job['error'] ) ? (string) $job['error'] : '',
			// 'schedule' for a cron run, '' for one somebody pressed. The stop
			// alert needs to tell them apart: a manual run that failed put its
			// error in front of the person who started it.
			'job_source'   => $job && isset( $job['payload']['source'] ) ? (string) $job['payload']['source'] : '',
			'job_at'       => $job && ! empty( $job['updated_at'] ) ? (int) strtotime( $job['updated_at'] . ' UTC' ) : 0,
			'now'          => time(),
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
			'code'         => 'running',
			'blocker'      => '',
			// Which blocker, for a caller that has to act on it rather than
			// print it: '' | 'engine' | 'cap' | 'rate' | 'module'.
			'blocker_code' => '',
			'next'         => (int) $get( 'next', 0 ),
			'late'         => 0,
			'error'        => '',
			'failed_at'    => 0,
			// Where the failed run came from: 'schedule', or '' for a run
			// somebody started by hand.
			'source'       => '',
			'written'      => (int) $get( 'written', 0 ),
			// Seconds between scheduled runs, and when the most recent post
			// was written. The stop alert measures the outcome against these:
			// every other thing it watches is a proxy for "is the blog being
			// written", and these two are what actually say.
			'interval'     => (int) $get( 'interval', 0 ),
			'last_post_at' => (int) $get( 'last_post_at', 0 ),
			// Carried out again so a caller can measure `next` against the
			// same clock the decision used, instead of calling time() itself
			// and getting an answer a second later.
			'now'          => $now,
			'steps'        => array(),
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
			$out['code']         = 'blocked';
			$out['blocker']      = __( 'The Blog Autopilot capability is switched off in Settings.', 'october-mi' );
			$out['blocker_code'] = 'module';
			return $out;
		}

		$blocker = (string) $get( 'blocker', '' );
		if ( '' !== $blocker ) {
			$out['code']         = 'blocked';
			$out['blocker']      = $blocker;
			$out['blocker_code'] = (string) $get( 'blocker_code', '' );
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
			$out['source']    = (string) $get( 'job_source', '' );
			return $out;
		}

		if ( $out['written'] <= 0 ) {
			$out['code'] = 'first_run';
			return $out;
		}

		return $out;
	}

	/**
	 * Is a post actually coming?
	 *
	 * True only where the engine will really produce one. Off, blocked and
	 * unscheduled all leave a live cron timestamp lying about, and printing it
	 * is how the old screen promised "Next run in 6 days" to a site that had
	 * reached its cost cap and would write nothing for eleven months.
	 *
	 * Used by the stat row and by the schedule projection both, so the date in
	 * the header and the dates in the table cannot contradict each other.
	 *
	 * @param string $code A state code from decide_state().
	 * @return bool
	 */
	public static function expects_post( $code ) {
		return in_array( $code, array( 'running', 'first_run', 'failed', 'overdue' ), true );
	}

	// =====================================================================
	// Categories
	// =====================================================================

	/** Posts that found no category, newest last. */
	const MISSES_OPTION = 'octobermi_blog_category_misses';

	/** How many misses before the screen says a category is missing. */
	const GAP_AFTER = 4;

	/** Most misses kept. Older ones have stopped being evidence of anything. */
	const MISSES_KEPT = 12;

	/** When the answer was last "that is not a gap". */
	const GAP_SNOOZE_OPTION = 'octobermi_blog_category_gap_snoozed';

	/**
	 * Set when the answer to the setup proposal was "no".
	 *
	 * The proposal shipped without one, and that was the worse half of a
	 * mistake: the finding drawn from four real articles could be dismissed,
	 * while the guess drawn from a plan could not. A site that does not use
	 * categories, and plenty do not, got a full-width card above the fold on
	 * every page load, a band telling it to set categories up first, and no
	 * primary button anywhere on the screen, for ever. That is a louder nag
	 * than the one the snooze removed, and it could not time out.
	 *
	 * Permanent rather than snoozed, because "we do not use categories" is a
	 * decision about the site rather than an observation that might age. The
	 * way back is to create one under Posts, Categories, which makes the
	 * proposal moot anyway.
	 */
	const PROPOSAL_DECLINED_OPTION = 'octobermi_blog_category_proposal_declined';

	/**
	 * How long "not a gap" holds.
	 *
	 * Clearing the record alone is not an answer, because the evidence rebuilds
	 * itself: a site that routes unmatched posts to a general category on
	 * purpose would be asked the same question every four posts, which on a
	 * weekly blog is monthly, for ever. A quarter is long enough that the
	 * question only returns if the content has gone on diverging for three
	 * months, and short enough that a real gap is not buried.
	 */
	const GAP_SNOOZE = 90 * DAY_IN_SECONDS;

	/**
	 * Categories to offer at setup, or an empty array.
	 *
	 * Offered ONLY to a site with no categories of its own. An established
	 * site keeps the scheme it has: a proposal engine pointed at a working
	 * taxonomy finds something to suggest every time it runs, somebody
	 * approves one in a hurry, and a year later the archive holds eleven
	 * categories with two posts each. The only route to a new category on
	 * such a site is category_gap(), which waits for articles that have
	 * actually failed to find a home.
	 *
	 * @return string[] Proposed names, already filtered of anything existing.
	 */
	public static function category_proposal() {
		if ( OctoberMI_Blog_Writer::category_names() ) {
			return array();
		}
		if ( get_option( self::PROPOSAL_DECLINED_OPTION, 0 ) ) {
			return array();
		}
		$out = array();
		foreach ( OctoberMI_Blog_Planner::clusters() as $name ) {
			if ( ! get_term_by( 'name', $name, 'category' ) ) {
				$out[] = $name;
			}
		}
		// A blog with more than this is using categories as tags, and nobody
		// browses an archive of fourteen near-identical headings.
		return array_slice( $out, 0, 8 );
	}

	/**
	 * Record a post that no category fitted.
	 *
	 * The evidence this keeps is the whole argument for not guessing. A model
	 * asked "what categories is this site missing?" will answer, every time,
	 * whether or not anything is missing. A post that was written, offered
	 * every category the site has, and matched none of them is a gap that has
	 * happened rather than one that has been imagined.
	 *
	 * @param int $post_id
	 */
	public static function record_category_miss( $post_id ) {
		$post_id = (int) $post_id;
		if ( $post_id <= 0 ) {
			return;
		}
		// A post on a site with no categories did not fail to find a home.
		// There was no home to find, the writer was offered nothing to choose
		// from, and category_proposal() already covers that site. Without this
		// line a blank site reaches the threshold on its first four posts and
		// the screen shows the proposal and the proved gap at once, both
		// naming the same clusters.
		if ( ! OctoberMI_Blog_Writer::category_names() ) {
			return;
		}
		$misses = self::category_misses();
		foreach ( $misses as $m ) {
			if ( (int) $m['post_id'] === $post_id ) {
				return; // a regenerated post is not a second piece of evidence
			}
		}
		$misses[] = array(
			'post_id' => $post_id,
			'title'   => (string) get_the_title( $post_id ),
			'cluster' => OctoberMI_Blog_Planner::cluster_for_post( $post_id ),
			'at'      => time(),
		);
		update_option( self::MISSES_OPTION, array_slice( $misses, -self::MISSES_KEPT ), false );
	}

	/** @return array The recorded misses, oldest first. */
	public static function category_misses() {
		$stored = get_option( self::MISSES_OPTION, array() );
		if ( ! is_array( $stored ) ) {
			return array();
		}
		// A post deleted since is no longer evidence of anything.
		return array_values( array_filter( $stored, function ( $m ) {
			return is_array( $m ) && ! empty( $m['post_id'] ) && get_post_status( (int) $m['post_id'] );
		} ) );
	}

	public static function clear_category_misses() {
		delete_option( self::MISSES_OPTION );
	}

	/**
	 * A category the content has proved is missing, or null.
	 *
	 * @return array|null {
	 *     @type int      $count     How many posts found no home.
	 *     @type string[] $titles    Their titles.
	 *     @type string   $suggested A name to prefill, from the pillar those
	 *                               posts were planned under. '' when the plan
	 *                               no longer records one.
	 * }
	 */
	public static function category_gap() {
		$snoozed = (int) get_option( self::GAP_SNOOZE_OPTION, 0 );
		if ( $snoozed && ( $snoozed + self::GAP_SNOOZE ) > time() ) {
			return null;
		}

		$misses = self::category_misses();
		if ( count( $misses ) < self::GAP_AFTER ) {
			return null;
		}

		// The commonest pillar among them, which is a suggestion drawn from
		// the plan rather than a second opinion about the site.
		$tally = array();
		foreach ( $misses as $m ) {
			$c = isset( $m['cluster'] ) ? trim( (string) $m['cluster'] ) : '';
			if ( '' === $c || get_term_by( 'name', $c, 'category' ) ) {
				continue;
			}
			$key = strtolower( $c );
			if ( ! isset( $tally[ $key ] ) ) {
				$tally[ $key ] = array( 'name' => $c, 'n' => 0 );
			}
			$tally[ $key ]['n']++;
		}
		$suggested = '';
		$best      = 0;
		foreach ( $tally as $row ) {
			if ( $row['n'] > $best ) {
				$best      = $row['n'];
				$suggested = $row['name'];
			}
		}

		return array(
			'count'     => count( $misses ),
			'titles'    => array_values( array_filter( wp_list_pluck( $misses, 'title' ) ) ),
			'suggested' => $suggested,
			// When this was last dismissed, or 0. The screen says so, because
			// a question that returns unexplained reads as one that was never
			// answered. Every miss behind it was recorded after that date:
			// the record is cleared on dismissal and keeps accruing during the
			// snooze, so the evidence really is new.
			'dismissed' => $snoozed,
		);
	}

	/**
	 * How close a run has to be before the screen says "now" instead of a date.
	 *
	 * An hour, not a minute. WP-Cron fires on a page request, so a run two
	 * minutes away on a quiet site can sit there for most of an hour, and
	 * "being written now" is still the truer answer than a date: nothing is
	 * waiting on the cadence, only on the next visitor.
	 */
	const IMMINENT_WITHIN = HOUR_IN_SECONDS;

	/**
	 * Is the post this state is waiting for being written about now?
	 *
	 * Deliberately not a state code of its own. Adding one would mean every
	 * list of codes in the alerts had to learn it, and the alerts do not care:
	 * what they watch is whether a post is coming, which `first_run` already
	 * says. This is a question about wording.
	 *
	 * @param array $state A state from decide_state().
	 * @return bool
	 */
	public static function imminent( array $state ) {
		$next = isset( $state['next'] ) ? (int) $state['next'] : 0;
		$now  = isset( $state['now'] ) ? (int) $state['now'] : 0;
		if ( $next <= 0 || $now <= 0 ) {
			return false;
		}
		return $next <= $now + self::IMMINENT_WITHIN;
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
	/**
	 * The most recent post autopilot produced, whatever state it is in.
	 *
	 * Includes drafts, because a draft is a post that was written: the
	 * question this answers is whether the machine is still producing, not
	 * whether anybody has approved what it produced. Callers that quote the
	 * date to a human have to say which, or "last post written: 2 Nov" reads
	 * as a post on the blog when it may be sitting in the review queue.
	 *
	 * @return WP_Post|null
	 */
	public static function latest_generated() {
		$q = new WP_Query( array(
			'post_type'      => 'post',
			'post_status'    => array( 'publish', 'future', 'draft', 'pending' ),
			'meta_key'       => OctoberMI_Blog_Schema::META_GENERATED, // phpcs:ignore WordPress.DB.SlowDBQuery
			'posts_per_page' => 1,
			'orderby'        => 'date',
			'order'          => 'DESC',
		) );
		return $q->posts ? $q->posts[0] : null;
	}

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

	/**
	 * How far ahead a projected date keeps day precision.
	 *
	 * Beyond this the arithmetic is still arithmetic, but naming a weekday
	 * eleven months out from a monthly cadence is false precision by
	 * construction: a single slipped run moves every date after it.
	 */
	const DATE_PRECISION_WINDOW = 8 * WEEK_IN_SECONDS;

	/**
	 * A projected date, at the precision it deserves.
	 *
	 * Day precision with the weekday inside the window, because the weekday is
	 * what makes a cadence legible: "ah, Tuesdays" is read in one glance. Month
	 * and year beyond it. Never a time of day: WP-Cron fires on site requests,
	 * so an hour-precise projection is a lie you can measure.
	 *
	 * @param int $ts  The projected moment.
	 * @param int $now Treated as current; defaults to now.
	 * @return string Prefixed with a tilde, which the legend under the table explains.
	 */
	public static function projected_label( $ts, $now = 0 ) {
		$ts  = (int) $ts;
		$now = $now > 0 ? (int) $now : time();
		if ( $ts <= 0 ) {
			return '';
		}
		$fmt = ( $ts - $now ) > self::DATE_PRECISION_WINDOW ? 'M Y' : 'D j M';
		return '~ ' . wp_date( $fmt, $ts );
	}

	/**
	 * One vocabulary for the whole life of a topic.
	 *
	 * The plan said Queued and Written; the post list said Draft (review),
	 * Scheduled and Published. Two vocabularies for one lifecycle, neither
	 * reaching from one end to the other, which is why "one says written but
	 * where?" was a reasonable question rather than a misreading.
	 *
	 * "Written" is gone. claim_next() marks a row used BEFORE the article
	 * exists, so the word described our bookkeeping while being read as a
	 * statement about the blog.
	 *
	 * @param string $stage Internal stage id.
	 * @return string
	 */
	public static function stage_label( $stage ) {
		$map = array(
			'planned'   => __( 'Planned', 'october-mi' ),
			'next'      => __( 'Next up', 'october-mi' ),
			'writing'   => __( 'Writing now', 'october-mi' ),
			'review'    => __( 'In review', 'october-mi' ),
			'scheduled' => __( 'Scheduled to publish', 'october-mi' ),
			'published' => __( 'Published', 'october-mi' ),
			'missing'   => __( 'Not written', 'october-mi' ),
		);
		return isset( $map[ $stage ] ) ? $map[ $stage ] : $stage;
	}

	/** A WordPress post status, in the vocabulary above. */
	private static function stage_for_status( $status ) {
		switch ( $status ) {
			case 'publish':
				return 'published';
			case 'future':
				return 'scheduled';
			default:
				return 'review';
		}
	}

	/**
	 * The plan and the posts as one timeline.
	 *
	 * Two tables describing one sequence is what made the screen unreadable:
	 * the plan knew what was coming and the editorial queue knew what had
	 * happened, and nothing joined them, so neither could answer "when does
	 * this publish and where is it now".
	 *
	 * Rows come back in reading order: what is coming, soonest first, then
	 * what exists, most recent first. The caller draws the divider between
	 * them.
	 *
	 * A row whose plan entry was claimed but has no post behind it is reported
	 * as 'missing' rather than hidden. That is the state a failed run used to
	 * leave, reading "Written" for ever, and it is the one row on this screen
	 * that needs a human.
	 *
	 * @param array $state       The autopilot state, for the projection.
	 * @param bool  $gen_running Whether a generate job is in flight, which is
	 *                           what tells a row being written right now from
	 *                           one a dead run abandoned.
	 * @param int   $past        How many existing posts to show.
	 * @return array {
	 *     @type array $upcoming Rows not yet written.
	 *     @type array $existing Rows that produced a post, or failed to.
	 * }
	 */
	public static function schedule_rows( array $state, $gen_running = false, $past = 5 ) {
		$plan  = OctoberMI_Blog_Planner::all();
		$dates = array();
		// No dates at all when nothing is scheduled. Inventing a timetable for
		// a system that is switched off is the worst answer available.
		if ( self::expects_post( $state['code'] ) ) {
			$dates = OctoberMI_Blog_Planner::projected_dates(
				$state['next'],
				OctoberMI_Blog_Scheduler::interval( self::brief()['cadence'] )
			);
		}

		$upcoming = array();
		$by_post  = array();
		$first    = true;
		foreach ( $plan as $i => $item ) {
			$status = isset( $item['status'] ) ? $item['status'] : 'queued';
			$row    = array(
				'index'   => $i,
				'title'   => isset( $item['title'] ) ? $item['title'] : '',
				'angle'   => isset( $item['angle'] ) ? $item['angle'] : '',
				'cluster' => isset( $item['cluster'] ) ? $item['cluster'] : '',
				'post_id' => isset( $item['post_id'] ) ? (int) $item['post_id'] : 0,
				'when'    => 0,
				'stage'   => 'planned',
			);
			if ( 'used' !== $status ) {
				$row['when']  = isset( $dates[ $i ] ) ? $dates[ $i ] : 0;
				$row['stage'] = $first ? 'next' : 'planned';
				$first        = false;
				$upcoming[]   = $row;
				continue;
			}
			if ( $row['post_id'] > 0 ) {
				$by_post[ $row['post_id'] ] = $row;
				continue;
			}
			// Claimed, no post. Either a run that is writing it right now, or
			// one that died before this plugin recorded the link.
			$row['stage'] = $gen_running ? 'writing' : 'missing';
			$row['when']  = 0;
			$upcoming[]   = $row;
		}

		$posts = get_posts( array(
			'post_type'        => 'post',
			'post_status'      => array( 'publish', 'draft', 'future', 'pending' ),
			'numberposts'      => (int) $past,
			'orderby'          => 'date',
			'order'            => 'DESC',
			'meta_key'         => OctoberMI_Blog_Schema::META_GENERATED, // phpcs:ignore WordPress.DB.SlowDBQuery
			'suppress_filters' => false,
		) );

		$existing = array();
		foreach ( $posts as $p ) {
			$plan_row   = isset( $by_post[ $p->ID ] ) ? $by_post[ $p->ID ] : array();
			$existing[] = array(
				'index'   => isset( $plan_row['index'] ) ? $plan_row['index'] : null,
				'title'   => get_the_title( $p ),
				'angle'   => isset( $plan_row['angle'] ) ? $plan_row['angle'] : '',
				// An ad hoc post has no cluster, which is itself worth seeing:
				// it is a post that is not part of the plan.
				'cluster' => isset( $plan_row['cluster'] ) ? $plan_row['cluster'] : '',
				'post_id' => (int) $p->ID,
				'when'    => (int) get_post_timestamp( $p ),
				'stage'   => self::stage_for_status( get_post_status( $p ) ),
				'author'  => get_the_author_meta( 'display_name', $p->post_author ),
			);
		}

		return array( 'upcoming' => $upcoming, 'existing' => $existing );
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

	/**
	 * Switch the stop alert on from the Autopilot card.
	 *
	 * One click, from the warning that reports it is off, rather than a scroll
	 * past the fold into a six-field form. It only ever switches ON: the card
	 * never offers to turn it off, because that is not an action anybody needs
	 * one click away.
	 */
	public function handle_alerts() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_alerts' );

		$brief           = self::brief();
		$brief['alerts'] = true;
		update_option( self::BRIEF_OPTION, $brief, false );

		wp_safe_redirect( add_query_arg(
			array(
				'page'             => self::MENU_SLUG,
				'octobermi_notice' => rawurlencode( sprintf(
					/* translators: %s: an email address. */
					__( 'You will be emailed at %s if autopilot stops.', 'october-mi' ),
					OctoberMI_Blog_Alerts::recipient()
				) ),
				'octobermi_ok'     => '1',
			),
			admin_url( 'admin.php' )
		) );
		exit;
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
			// Validated as a real category rather than trusted as a number, so
			// a stale select from a deleted term cannot file posts under an id
			// that no longer exists.
			'default_category' => isset( $_POST['default_category'] ) && get_term( absint( $_POST['default_category'] ), 'category' ) instanceof WP_Term
				? absint( $_POST['default_category'] )
				: 0,
			// The switch lives on the Autopilot card now, not in this form, so
			// it is carried over rather than read from the post. Reading a
			// field that is no longer rendered would silently switch autopilot
			// off every time the brief was saved: the exact failure this
			// screen is being rebuilt to stop.
			'autopilot'    => ! empty( self::brief()['autopilot'] ),
			'alerts'       => ! empty( $_POST['alerts'] ),
			// Falls back to what is stored rather than to empty. A field that
			// is absent from the post for any reason, disabled, removed by a
			// filter, is not somebody asking for the address to be forgotten.
			'alert_email'  => isset( $_POST['alert_email'] )
				? sanitize_email( wp_unslash( $_POST['alert_email'] ) )
				: (string) self::brief()['alert_email'],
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

	/**
	 * Create the categories somebody asked for.
	 *
	 * Taxonomy is a one-way door. It shows in URLs, in menus, in the archive
	 * and to Google, and removing a category later does not un-index the pages
	 * it made. So nothing here runs on a schedule and nothing runs without a
	 * person: the names are proposed, they are editable before creation, and
	 * creating them is a click somebody makes.
	 *
	 * The writer is told to choose from the categories that exist and the
	 * publisher resolves against the same list, so neither of them can reach
	 * this code. This is the only place in the module that creates a term.
	 */
	public function handle_categories() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_categories' );

		/*
		 * "That is not a gap." Without this the finding has no way out: the
		 * misses are already recorded, so a screen reporting four posts with
		 * no home would go on reporting them after the answer is no.
		 *
		 * It clears the evidence AND holds the question for a quarter. Clearing
		 * alone would not have been an answer: the record rebuilds itself from
		 * the next four posts, so a site filing unmatched posts under a
		 * general category on purpose would be asked the same thing monthly.
		 * The snooze is not permanent either, because content drifts and a
		 * gap that is still there in three months is worth raising again.
		 */
		/*
		 * "We do not use categories." The proposal needs its own way out and
		 * cannot borrow the gap's: the gap clears evidence that rebuilds
		 * itself, while nothing ever empties a proposal except creating a
		 * category. Permanent, because this is a decision about the site.
		 */
		if ( ! empty( $_POST['decline'] ) ) {
			update_option( self::PROPOSAL_DECLINED_OPTION, time(), false );
			wp_safe_redirect( add_query_arg(
				array(
					'page'             => self::MENU_SLUG,
					'octobermi_notice' => rawurlencode( __( 'Noted. Posts will keep going to Uncategorized, and you can add categories yourself under Posts, Categories at any time.', 'october-mi' ) ),
					'octobermi_ok'     => '1',
				),
				admin_url( 'admin.php' )
			) );
			exit;
		}

		if ( ! empty( $_POST['dismiss'] ) ) {
			self::clear_category_misses();
			update_option( self::GAP_SNOOZE_OPTION, time(), false );
			wp_safe_redirect( add_query_arg(
				array(
					'page'             => self::MENU_SLUG,
					'octobermi_notice' => rawurlencode( __( 'Noted. You will not be asked again for three months.', 'october-mi' ) ),
					'octobermi_ok'     => '1',
				),
				admin_url( 'admin.php' )
			) );
			exit;
		}

		$raw   = isset( $_POST['category'] ) && is_array( $_POST['category'] ) ? wp_unslash( $_POST['category'] ) : array();
		$made  = array();
		$had   = array();
		$seen  = array();

		foreach ( $raw as $name ) {
			$name = sanitize_text_field( (string) $name );
			$name = trim( preg_replace( '/\s+/', ' ', $name ) );
			if ( '' === $name || mb_strlen( $name ) > 60 ) {
				continue;
			}
			// Two boxes typed with the same name is one category, not an
			// error worth stopping for.
			$key = strtolower( $name );
			if ( isset( $seen[ $key ] ) ) {
				continue;
			}
			$seen[ $key ] = true;

			if ( get_term_by( 'name', $name, 'category' ) ) {
				$had[] = $name;
				continue;
			}
			$term = wp_insert_term( $name, 'category' );
			if ( is_wp_error( $term ) ) {
				OctoberMI_Log::error( 'blog.category', 'Could not create category', array(
					'name'    => $name,
					'message' => $term->get_error_message(),
				) );
				continue;
			}
			$made[] = $name;
		}

		if ( $made ) {
			// The misses were the argument for creating one. Once a category
			// exists, keeping them would have the screen asking for the same
			// thing again on the next post.
			self::clear_category_misses();
			// And a dismissal from three months ago must not gag a gap that
			// the new scheme turns out not to cover.
			delete_option( self::GAP_SNOOZE_OPTION );
		}

		if ( $made ) {
			$msg = sprintf(
				/* translators: %s: a comma-separated list of category names. */
				_n( 'Created the category %s.', 'Created the categories %s.', count( $made ), 'october-mi' ),
				implode( ', ', $made )
			);
			$ok = true;
		} elseif ( $had ) {
			$msg = __( 'Those categories already exist. Nothing was created.', 'october-mi' );
			$ok  = true;
		} else {
			// There is nothing to select on this screen: only fields to fill
			// or clear. This is also what somebody gets for clearing every
			// field on purpose, so it names the way to say that properly
			// rather than reading as an error they have to put right.
			$msg = __( 'No names were filled in, so nothing was created. Use "We do not use categories" if that is what you meant.', 'october-mi' );
			$ok  = false;
		}

		wp_safe_redirect( add_query_arg(
			array(
				'page'              => self::MENU_SLUG,
				'octobermi_notice'  => rawurlencode( $msg ),
				'octobermi_ok'      => $ok ? '1' : '0',
			),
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
		$gone = OctoberMI_Blog_Planner::clear_unwritten();
		wp_safe_redirect( add_query_arg(
			array(
				'page'             => self::MENU_SLUG,
				'octobermi_notice' => rawurlencode( sprintf(
					/* translators: %d: how many topics were removed. */
					_n( '%d unwritten topic removed. Posts already written are untouched.', '%d unwritten topics removed. Posts already written are untouched.', $gone, 'october-mi' ),
					$gone
				) ),
				'octobermi_ok'     => '1',
			),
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

	/**
	 * Turn autopilot on or off.
	 *
	 * Its own action rather than a checkbox in the brief, so the control sits
	 * where its consequence is reported. The checkbox was the last row of a
	 * settings form about 1,200px below the sentence describing its effect, in
	 * a different column, which meant you could never see the switch and what
	 * it did at the same time.
	 */
	public function handle_autopilot() {
		if ( ! current_user_can( self::CAP ) ) {
			wp_die( esc_html__( 'You do not have permission to do that.', 'october-mi' ) );
		}
		check_admin_referer( 'octobermi_blog_autopilot' );

		$on    = ! empty( $_POST['on'] );
		$brief = self::brief();
		$brief['autopilot'] = $on;
		update_option( self::BRIEF_OPTION, $brief, false );
		OctoberMI_Blog_Scheduler::reschedule();

		if ( $on ) {
			$next = OctoberMI_Blog_Scheduler::next_run();
			$msg  = $next
				? sprintf(
					/* translators: %s: a date, e.g. "Tue 9 Dec". */
					__( 'Autopilot is on. The first post is due %s.', 'october-mi' ),
					wp_date( 'D j M', $next )
				)
				: __( 'Autopilot is on.', 'october-mi' );
		} else {
			$msg = __( 'Autopilot is off. Nothing will be written until you turn it back on.', 'october-mi' );
		}

		wp_safe_redirect( add_query_arg(
			array( 'page' => self::MENU_SLUG, 'octobermi_notice' => rawurlencode( $msg ), 'octobermi_ok' => '1' ),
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

		$brief         = self::brief();
		$engine_ready  = OctoberMI_Claude::available();
		$pack          = OctoberMI_Blog_Context_Pack::get();
		$learn_job     = OctoberMI_Jobs::latest_of_type( OctoberMI_Blog_Context_Pack::JOB_TYPE );
		$learn_running = $learn_job && in_array( $learn_job['status'], array( 'queued', 'running' ), true );
		$gen_job       = OctoberMI_Jobs::latest_of_type( self::GENERATE_JOB );
		$gen_running   = $gen_job && in_array( $gen_job['status'], array( 'queued', 'running' ), true );
		$plan          = OctoberMI_Blog_Planner::all();
		$plan_job      = OctoberMI_Jobs::latest_of_type( OctoberMI_Blog_Planner::JOB_TYPE );
		$plan_running  = $plan_job && in_array( $plan_job['status'], array( 'queued', 'running' ), true );
		$queued        = count( OctoberMI_Blog_Planner::queued() );

		// One computation of what is actually happening, from the same guards
		// the cron entry point checks. Everything below reads from it.
		$state    = self::autopilot_state();
		$rows     = self::schedule_rows( $state, $gen_running );

		/*
		 * Categories, worked out up here because the Autopilot card below has
		 * to know. An outstanding proposal changes what the right next action
		 * is, and the card's own switch was happy to be the primary button
		 * while the real next step sat below it.
		 *
		 * Mutually exclusive: record_category_miss() records nothing on a site
		 * with no categories, so these cannot both be live, and the suggested
		 * name in a gap is drawn from the same clusters a proposal would
		 * offer. Belt and braces, because the same name in two inputs under
		 * two headings is the worst version of this screen.
		 */
		$proposal = self::category_proposal();
		$gap      = $proposal ? null : self::category_gap();
		$author   = $brief['author_id'] ? get_the_author_meta( 'display_name', (int) $brief['author_id'] ) : '';
		$cadence  = self::cadence_label( $brief['cadence'] );
		$to_draft = ! isset( $brief['publish_mode'] ) || 'auto' !== $brief['publish_mode'];
		// Two different figures, depending on whose key paid for it. On a site
		// using its own key, the site counted the tokens and estimated the
		// cost. On one using a key October manages, the site never sees the
		// key, the usage or the prices, so the platform reports what it has
		// spent and against what cap; null means it has not reported yet, and
		// the stat says so rather than showing a confident $0.00.
		$managed  = OctoberMI_Usage::platform_spend();
		$cap      = $managed ? (float) $managed['cap'] : (float) OctoberMI_Settings::get( 'monthly_cost_cap', 0 );
		$spent    = $managed ? (float) $managed['spend'] : OctoberMI_Usage::month_cost();
		$no_spend = ( null === $managed && OctoberMI_Settings::is_managed_key() );
		$settings = admin_url( 'admin.php?page=' . OctoberMI_Admin::SLUG );

		$notice    = isset( $_GET['octobermi_notice'] ) ? sanitize_text_field( wp_unslash( $_GET['octobermi_notice'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
		$notice_ok = isset( $_GET['octobermi_ok'] ) ? (bool) (int) $_GET['octobermi_ok'] : true; // phpcs:ignore WordPress.Security.NonceVerification.Recommended

		/**
		 * Where the finished post goes, in one clause, reused everywhere.
		 *
		 * "Autopilot" and "Publish automatically" were two vocabularies for
		 * one idea sitting in the same form, both reading as "it does it by
		 * itself". Naming the author makes the consequence concrete.
		 */
		$destination = $to_draft
			? ( $author
				? sprintf( /* translators: %s: the author's name. */ __( 'saves it as a draft for %s to approve', 'october-mi' ), $author )
				: __( 'saves it as a draft for review', 'october-mi' ) )
			: __( 'publishes it immediately', 'october-mi' );
		?>
		<div class="wrap octobermi-wrap">
			<h1><?php esc_html_e( 'Blog Autopilot', 'october-mi' ); ?></h1>

			<?php if ( '' !== $notice ) : ?>
				<div class="notice <?php echo $notice_ok ? 'notice-success' : 'notice-error'; ?> is-dismissible">
					<p><?php echo esc_html( $notice ); ?></p>
				</div>
			<?php endif; ?>

			<?php
			/*
			 * The one element that carries "this is set up and will keep
			 * running". Full width at the top, because a band across the top
			 * is the only place a glance reliably lands, and because the
			 * subject of this page is whether the blog is being written — not
			 * whether an API key exists, which is what the old green tick
			 * reported. Green is now reserved for a system running correctly
			 * and unattended.
			 */
			?>
			<div class="octobermi-card octobermi-autopilot octobermi-state-<?php echo esc_attr( $state['code'] ); ?>">
				<div class="octobermi-autopilot-head">
					<h2><?php esc_html_e( 'Autopilot', 'october-mi' ); ?></h2>
					<div class="octobermi-autopilot-actions">
						<?php if ( 'setup' !== $state['code'] ) : ?>
							<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
								<input type="hidden" name="action" value="octobermi_blog_autopilot" />
								<input type="hidden" name="on" value="<?php echo empty( $brief['autopilot'] ) ? '1' : '0'; ?>" />
								<?php wp_nonce_field( 'octobermi_blog_autopilot' ); ?>
								<?php
								/*
								 * Not the primary button while categories are
								 * still to be made. The band says "turn it on"
								 * in the loudest control on the page, and on a
								 * site with no categories that is the wrong
								 * next move: the first post is written within
								 * minutes and lands in Uncategorized. The
								 * stylesheet reserves the accent for the
								 * action, so two of them means neither is.
								 */
								?>
								<button type="submit" class="button <?php echo ( empty( $brief['autopilot'] ) && ! $proposal ) ? 'button-primary' : ''; ?>">
									<?php echo empty( $brief['autopilot'] )
										? esc_html__( 'Turn autopilot on', 'october-mi' )
										: esc_html__( 'Turn autopilot off', 'october-mi' ); ?>
								</button>
							</form>
						<?php endif; ?>
						<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
							<input type="hidden" name="action" value="octobermi_blog_generate" />
							<?php wp_nonce_field( 'octobermi_blog_generate' ); ?>
							<button type="submit" class="button <?php echo ( ( 'first_run' === $state['code'] || 'setup' === $state['code'] ) && ! $proposal ) ? 'button-primary' : ''; ?>" <?php disabled( ! $engine_ready || $gen_running ); ?>>
								<?php echo 0 === $state['written']
									? esc_html__( 'Write the first post now', 'october-mi' )
									: esc_html__( 'Write one now', 'october-mi' ); ?>
							</button>
						</form>
					</div>
				</div>

				<?php /* The headline. One sentence, stating the state. */ ?>
				<p class="octobermi-autopilot-headline">
					<?php
					switch ( $state['code'] ) {
						case 'setup':
							echo '<span class="octobermi-dot octobermi-dot-idle"></span>';
							esc_html_e( 'Autopilot is not set up yet.', 'october-mi' );
							break;
						case 'off':
							echo '<span class="octobermi-dot octobermi-dot-idle"></span>';
							esc_html_e( 'Autopilot is off. Nothing will be written until you turn it on.', 'october-mi' );
							break;
						case 'blocked':
							echo '<span class="octobermi-dot octobermi-dot-bad"></span>';
							esc_html_e( 'Autopilot is on but it cannot write.', 'october-mi' );
							break;
						case 'unscheduled':
							echo '<span class="octobermi-dot octobermi-dot-bad"></span>';
							esc_html_e( 'Autopilot is on but no run is scheduled, so nothing will happen.', 'october-mi' );
							break;
						case 'overdue':
							echo '<span class="octobermi-dot octobermi-dot-bad"></span>';
							printf(
								/* translators: %s: a date, e.g. "Tue 2 Dec". */
								esc_html__( 'Autopilot is overdue. The post due %s has not been written.', 'october-mi' ),
								esc_html( wp_date( 'D j M', $state['next'] ) )
							);
							break;
						case 'failed':
							echo '<span class="octobermi-dot octobermi-dot-warn"></span>';
							esc_html_e( 'Autopilot is on, but the last run failed.', 'october-mi' );
							break;
						case 'first_run':
							echo '<span class="octobermi-dot octobermi-dot-good"></span>';
							if ( self::imminent( $state ) ) {
								// Printing "due ~ Thu 4 Dec" for a post being
								// written while you read the sentence is how a
								// working system reads as a wait.
								esc_html_e( 'Autopilot is on. The first post is being written now.', 'october-mi' );
							} else {
								printf(
									/* translators: %s: a projected date, e.g. "~ Tue 9 Dec". */
									esc_html__( 'Autopilot is on. The first post is due %s.', 'october-mi' ),
									esc_html( self::projected_label( $state['next'] ) )
								);
							}
							break;
						default:
							echo '<span class="octobermi-dot octobermi-dot-good"></span>';
							printf(
								/* translators: %s: a date, e.g. "Tue 9 Dec". */
								esc_html__( 'Autopilot is running. Next post %s.', 'october-mi' ),
								esc_html( self::projected_label( $state['next'] ) )
							);
							break;
					}
					?>
				</p>

				<?php /* The supporting line: what it will do, or what to do about it. */ ?>
				<p class="octobermi-autopilot-detail">
					<?php
					switch ( $state['code'] ) {
						case 'setup':
							esc_html_e( 'Three steps, then it runs on its own.', 'october-mi' );
							break;

						case 'off':
							/*
							 * With categories still to make, this line used to
							 * instruct the wrong move: the first post is
							 * written within a couple of minutes of switching
							 * on, so on a site with no categories the one
							 * thing "turn it on" guarantees is an article
							 * filed under Uncategorized. The sequence is five
							 * steps on a new site and the screen shows three,
							 * and the checklist cannot carry the fourth
							 * because it has already gone by this state.
							 */
							if ( $proposal ) {
								printf(
									/* translators: 1: topic count, 2: cadence, 3: what happens to the post. */
									esc_html__( 'You have %1$d topics planned and no categories to file them under. Set those up below first, then turn it on: it writes one post %2$s and %3$s.', 'october-mi' ),
									(int) $queued,
									esc_html( $cadence ),
									esc_html( $destination )
								);
							} else {
								printf(
									/* translators: 1: topic count, 2: cadence, 3: what happens to the post. */
									esc_html__( 'You have %1$d topics planned. Turn it on and it writes one post %2$s and %3$s.', 'october-mi' ),
									(int) $queued,
									esc_html( $cadence ),
									esc_html( $destination )
								);
							}
							break;

						case 'blocked':
							echo esc_html( $state['blocker'] ) . ' ';
							if ( $state['written'] > 0 && ! empty( $rows['existing'] ) ) {
								printf(
									/* translators: %s: a date. */
									esc_html__( 'Nothing has been written since %s.', 'october-mi' ),
									esc_html( wp_date( 'j M Y', $rows['existing'][0]['when'] ) )
								);
							}
							echo ' <a href="' . esc_url( $settings ) . '">' . esc_html__( 'Open Settings', 'october-mi' ) . '</a>';
							break;

						case 'unscheduled':
							esc_html_e( 'Save the content brief to schedule the next run. If it keeps happening, another plugin or a cache may be clearing WordPress scheduled tasks.', 'october-mi' );
							break;

						case 'overdue':
							printf(
								/* translators: %s: how overdue, e.g. "3 weeks overdue". */
								esc_html__( 'WordPress runs scheduled tasks when somebody visits the site, so runs slip on a quiet site. This one is %s. Write one now to catch up, or ask your host to set up a real cron job.', 'october-mi' ),
								esc_html( self::when_label( $state['next'] ) )
							);
							break;

						case 'failed':
							if ( $state['failed_at'] ) {
								printf(
									/* translators: 1: a date, 2: the error reported. */
									esc_html__( 'On %1$s it stopped with: %2$s', 'october-mi' ),
									esc_html( wp_date( 'j M', $state['failed_at'] ) ),
									'<em>' . esc_html( $state['error'] ) . '</em>'
								);
							} else {
								echo '<em>' . esc_html( $state['error'] ) . '</em>';
							}
							echo ' ';
							printf(
								/* translators: %s: a projected date. */
								esc_html__( 'It will try again %s, and the topic has gone back into the plan.', 'october-mi' ),
								esc_html( self::projected_label( $state['next'] ) )
							);
							break;

						case 'first_run':
							if ( self::imminent( $state ) ) {
								printf(
									/* translators: 1: cadence, 2: what happens to the post. */
									esc_html__( 'It appears below in a minute or two. From then on it writes one post %1$s from your content plan and %2$s.', 'october-mi' ),
									esc_html( $cadence ),
									esc_html( $destination )
								);
							} else {
								esc_html_e( 'Nothing has been written yet. Write one now if you would rather see what it produces before then.', 'october-mi' );
							}
							/*
							 * The proposal survives being ignored, so somebody
							 * can switch autopilot on with the card still
							 * showing. This is the last moment the warning is
							 * worth anything: the first post is minutes away,
							 * and both buttons above have quietly lost the
							 * accent with nothing saying why.
							 */
							if ( $proposal ) {
								echo ' ';
								esc_html_e( 'Your categories are not set up yet, so it will be filed under Uncategorized.', 'october-mi' );
							}
							break;

						default:
							printf(
								/* translators: 1: cadence, 2: what happens to the post. */
								esc_html__( 'It writes one post %1$s from your content plan and %2$s. It tops the plan up before it runs out.', 'october-mi' ),
								esc_html( $cadence ),
								esc_html( $destination )
							);
							/*
							 * The sentence he asked for, printed only where it
							 * is true, which turns out to be narrower than it
							 * first looked.
							 *
							 * It needs something watching: with the alert off,
							 * the only thing that would notice a stop is
							 * somebody opening this page.
							 *
							 * And it needs auto-publish. In draft mode, which
							 * is the recommended default, the line above this
							 * one says every post waits for a named person to
							 * approve it. Following that with "you do not need
							 * to do anything" made the card contradict itself
							 * on most installs.
							 */
							if ( OctoberMI_Blog_Alerts::enabled() && ! $to_draft ) {
								echo ' <strong>' . esc_html__( 'You do not need to do anything.', 'october-mi' ) . '</strong>';
							} elseif ( OctoberMI_Blog_Alerts::enabled() ) {
								// Not "Drafts wait for Daniel Nelson. Nothing
								// else needs doing." The sentence two clauses
								// earlier already says each post is saved as a
								// draft for that named person, so repeating it
								// put the name in the paragraph twice and said
								// the same fact twice. One closer, the same in
								// both modes.
								echo ' <strong>' . esc_html__( 'Nothing else needs doing.', 'october-mi' ) . '</strong>';
							}
							break;
					}
					?>
				</p>

				<?php
				/*
				 * The card exists to answer "can I stop looking at this", and
				 * the current state alone does not answer it: what happens
				 * when nobody is looking does. watch_line() decides what is
				 * worth saying in each state, including the stopped ones,
				 * where somebody is standing in front of the card wondering
				 * why nobody told them.
				 */
					$watch = OctoberMI_Blog_Alerts::watch_line(
						$state,
						OctoberMI_Blog_Alerts::enabled(),
						OctoberMI_Blog_Alerts::recipient(),
						OctoberMI_Blog_Alerts::state()
					);
					if ( $watch ) :
						?>
						<?php
						/*
						 * A div, not a p, and that is not a style preference.
						 * The form below is block-level, so an HTML parser
						 * closes an enclosing <p> at its start tag: the
						 * warning's background ended above the button and the
						 * two read as unrelated blocks, a problem on one and
						 * its remedy stranded on another. The markup said one
						 * thing and the page did another, which only a render
						 * shows.
						 */
						?>
						<div class="octobermi-autopilot-watch is-<?php echo esc_attr( $watch['tone'] ); ?>">
							<?php echo esc_html( $watch['text'] ); ?>
							<?php if ( ! empty( $watch['offer'] ) ) : ?>
								<?php
								/*
								 * The action, in the warning. Before this, the
								 * only warning on the screen told you to find
								 * a row by its label 1,277px further down,
								 * below the fold, inside a six-field form
								 * whose own help text warns that changing the
								 * cadence moves the next post. Five actions
								 * and a visual search to set one bit.
								 */
								?>
								<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
									<input type="hidden" name="action" value="octobermi_blog_alerts" />
									<?php wp_nonce_field( 'octobermi_blog_alerts' ); ?>
									<button type="submit" class="button button-small">
										<?php
										/*
										 * What the press does, in the words of
										 * the sentence beside it. "Email
										 * daniel@..." is a statement, and in a
										 * button it reads like a mailto: press
										 * it and something gets sent now.
										 */
										esc_html_e( 'Tell me if it stops', 'october-mi' );
										?>
									</button>
								</form>
								<?php
								/*
								 * The button uses the site's admin address.
								 * Without this, wanting a different one means
								 * finding an unlabelled row in a form below
								 * the fold, which is the problem the button
								 * was added to solve.
								 */
								?>
								<a class="octobermi-autopilot-watch-alt" href="#octobermi_alert_email">
									<?php
									printf(
										/* translators: %s: an email address. */
										esc_html__( 'not %s', 'october-mi' ),
										esc_html( OctoberMI_Blog_Alerts::recipient() )
									);
									?>
								</a>
							<?php endif; ?>
						</div>
					<?php endif; ?>
				<?php /* end watch line */ ?>

				<?php if ( 'setup' === $state['code'] ) : ?>
					<?php
					/*
					 * The order is already mandatory in the code: planning is
					 * refused before the site is learned. The screen presented
					 * the three cards as peers with no numbering, so the order
					 * had to be discovered by being told off.
					 */
					$steps = array(
						array( $state['steps']['engine'], __( 'Add a Claude API key', 'october-mi' ), $settings ),
						array( $state['steps']['learned'], __( 'Learn your business', 'october-mi' ), '' ),
						array( $state['steps']['planned'], __( 'Plan your topics', 'october-mi' ), '' ),
					);
					?>
					<ol class="octobermi-setup-steps">
						<?php foreach ( $steps as $step ) : ?>
							<li class="<?php echo $step[0] ? 'done' : ''; ?>">
								<?php if ( $step[0] ) : ?>
									<span class="octobermi-ok">&#10003;</span>
								<?php endif; ?>
								<?php if ( ! $step[0] && $step[2] ) : ?>
									<a href="<?php echo esc_url( $step[2] ); ?>"><?php echo esc_html( $step[1] ); ?></a>
								<?php else : ?>
									<?php echo esc_html( $step[1] ); ?>
								<?php endif; ?>
							</li>
						<?php endforeach; ?>
					</ol>
				<?php else : ?>
					<ul class="octobermi-stats">
						<li>
							<span class="octobermi-stat-label"><?php esc_html_e( 'Next post', 'october-mi' ); ?></span>
							<span class="octobermi-stat-value">
								<?php
								if ( ! self::expects_post( $state['code'] ) ) {
									// No date where none is owed. A cron
									// timestamp survives a cost cap, and
									// printing it is the promise this screen
									// used to make and not keep.
									esc_html_e( 'Not scheduled', 'october-mi' );
								} elseif ( 'overdue' === $state['code'] ) {
									// A real past date, not an estimate.
									echo esc_html( wp_date( 'D j M', $state['next'] ) );
								} elseif ( self::imminent( $state ) ) {
									// Today's date under "Next post" is true
									// and useless. The answer is that it is
									// happening.
									esc_html_e( 'Now', 'october-mi' );
								} else {
									echo esc_html( self::projected_label( $state['next'] ) );
								}
								?>
							</span>
						</li>
						<li>
							<span class="octobermi-stat-label"><?php esc_html_e( 'Posts written', 'october-mi' ); ?></span>
							<span class="octobermi-stat-value"><?php echo esc_html( number_format_i18n( $state['written'] ) ); ?></span>
						</li>
						<li>
							<span class="octobermi-stat-label"><?php esc_html_e( 'Topics left', 'october-mi' ); ?></span>
							<span class="octobermi-stat-value"><?php echo esc_html( number_format_i18n( $queued ) ); ?></span>
						</li>
						<li>
							<span class="octobermi-stat-label"><?php esc_html_e( 'Spent this month', 'october-mi' ); ?></span>
							<span class="octobermi-stat-value">
								<?php
								// The cost cap is set in US dollars (Settings:
								// monthly_cost_cap, or the platform's own on a
								// managed site), so it is reported in US
								// dollars and labelled as such. Converting it
								// here would invent a rate.
								if ( $no_spend ) {
									// A managed site before its first run on a
									// build that reports spend. Nothing has
									// been measured, so nothing is claimed.
									esc_html_e( 'Managed by October', 'october-mi' );
								} elseif ( $cap > 0 ) {
									printf(
										/* translators: 1: spend, 2: the cap. */
										esc_html__( '$%1$s of $%2$s USD', 'october-mi' ),
										esc_html( number_format_i18n( $spent, 2 ) ),
										esc_html( number_format_i18n( $cap, 2 ) )
									);
								} else {
									printf(
										/* translators: %s: spend. */
										esc_html__( '$%s USD', 'october-mi' ),
										esc_html( number_format_i18n( $spent, 2 ) )
									);
								}
								?>
							</span>
						</li>
					</ul>
				<?php endif; ?>

				<?php /* A run in flight, and the reason the last one stopped. */ ?>
				<div id="octobermi-gen-status" class="octobermi-job-poll"
					data-jobtype="<?php echo esc_attr( self::GENERATE_JOB ); ?>"
					data-running="<?php echo $gen_running ? '1' : '0'; ?>">
					<?php if ( $gen_running ) : ?>
						<p><span class="octobermi-spinner"></span>
							<span class="octobermi-learn-note"><?php echo esc_html( $gen_job['note'] ? $gen_job['note'] : __( 'Working…', 'october-mi' ) ); ?></span>
							(<span class="octobermi-learn-pct"><?php echo esc_html( (int) $gen_job['progress'] ); ?></span>%)
						</p>
					<?php endif; ?>
				</div>
			</div>

			<?php
			/*
			 * Categories.
			 *
			 * Two cases, deliberately in two different places, because they
			 * are two different kinds of thing.
			 *
			 * The proposal is a setup step on a site that has produced
			 * nothing, so it gets the full width directly under the Autopilot
			 * card: it is a step in the sequence and it disappears for good
			 * once it is done. The gap is hygiene on a site that has been
			 * running correctly for a month, so it sits in the Content brief
			 * card further down, next to the Category fallback that is the
			 * other answer to it. The band across the top is where somebody
			 * looks to find out whether the blog is being written, and
			 * spending it on taxonomy, every page load, on a working site,
			 * taxes the one question this screen exists to answer.
			 *
			 *
			 * Both are computed at the top of this method, because the
			 * Autopilot card above needs to know about an outstanding
			 * proposal before it decides which button is the action.
			 */
			?>
			<?php if ( $proposal ) : ?>
				<div class="octobermi-card octobermi-categories">
					<h2><?php esc_html_e( 'Set up your categories', 'october-mi' ); ?></h2>
					<p class="description">
						<?php esc_html_e( 'This site has no categories, so every post lands in Uncategorized. These are the pillars in your content plan. They are written as planning labels, so shorten any that would read oddly as an archive heading, and clear a field to leave that one out.', 'october-mi' ); ?>
					</p>
					<?php
					/*
					 * octobermi-form-block because .octobermi-card form is
					 * inline-block by default, which shrink-wraps to its
					 * contents: without it the field grid sizes itself to four
					 * full-width columns and hangs out of the card on a narrow
					 * screen, whatever the grid's own max-width says.
					 */
					?>
					<form class="octobermi-form-block" method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
						<input type="hidden" name="action" value="octobermi_blog_categories" />
						<?php wp_nonce_field( 'octobermi_blog_categories' ); ?>
						<div class="octobermi-category-fields">
							<?php foreach ( $proposal as $i => $name ) : ?>
								<p>
									<label class="screen-reader-text" for="octobermi_cat_<?php echo (int) $i; ?>">
										<?php esc_html_e( 'Category name', 'october-mi' ); ?>
									</label>
									<input type="text" id="octobermi_cat_<?php echo (int) $i; ?>"
										name="category[]" value="<?php echo esc_attr( $name ); ?>"
										maxlength="60" />
								</p>
							<?php endforeach; ?>
						</div>
						<p class="submit octobermi-category-actions">
							<button type="submit" class="button button-primary">
								<?php
								printf(
									/* translators: %d: how many categories will be created. */
									esc_html( _n( 'Create this %d category', 'Create these %d categories', count( $proposal ), 'october-mi' ) ),
									count( $proposal )
								);
								?>
							</button>
							<?php
							/*
							 * The answer "no". Without it this card has no way
							 * out at all, since nothing empties a proposal but
							 * creating a category, and a site that does not use
							 * them would see it above the fold for ever.
							 */
							?>
							<button type="submit" name="decline" value="1" class="button-link octobermi-category-dismiss">
								<?php esc_html_e( 'We do not use categories', 'october-mi' ); ?>
							</button>
						</p>
						<p class="description octobermi-category-note">
							<?php
							printf(
								/* translators: %s: a link to the WordPress categories screen. */
								esc_html__( 'Offered once. After this, categories are yours to manage under %s.', 'october-mi' ),
								'<a href="' . esc_url( admin_url( 'edit-tags.php?taxonomy=category' ) ) . '">' . esc_html__( 'Posts, Categories', 'october-mi' ) . '</a>'
							);
							?>
						</p>
					</form>
				</div>
			<?php endif; ?>

			<div class="octobermi-grid">
			<div class="octobermi-col octobermi-col-main">

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Schedule', 'october-mi' ); ?></h2>
				<p class="description"><?php esc_html_e( 'One timeline: what autopilot will write next, and what it has already produced. Topics are clustered so the blog builds authority on a few subjects instead of scattering one-off posts.', 'october-mi' ); ?></p>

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

				<?php if ( empty( $rows['upcoming'] ) && empty( $rows['existing'] ) ) : ?>
					<?php if ( ! $plan_running ) : ?>
						<p><em><?php esc_html_e( 'Nothing planned yet. Plan your topics below and autopilot works through them one at a time.', 'october-mi' ); ?></em></p>
					<?php endif; ?>
				<?php else : ?>
				<div class="octobermi-plan-scroll">
					<table class="widefat striped octobermi-schedule">
						<thead>
							<tr>
								<th class="octobermi-col-when"><?php esc_html_e( 'When', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Topic', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Cluster', 'october-mi' ); ?></th>
								<th><?php esc_html_e( 'Stage', 'october-mi' ); ?></th>
							</tr>
						</thead>
						<tbody>
							<?php foreach ( $rows['upcoming'] as $row ) : ?>
								<tr>
									<td class="octobermi-col-when">
										<?php if ( 'missing' === $row['stage'] ) : ?>
											<span class="octobermi-fail"><?php esc_html_e( 'Did not run', 'october-mi' ); ?></span>
										<?php elseif ( 'writing' === $row['stage'] ) : ?>
											<?php esc_html_e( 'Now', 'october-mi' ); ?>
										<?php elseif ( $row['when'] ) : ?>
											<?php echo esc_html( self::projected_label( $row['when'] ) ); ?>
										<?php else : ?>
											<span class="description"><?php esc_html_e( 'Not scheduled', 'october-mi' ); ?></span>
										<?php endif; ?>
									</td>
									<td>
										<strong><?php echo esc_html( $row['title'] ); ?></strong>
										<?php if ( '' !== $row['angle'] ) : ?>
											<br /><span class="description"><?php echo esc_html( $row['angle'] ); ?></span>
										<?php endif; ?>
									</td>
									<td><?php echo esc_html( $row['cluster'] ); ?></td>
									<td>
										<?php echo esc_html( self::stage_label( $row['stage'] ) ); ?>
										<?php if ( 'missing' === $row['stage'] && null !== $row['index'] ) : ?>
											<?php
											/*
											 * The one row on this screen that
											 * needs a human. A topic is claimed
											 * before the article exists, so a run
											 * that died took the topic with it and
											 * the only cure used to be clearing
											 * the whole plan.
											 */
											?>
											<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
												<input type="hidden" name="action" value="octobermi_blog_plan_requeue" />
												<input type="hidden" name="index" value="<?php echo esc_attr( (int) $row['index'] ); ?>" />
												<?php wp_nonce_field( 'octobermi_blog_plan_requeue' ); ?>
												<button type="submit" class="button-link"><?php esc_html_e( 'Put back in the queue', 'october-mi' ); ?></button>
											</form>
										<?php endif; ?>
									</td>
								</tr>
							<?php endforeach; ?>

							<?php if ( ! empty( $rows['existing'] ) ) : ?>
								<tr class="octobermi-today">
									<td colspan="4">
										<?php
										printf(
											/* translators: %s: today's date. */
											esc_html__( 'Today, %s', 'october-mi' ),
											esc_html( wp_date( 'j F' ) )
										);
										?>
									</td>
								</tr>
							<?php endif; ?>

							<?php foreach ( $rows['existing'] as $row ) : ?>
								<?php $edit = get_edit_post_link( $row['post_id'] ); ?>
								<tr>
									<td class="octobermi-col-when"><?php echo esc_html( wp_date( 'j M', $row['when'] ) ); ?></td>
									<td>
										<?php if ( $edit ) : ?>
											<a href="<?php echo esc_url( $edit ); ?>"><strong><?php echo esc_html( $row['title'] ); ?></strong></a>
										<?php else : ?>
											<strong><?php echo esc_html( $row['title'] ); ?></strong>
										<?php endif; ?>
										<?php if ( ! empty( $row['author'] ) ) : ?>
											<br /><span class="description"><?php echo esc_html( $row['author'] ); ?></span>
										<?php endif; ?>
									</td>
									<td>
										<?php if ( '' !== $row['cluster'] ) : ?>
											<?php echo esc_html( $row['cluster'] ); ?>
										<?php else : ?>
											<span class="description"><?php esc_html_e( 'Off plan', 'october-mi' ); ?></span>
										<?php endif; ?>
									</td>
									<td>
										<?php echo esc_html( self::stage_label( $row['stage'] ) ); ?>
										<?php if ( $edit ) : ?>
											&middot; <a href="<?php echo esc_url( $edit ); ?>"><?php esc_html_e( 'Edit', 'october-mi' ); ?></a>
										<?php endif; ?>
										<?php if ( 'published' === $row['stage'] ) : ?>
											&middot; <a href="<?php echo esc_url( get_permalink( $row['post_id'] ) ); ?>" target="_blank" rel="noopener"><?php esc_html_e( 'View', 'october-mi' ); ?></a>
										<?php endif; ?>
									</td>
								</tr>
							<?php endforeach; ?>
						</tbody>
					</table>
				</div>

				<?php /* Said once, in the open, rather than hidden in a tooltip. */ ?>
				<p class="description octobermi-date-legend">
					<?php esc_html_e( 'Dates marked ~ are estimates. WordPress runs scheduled tasks when somebody visits the site, so a post can arrive a few hours late.', 'october-mi' ); ?>
				</p>
				<?php endif; ?>

				<p class="octobermi-plan-actions">
					<?php if ( $plan ) : ?>
						<span class="description">
							<?php
							printf(
								/* translators: %d: how many topics remain. */
								esc_html( _n( '%d topic left to write. It tops the plan up automatically before it runs out.', '%d topics left to write. It tops the plan up automatically before it runs out.', $queued, 'october-mi' ) ),
								(int) $queued
							);
							?>
						</span>
					<?php endif; ?>
				</p>

				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="octobermi_blog_plan" />
					<?php wp_nonce_field( 'octobermi_blog_plan' ); ?>
					<button type="submit" class="button" <?php disabled( ! $engine_ready || $plan_running ); ?>>
						<?php echo ! empty( $plan ) ? esc_html__( 'Add more topics', 'october-mi' ) : esc_html__( 'Plan topics', 'october-mi' ); ?>
					</button>
					<?php if ( ! $pack ) : ?>
						<span class="description"><?php esc_html_e( 'Learn your business first, so the topics match what you actually do.', 'october-mi' ); ?></span>
					<?php endif; ?>
				</form>
			</div>
			</div><!-- /col-main -->

			<div class="octobermi-col octobermi-col-side">

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Company knowledge', 'october-mi' ); ?></h2>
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
					<?php
					$counts = isset( $pack['source_counts'] ) ? $pack['source_counts'] : array();
					$links  = isset( $pack['internal_links'] ) ? count( (array) $pack['internal_links'] ) : 0;
					?>
					<p>
						<?php
						printf(
							/* translators: 1: page count, 2: post count, 3: internal links. */
							esc_html__( 'Learned from %1$d pages and %2$d posts, with %3$d internal links mapped', 'october-mi' ),
							(int) ( isset( $counts['pages'] ) ? $counts['pages'] : 0 ),
							(int) ( isset( $counts['posts'] ) ? $counts['posts'] : 0 ),
							(int) $links
						);
						if ( ! empty( $pack['learned_at'] ) ) {
							/* translators: %s: how long ago, e.g. "3 weeks". */
							echo ', ' . esc_html( sprintf( __( '%s ago', 'october-mi' ), human_time_diff( (int) $pack['learned_at'], time() ) ) );
						}
						echo '.';
						?>
					</p>
					<?php
					/*
					 * Read once, at setup, and never again, so it was 382px of
					 * the screen's best real estate describing what the engine
					 * already knows. A disclosure keeps it reachable.
					 */
					?>
					<details class="octobermi-knowledge">
						<summary><?php esc_html_e( 'What it learned', 'october-mi' ); ?></summary>
						<table class="widefat striped">
							<tbody>
								<?php
								$fields = array(
									'one_line'        => __( 'In one line', 'october-mi' ),
									'positioning'     => __( 'Positioning', 'october-mi' ),
									'products'        => __( 'Products', 'october-mi' ),
									'icp'             => __( 'Who it is for', 'october-mi' ),
									'themes'          => __( 'Themes', 'october-mi' ),
									'differentiators' => __( 'Differentiators', 'october-mi' ),
								);
								foreach ( $fields as $key => $label ) :
									if ( empty( $pack[ $key ] ) ) {
										continue;
									}
									$value = is_array( $pack[ $key ] ) ? implode( ', ', array_map( 'strval', $pack[ $key ] ) ) : (string) $pack[ $key ];
									?>
									<tr>
										<th scope="row"><?php echo esc_html( $label ); ?></th>
										<td><?php echo esc_html( $value ); ?></td>
									</tr>
								<?php endforeach; ?>
							</tbody>
						</table>
					</details>
				<?php elseif ( ! $learn_running ) : ?>
					<p><em><?php esc_html_e( 'Not learned yet. Autopilot skips every run until it is, so this is the first step.', 'october-mi' ); ?></em></p>
				<?php endif; ?>

				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="octobermi_blog_learn" />
					<?php wp_nonce_field( 'octobermi_blog_learn' ); ?>
					<button type="submit" class="button <?php echo $pack ? '' : 'button-primary'; ?>" <?php disabled( ! $engine_ready || $learn_running ); ?>>
						<?php echo $pack ? esc_html__( 'Re-learn my site', 'october-mi' ) : esc_html__( 'Learn my business', 'october-mi' ); ?>
					</button>
					<?php if ( ! $engine_ready ) : ?>
						<span class="description">
							<?php
							printf(
								/* translators: %s: link to Settings. */
								esc_html__( 'Add a Claude API key on the %s page first.', 'october-mi' ),
								'<a href="' . esc_url( $settings ) . '">' . esc_html__( 'Settings', 'october-mi' ) . '</a>'
							);
							?>
						</span>
					<?php endif; ?>
				</form>
			</div>

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Write a specific post', 'october-mi' ); ?></h2>
				<p class="description"><?php esc_html_e( 'Autopilot takes the next topic from the plan. Use this when you want one particular article now instead.', 'october-mi' ); ?></p>
				<form class="octobermi-form-block" method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="octobermi_blog_generate" />
					<?php wp_nonce_field( 'octobermi_blog_generate' ); ?>
					<p>
						<label for="octobermi_gen_topic"><strong><?php esc_html_e( 'Topic', 'october-mi' ); ?></strong></label><br />
						<input type="text" id="octobermi_gen_topic" name="topic" class="large-text" placeholder="<?php esc_attr_e( 'Leave blank to take the next one from the plan', 'october-mi' ); ?>" />
					</p>
					<button type="submit" class="button" <?php disabled( ! $engine_ready || $gen_running ); ?>>
						<?php esc_html_e( 'Write it now', 'october-mi' ); ?>
					</button>
				</form>
			</div>

			<div class="octobermi-card">
				<h2><?php esc_html_e( 'Content brief', 'october-mi' ); ?></h2>
				<p class="description"><?php esc_html_e( 'What autopilot writes, who it is for, and how it sounds. Saving this does not move the next post.', 'october-mi' ); ?></p>

				<?php
				/*
				 * The gap the content has proved. Above the brief's own form
				 * rather than beside the Category row inside it, because that
				 * form is one block posting to one action: a nested form is
				 * invalid HTML, and placing this after the form puts it below
				 * the Save button, where it reads as something the save did.
				 *
				 * Quiet on purpose. Nothing is broken, posts are being filed,
				 * and this is a suggestion drawn from four articles. No accent
				 * and no primary button: the stylesheet reserves both for the
				 * action on the page, and on a running site that is not this.
				 */
				if ( $gap ) :
					$shown = array_slice( $gap['titles'], -4 );
					// Where unmatched posts are going, if anywhere. Since the
					// miss is now recorded before the fallback is applied, a
					// site with one set has every one of these posts filed and
					// visible: saying they "found no home" would be checkable
					// and wrong, and would read as something being broken.
					$parked = ! empty( $brief['default_category'] )
						? get_term( (int) $brief['default_category'], 'category' )
						: false;
					$parked = ( $parked && ! is_wp_error( $parked ) ) ? $parked->name : '';
					?>
					<div class="octobermi-cat-gap">
						<p class="octobermi-cat-gap-lead">
							<strong>
								<?php
								printf(
									/* translators: %d: how many posts matched no category. */
									esc_html( _n( '%d post fitted none of your categories.', '%d posts fitted none of your categories.', (int) $gap['count'], 'october-mi' ) ),
									(int) $gap['count']
								);
								?>
							</strong>
							<?php
							if ( $gap['dismissed'] ) {
								echo ' ';
								printf(
									/* translators: %s: a month and year, e.g. "September 2026". */
									esc_html__( 'All of them since you dismissed this in %s.', 'october-mi' ),
									esc_html( wp_date( 'F Y', (int) $gap['dismissed'] ) )
								);
							}
							if ( $parked ) {
								echo ' ';
								printf(
									/* translators: %s: a category name. */
									esc_html__( 'They went to %s, which is where unmatched posts go.', 'october-mi' ),
									esc_html( $parked )
								);
							}
							?>
						</p>
						<ul class="octobermi-category-misses">
							<?php foreach ( array_reverse( $shown ) as $title ) : ?>
								<li><?php echo esc_html( $title ); ?></li>
							<?php endforeach; ?>
							<?php if ( count( $gap['titles'] ) > count( $shown ) ) : ?>
								<li class="octobermi-cat-gap-more">
									<?php
									printf(
										/* translators: %d: how many further posts are not listed. */
										esc_html( _n( 'and %d more', 'and %d more', count( $gap['titles'] ) - count( $shown ), 'october-mi' ) ),
										count( $gap['titles'] ) - count( $shown )
									);
									?>
								</li>
							<?php endif; ?>
						</ul>
						<form class="octobermi-form-block" method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
							<input type="hidden" name="action" value="octobermi_blog_categories" />
							<?php wp_nonce_field( 'octobermi_blog_categories' ); ?>
							<p class="octobermi-cat-gap-say">
								<?php
								if ( $gap['suggested'] ) {
									printf(
										/* translators: %s: a category name taken from the content plan. */
										esc_html__( 'Most were planned under %s. Create it, or change the name first.', 'october-mi' ),
										'<em>' . esc_html( $gap['suggested'] ) . '</em>'
									);
								} else {
									esc_html_e( 'Your plan does not record a pillar for these, so the name is yours to write.', 'october-mi' );
								}
								?>
							</p>
							<p>
								<label class="screen-reader-text" for="octobermi_cat_gap"><?php esc_html_e( 'Category name', 'october-mi' ); ?></label>
								<input type="text" id="octobermi_cat_gap" name="category[]"
									value="<?php echo esc_attr( $gap['suggested'] ); ?>"
									maxlength="60"
									placeholder="<?php esc_attr_e( 'A name for these posts', 'october-mi' ); ?>" />
							</p>
							<p class="octobermi-cat-gap-actions">
								<button type="submit" class="button"><?php esc_html_e( 'Create this category', 'october-mi' ); ?></button>
								<button type="submit" name="dismiss" value="1" class="button-link octobermi-category-dismiss">
									<?php esc_html_e( 'Do not add one', 'october-mi' ); ?>
								</button>
							</p>
							<p class="description">
								<?php
								// The fallback advice is printed only to a site
								// that has not set one. Telling somebody to do
								// the thing they have already done reads as the
								// screen not having looked.
								echo $parked
									? esc_html__( 'Saying no holds the question for three months.', 'october-mi' )
									: esc_html__( 'Saying no holds the question for three months. To send unmatched posts somewhere instead of leaving them unfiled, set the Category below.', 'october-mi' );
								?>
							</p>
						</form>
					</div>
				<?php endif; ?>

				<form class="octobermi-form-block" method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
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
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_author"><?php esc_html_e( 'Attributed author', 'october-mi' ); ?></label></th>
							<td>
								<?php
								wp_dropdown_users( array(
									'name'              => 'author_id',
									'id'                => 'octobermi_author',
									'selected'          => (int) $brief['author_id'],
									'show_option_none'  => __( '— Select an author —', 'october-mi' ),
									'option_none_value' => 0,
									'capability'        => array( 'edit_posts' ),
								) );
								?>
								<p class="description"><?php esc_html_e( 'Every post is bylined to a real person. Pick who is accountable for this content.', 'october-mi' ); ?></p>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_cadence"><?php esc_html_e( 'How often', 'october-mi' ); ?></label></th>
							<td>
								<select id="octobermi_cadence" name="cadence">
									<option value="weekly" <?php selected( $brief['cadence'], 'weekly' ); ?>><?php esc_html_e( 'Weekly', 'october-mi' ); ?></option>
									<option value="biweekly" <?php selected( $brief['cadence'], 'biweekly' ); ?>><?php esc_html_e( 'Every two weeks', 'october-mi' ); ?></option>
									<option value="monthly" <?php selected( $brief['cadence'], 'monthly' ); ?>><?php esc_html_e( 'Monthly', 'october-mi' ); ?></option>
								</select>
								<p class="description"><?php esc_html_e( 'Changing this reschedules the next post. Saving anything else does not.', 'october-mi' ); ?></p>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_default_category"><?php esc_html_e( 'Category', 'october-mi' ); ?></label></th>
							<td>
								<?php
								wp_dropdown_categories( array(
									'name'             => 'default_category',
									'id'               => 'octobermi_default_category',
									'selected'         => (int) $brief['default_category'],
									'show_option_none' => __( '— Leave it to WordPress —', 'october-mi' ),
									'option_none_value' => 0,
									'hide_empty'       => false,
									'hierarchical'     => true,
								) );
								?>
								<p class="description"><?php esc_html_e( 'Each post is filed under whichever of your existing categories fits it best. This is where one goes when none of them do. Autopilot never creates a category on its own.', 'october-mi' ); ?></p>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_words"><?php esc_html_e( 'Target length', 'october-mi' ); ?></label></th>
							<td>
								<input type="number" id="octobermi_words" name="word_target" min="300" max="5000" step="100" value="<?php echo esc_attr( (int) $brief['word_target'] ); ?>" />
								<span class="description"><?php esc_html_e( 'words', 'october-mi' ); ?></span>
							</td>
						</tr>
						<tr>
							<th scope="row"><?php esc_html_e( 'When a post is written', 'october-mi' ); ?></th>
							<td>
								<fieldset>
									<label>
										<input type="radio" name="publish_mode" value="draft" <?php checked( $brief['publish_mode'], 'draft' ); ?> />
										<?php
										if ( $author ) {
											printf(
												/* translators: %s: the author's name. */
												esc_html__( 'Wait as a draft for %s to approve', 'october-mi' ),
												esc_html( $author )
											);
										} else {
											esc_html_e( 'Wait as a draft for review', 'october-mi' );
										}
										?>
										<span class="description"><?php esc_html_e( '(recommended)', 'october-mi' ); ?></span>
									</label><br />
									<label>
										<input type="radio" name="publish_mode" value="auto" <?php checked( $brief['publish_mode'], 'auto' ); ?> />
										<?php esc_html_e( 'Go live immediately', 'october-mi' ); ?>
									</label>
								</fieldset>
								<p class="description"><?php esc_html_e( 'A named author approving each post is itself a trust signal worth keeping.', 'october-mi' ); ?></p>
							</td>
						</tr>
						<tr>
							<th scope="row"><label for="octobermi_alert_email"><?php esc_html_e( 'If it stops', 'october-mi' ); ?></label></th>
							<td>
								<?php
								/*
								 * "Email me" was wrong on any site with more
								 * than one user, because the field beside it
								 * may hold somebody else's address. "Email"
								 * plus the field reads correctly for everyone.
								 */
								?>
								<label>
									<input type="checkbox" name="alerts" value="1" id="octobermi_alerts"
										<?php checked( ! empty( $brief['alerts'] ) ); ?> />
									<?php esc_html_e( 'Email', 'october-mi' ); ?>
								</label>
								<input type="email" class="regular-text" id="octobermi_alert_email" name="alert_email"
									value="<?php echo esc_attr( isset( $brief['alert_email'] ) ? $brief['alert_email'] : '' ); ?>"
									placeholder="<?php echo esc_attr( (string) get_option( 'admin_email' ) ); ?>" />
								<p class="description">
									<?php esc_html_e( 'One email when autopilot stops writing, and one line when it starts again. Nothing while it is running, and nothing when you switch it off yourself. Left blank it goes to the site admin address.', 'october-mi' ); ?>
								</p>
							</td>
						</tr>
					</table>

					<p><button type="submit" class="button button-primary"><?php esc_html_e( 'Save brief', 'october-mi' ); ?></button></p>
				</form>

				<?php if ( ! empty( $plan ) ) : ?>
					<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" onsubmit="return confirm('<?php echo esc_js( __( 'Remove the topics that have not been written? Posts already written are untouched.', 'october-mi' ) ); ?>');">
						<input type="hidden" name="action" value="octobermi_blog_plan_clear" />
						<?php wp_nonce_field( 'octobermi_blog_plan_clear' ); ?>
						<button type="submit" class="button-link octobermi-danger-link"><?php esc_html_e( 'Clear unwritten topics', 'october-mi' ); ?></button>
					</form>
				<?php endif; ?>
			</div>

			</div><!-- /col-side -->
			</div><!-- /octobermi-grid -->
		</div>
		<?php
	}
}
