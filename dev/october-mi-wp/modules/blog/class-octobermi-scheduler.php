<?php
/**
 * Scheduler — the "autopilot".
 *
 * When automatic generation is enabled in the brief, a recurring WP-Cron event
 * fires on the chosen cadence (weekly / every two weeks / monthly) and queues a
 * generate job. Each post still lands as a draft for review unless the brief opts
 * into trusted auto-publish, so "autopilot" means hands-off up to the draft.
 *
 * Scheduling is opt-in (a checkbox in the brief) so no site ever starts spending
 * on the API by surprise.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Blog_Scheduler {

	const HOOK = 'octobermi_blog_scheduled_run';

	public static function init() {
		add_filter( 'cron_schedules', array( __CLASS__, 'add_schedules' ) ); // phpcs:ignore WordPress.WP.CronInterval
		add_action( self::HOOK, array( __CLASS__, 'run' ) );
	}

	/** Custom intervals WordPress doesn't ship. */
	public static function add_schedules( $schedules ) {
		$schedules['octobermi_weekly']   = array( 'interval' => WEEK_IN_SECONDS,      'display' => __( 'Once weekly (October)', 'october-mi' ) );
		$schedules['octobermi_biweekly'] = array( 'interval' => 2 * WEEK_IN_SECONDS,  'display' => __( 'Every two weeks (October)', 'october-mi' ) );
		$schedules['octobermi_monthly']  = array( 'interval' => 30 * DAY_IN_SECONDS,  'display' => __( 'Monthly (October)', 'october-mi' ) );
		return $schedules;
	}

	private static function schedule_key( $cadence ) {
		switch ( $cadence ) {
			case 'monthly':
				return 'octobermi_monthly';
			case 'biweekly':
				return 'octobermi_biweekly';
			case 'weekly':
			default:
				return 'octobermi_weekly';
		}
	}

	/**
	 * Seconds between runs on a given cadence.
	 *
	 * Public because the content plan projects a date for each queued topic
	 * from it, and those dates have to move when the cadence does. Reading the
	 * same table the schedule itself is built from is what keeps the two from
	 * drifting apart.
	 *
	 * @param string $cadence weekly | biweekly | monthly.
	 * @return int Seconds.
	 */
	public static function interval( $cadence ) {
		$key = self::schedule_key( $cadence );
		return (int) self::add_schedules( array() )[ $key ]['interval'];
	}

	/** Timestamp of the next scheduled run, or 0 if none. */
	public static function next_run() {
		return (int) wp_next_scheduled( self::HOOK );
	}

	/**
	 * How soon the first post is written on a site that has never had one.
	 *
	 * Switching autopilot on used to schedule the first run a full cadence
	 * away, so a weekly site produced nothing for seven days. The thinking was
	 * that no site should start spending on the API by surprise, which is
	 * right about the money and wrong about everything else: you switch
	 * autopilot on to find out whether it works, and a week of silence is
	 * indistinguishable from broken. It is also the worst week to be unsure,
	 * because the stop alert needs two cadence periods before it says
	 * anything, so a first activation that genuinely failed stayed quiet for a
	 * fortnight.
	 *
	 * Two minutes rather than zero. WP-Cron fires on a page request, so a
	 * timestamp in the present means the save request itself can start the run
	 * — before the screen has told anybody what it is doing, and using a brief
	 * they may be about to correct. Two minutes still lands on practically the
	 * next page view.
	 */
	const FIRST_RUN_DELAY = 2 * MINUTE_IN_SECONDS;

	/**
	 * Has this site ever had a post out of the blog module?
	 *
	 * The same count the screen's `first_run` state reads, deliberately: one
	 * signal for "nothing has been produced yet" rather than a second flag
	 * that could disagree with it. It also self-clears, so the prompt first
	 * run cannot fire twice, and a post written by hand with "Write one now"
	 * counts — somebody who has already seen what it produces does not need
	 * the demonstration.
	 */
	private static function nothing_written_yet() {
		return OctoberMI_Blog_Module::generated_count() <= 0;
	}

	/**
	 * Bring the cron schedule into line with the brief.
	 *
	 * Called after the brief is saved and when the module is toggled.
	 *
	 * The pending run is PRESERVED when the cadence has not changed. The
	 * earlier version cleared and re-scheduled unconditionally, so every brief
	 * save set the next run to a full cadence from that moment. Correcting a
	 * typo in the tone of voice silently moved the next post a week away, and
	 * anyone who edited their brief weekly never got a post at all. The brief
	 * is the thing you are most likely to go back and fiddle with, which is
	 * what made it the worst possible trigger for that reset.
	 *
	 * An overdue timestamp is kept too. WP-Cron fires a late event on the next
	 * request, so keeping it is what lets a stalled site catch up; replacing it
	 * would push the overdue post another cadence into the future.
	 */
	public static function reschedule() {
		$brief = OctoberMI_Blog_Module::brief();
		if ( empty( $brief['autopilot'] ) || ! OctoberMI_Settings::is_module_enabled( 'blog' ) ) {
			self::clear();
			return;
		}

		// Ensure our custom recurrences exist in THIS request — reschedule() can
		// run from the module-enable request, before boot()'s filter is added,
		// and wp_schedule_event() rejects an unknown recurrence.
		add_filter( 'cron_schedules', array( __CLASS__, 'add_schedules' ) ); // phpcs:ignore WordPress.WP.CronInterval

		$key      = self::schedule_key( $brief['cadence'] );
		$existing = wp_get_scheduled_event( self::HOOK );
		if ( $existing && isset( $existing->schedule ) && $existing->schedule === $key ) {
			return; // Same cadence: whatever is pending stays pending.
		}

		self::clear();

		// A cadence out, except on a site that has never produced a post:
		// then the first one is written now and the cadence runs from there.
		// Reached only when there is no pending event, or the cadence itself
		// changed, so an ordinary brief save cannot trigger it.
		$delay = self::nothing_written_yet()
			? self::FIRST_RUN_DELAY
			: self::interval( $brief['cadence'] );

		wp_schedule_event( time() + $delay, $key, self::HOOK );
	}

	public static function clear() {
		$ts = wp_next_scheduled( self::HOOK );
		while ( $ts ) {
			wp_unschedule_event( $ts, self::HOOK );
			$ts = wp_next_scheduled( self::HOOK );
		}
	}

	/** Cron entry point: queue one generation run. */
	public static function run() {
		if ( ! OctoberMI_Settings::is_module_enabled( 'blog' ) ) {
			return;
		}
		// Respect the engine state and the monthly cost cap — autopilot must
		// never overspend.
		if ( '' !== OctoberMI_Blog_Module::generation_blocked() ) {
			OctoberMI_Log::error( 'blog.schedule', 'Skipped scheduled run', array( 'reason' => OctoberMI_Blog_Module::generation_blocked() ) );
			return;
		}
		// Don't run ungrounded: autopilot needs a learned Context Pack so posts
		// are specific to the business, not generic.
		if ( ! OctoberMI_Blog_Context_Pack::get() ) {
			OctoberMI_Log::error( 'blog.schedule', 'Skipped scheduled run', array( 'reason' => 'site not learned yet' ) );
			return;
		}
		OctoberMI_Jobs::enqueue( OctoberMI_Blog_Module::GENERATE_JOB, array( 'topic' => '', 'source' => 'schedule' ) );
	}
}
