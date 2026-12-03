<?php
/**
 * The stop alert.
 *
 * The Autopilot card answers "is this running" for somebody who is looking at
 * it. This answers it for somebody who is not. The point of autopilot is that
 * you stop checking, and a system you have stopped checking is one that can
 * fail silently for a year: the cost cap fills up, a cache plugin wipes the
 * cron table, an API key is rotated, and the screen says so perfectly to
 * nobody. One email when it stops is what makes "leave it and it keeps going"
 * a claim worth believing.
 *
 * Three rules shape the whole file.
 *
 * ONE: the watchdog cannot share a heartbeat with the thing it watches. A check
 * inside octobermi_blog_scheduled_run can never report that
 * octobermi_blog_scheduled_run has stopped firing, which is the most common way
 * this breaks. So this owns its own cron event, and an hourly admin-side
 * fallback, and each re-asserts its own schedule when it runs.
 *
 * TWO: silence is the default. Autopilot switched off is a decision, not a
 * fault. Autopilot never set up is not a fault either. A run that slips by a
 * day on a quiet site is how WP-Cron works. Each of those would train somebody
 * to ignore the alert, and an ignored alert is worse than none: it is the same
 * blindness with a false sense of cover.
 *
 * THREE: one email per episode, after the cause has been seen twice. A stop is
 * confirmed before it is reported, and then reported once, however long it
 * lasts. An all-clear follows only if an alert went out, so an alarm always has
 * a close.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Blog_Alerts {

	/** Our own cron event, deliberately not the autopilot's. */
	const HOOK = 'octobermi_blog_watchdog';

	/** Where the last observation and the last email sent are kept. */
	const STATE_OPTION = 'octobermi_blog_alert_state';

	/**
	 * How long a cause must persist before it is worth an email.
	 *
	 * The watchdog runs twice a day, so the second sighting of the same cause
	 * is at least this far from the first and the alert lands within about a
	 * day of the stop. That delay buys the thing that matters: a blip during a
	 * deploy, a key swapped and swapped back, a cron table rebuilt a minute
	 * later, all pass without an email.
	 */
	const CONFIRM_AFTER = 6 * HOUR_IN_SECONDS;

	/**
	 * How overdue a run has to be before lateness counts as a stop.
	 *
	 * The screen calls a run overdue after 12 hours, which is right for
	 * somebody reading it and far too eager for an email: WP-Cron fires on
	 * traffic, so a quiet Sunday is enough to trip it. Three days of nothing
	 * is a site that is not going to catch up on its own.
	 */
	const STALLED_AFTER = 3 * DAY_IN_SECONDS;

	/** How often the admin-side fallback may run the same check. */
	const FALLBACK_EVERY = HOUR_IN_SECONDS;

	public static function init() {
		add_action( self::HOOK, array( __CLASS__, 'check' ) );

		// Re-assert our own schedule from any request, front end included.
		// wp_next_scheduled() reads the already-loaded cron option, so this
		// costs a lookup, and it means the watchdog comes back by itself after
		// whatever cleared it. A watchdog that can be removed and stay removed
		// is not a watchdog.
		add_action( 'init', array( __CLASS__, 'ensure_scheduled' ) );

		// The fallback. Cron is request-driven, so a site with no traffic at
		// all has no heartbeat of any kind; somebody opening wp-admin is the
		// one visit it can rely on.
		add_action( 'admin_init', array( __CLASS__, 'maybe_check' ) );
	}

	public static function ensure_scheduled() {
		if ( ! wp_next_scheduled( self::HOOK ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'twicedaily', self::HOOK );
		}
	}

	public static function clear() {
		$ts = wp_next_scheduled( self::HOOK );
		while ( $ts ) {
			wp_unschedule_event( $ts, self::HOOK );
			$ts = wp_next_scheduled( self::HOOK );
		}
	}

	/** The fallback path: the same check, at most once an hour. */
	public static function maybe_check() {
		$last = self::state();
		if ( time() - (int) $last['checked_at'] < self::FALLBACK_EVERY ) {
			return;
		}
		self::check();
	}

	// ── the decision, kept pure ────────────────────────────────────────────

	/**
	 * Is this a state where no post is coming, and why.
	 *
	 * Reads the state the Autopilot card reads, so the email and the screen
	 * cannot disagree about whether the blog is being written.
	 *
	 * @param array $state From OctoberMI_Blog_Module::decide_state().
	 * @param int   $now   Unix time; 0 means read the clock.
	 * @return string '' when nothing needs saying, else a cause slug.
	 */
	public static function stop_cause( array $state, $now = 0 ) {
		$now  = $now > 0 ? (int) $now : time();
		$code = isset( $state['code'] ) ? (string) $state['code'] : '';

		switch ( $code ) {
			// Both of these are somebody's choice, not a fault. Emailing about
			// the switch you just turned off is how an alert gets filtered.
			case 'off':
			case 'setup':
				return '';

			case 'blocked':
				$why = isset( $state['blocker_code'] ) ? (string) $state['blocker_code'] : '';
				// 'rate' clears itself within the hour, so it is not a stop.
				// 'module' is not here either, and not by oversight: turning
				// the capability off in Settings runs the module's teardown,
				// which clears this watchdog along with the autopilot. There
				// is no email to send because there is nothing left running to
				// send it, and that is the right outcome for a switch somebody
				// has just thrown on purpose.
				return in_array( $why, array( 'engine', 'cap' ), true ) ? $why : '';

			case 'unscheduled':
				return 'unscheduled';

			case 'overdue':
				$late = isset( $state['late'] ) ? (int) $state['late'] : 0;
				if ( $late <= 0 && ! empty( $state['next'] ) ) {
					$late = $now - (int) $state['next'];
				}
				return $late >= self::STALLED_AFTER ? 'stalled' : '';

			case 'failed':
				// Only a scheduled run. A "Write one now" that failed already
				// put its error on the screen of the person who pressed it;
				// emailing them about it six hours later is noise, and it is
				// not autopilot that stopped. The next scheduled run will
				// report itself if the fault is real.
				return 'schedule' === ( isset( $state['source'] ) ? (string) $state['source'] : '' )
					? 'failed'
					: '';
		}

		return '';
	}

	/** The shape of a never-checked site, and the shape every caller gets. */
	public static function blank_state() {
		return array(
			'cause'      => '', // what the last check saw
			'seen_at'    => 0,  // when that cause was first seen
			'sent'       => '', // the cause an email has gone out for
			'sent_at'    => 0,
			'checked_at' => 0,
		);
	}

	/**
	 * What to do about a cause, given what the last check saw.
	 *
	 * Pure, so the confirmation window and the de-duplication can be tested
	 * across a sequence of observations without a WordPress install, a mail
	 * server or a clock. The ordering here is the whole feature: get it wrong
	 * in the direction of sending and the alert becomes noise, wrong in the
	 * other direction and it never arrives.
	 *
	 * @param string $cause From stop_cause().
	 * @param array  $last  The stored state.
	 * @param int    $now   Unix time.
	 * @return array kind: '' | 'stopped' | 'recovered'. state: what to store.
	 */
	public static function decide( $cause, array $last, $now ) {
		$last  = array_merge( self::blank_state(), $last );
		$now   = (int) $now;
		$state = $last;
		$state['checked_at'] = $now;

		if ( '' === $cause ) {
			// Working. An all-clear only where an alarm was raised, so the
			// email volume of a healthy site is zero rather than one a year.
			$kind = '' !== $last['sent'] ? 'recovered' : '';
			$state['cause']   = '';
			$state['seen_at'] = 0;
			$state['sent']    = '';
			$state['sent_at'] = 0;
			return array( 'kind' => $kind, 'state' => $state );
		}

		if ( $cause !== $last['cause'] ) {
			// First sighting, or the cause changed under us: start the clock
			// and say nothing. A cap that fills while the key is being rotated
			// should report what it settles on, not both in turn.
			$state['cause']   = $cause;
			$state['seen_at'] = $now;
			$state['sent']    = '';
			$state['sent_at'] = 0;
			return array( 'kind' => '', 'state' => $state );
		}

		if ( '' !== $last['sent'] ) {
			return array( 'kind' => '', 'state' => $state ); // Already said so.
		}

		if ( $now - (int) $last['seen_at'] < self::CONFIRM_AFTER ) {
			return array( 'kind' => '', 'state' => $state ); // Not yet confirmed.
		}

		$state['sent']    = $cause;
		$state['sent_at'] = $now;
		return array( 'kind' => 'stopped', 'state' => $state );
	}

	// ── the words ──────────────────────────────────────────────────────────

	/** One line naming what stopped, for the subject. */
	public static function cause_summary( $cause ) {
		switch ( $cause ) {
			case 'engine':
				return __( 'the content engine is not configured', 'october-mi' );
			case 'cap':
				return __( 'the monthly cost cap is full', 'october-mi' );
			case 'unscheduled':
				return __( 'no run is scheduled', 'october-mi' );
			case 'stalled':
				return __( 'scheduled runs have stopped firing', 'october-mi' );
			case 'failed':
				return __( 'the last run failed', 'october-mi' );
		}
		return __( 'it has stopped', 'october-mi' );
	}

	/**
	 * The same thing in the past tense, for the all-clear.
	 *
	 * "What had stopped it: the cost cap is full" reads as though it still is.
	 * Two forms of six short phrases is the cheapest way to keep an email from
	 * contradicting itself in its second line.
	 */
	public static function cause_past( $cause ) {
		switch ( $cause ) {
			case 'engine':
				return __( 'the content engine was not configured', 'october-mi' );
			case 'cap':
				return __( 'the monthly cost cap was full', 'october-mi' );
			case 'unscheduled':
				return __( 'no run was scheduled', 'october-mi' );
			case 'stalled':
				return __( 'scheduled runs had stopped firing', 'october-mi' );
			case 'failed':
				return __( 'a run had failed', 'october-mi' );
		}
		return __( 'it had stopped', 'october-mi' );
	}

	/** What to do about it. One cause, one instruction. */
	public static function cause_remedy( $cause ) {
		switch ( $cause ) {
			case 'engine':
				return __( 'Add a working Claude API key in October Settings. A key rotated or revoked somewhere else shows up this way.', 'october-mi' );
			case 'cap':
				return __( 'Raise the monthly cost cap in October Settings, or wait for the month to roll over. The cap is set in US dollars.', 'october-mi' );
			case 'unscheduled':
				return __( 'Open the Blog Autopilot screen and save the content brief, which schedules the next run. If it keeps happening, a caching or optimisation plugin is probably clearing WordPress scheduled tasks.', 'october-mi' );
			case 'stalled':
				return __( 'WordPress runs scheduled tasks when somebody visits the site, so a quiet site falls behind. Ask your host to set up a real cron job, or write one now from the Blog Autopilot screen to catch up.', 'october-mi' );
			case 'failed':
				return __( 'The error is on the Blog Autopilot screen. The topic has gone back into the plan, so it will try again on the next run.', 'october-mi' );
		}
		return __( 'Open the Blog Autopilot screen to see where it stands.', 'october-mi' );
	}

	/**
	 * The email.
	 *
	 * Plain text, because it has one job: tell somebody who is not looking at
	 * the site that it has stopped, and what to do. A site name in the subject
	 * so it survives being read on a phone by somebody who runs several.
	 *
	 * @param string $kind  'stopped' | 'recovered'.
	 * @param string $cause The cause slug.
	 * @param array  $facts site, url, cause, last_post, next.
	 * @return array subject, body.
	 */
	public static function compose( $kind, $cause, array $facts ) {
		$site = isset( $facts['site'] ) ? (string) $facts['site'] : '';
		$url  = isset( $facts['url'] ) ? (string) $facts['url'] : '';
		$last = isset( $facts['last_post'] ) ? (string) $facts['last_post'] : '';

		if ( 'recovered' === $kind ) {
			$subject = sprintf(
				/* translators: %s: the site name. */
				__( '[%s] Blog autopilot is writing again', 'october-mi' ),
				$site
			);
			$lines = array(
				__( 'Blog autopilot is running again. Nothing needs doing.', 'october-mi' ),
				'',
				sprintf(
					/* translators: %s: what had stopped it, in the past tense. */
					__( 'It had stopped because %s.', 'october-mi' ),
					self::cause_past( $cause )
				),
			);
			if ( ! empty( $facts['next'] ) ) {
				$lines[] = sprintf(
					/* translators: %s: a date. */
					__( 'Next post due around %s.', 'october-mi' ),
					(string) $facts['next']
				);
			}
		} elseif ( 'failed' === $cause ) {
			// One failed run is not a stopped autopilot: it will try again on
			// the cadence, with the topic back in the plan. Saying "has
			// stopped" and then "it will try again" in the next line is how an
			// alert teaches somebody to stop reading it.
			$subject = sprintf(
				/* translators: %s: the site name. */
				__( '[%s] Blog autopilot could not write the last post', 'october-mi' ),
				$site
			);
			$lines = array(
				__( 'The last scheduled run did not produce a post.', 'october-mi' ),
				'',
				self::cause_remedy( $cause ),
			);
		} else {
			$subject = sprintf(
				/* translators: 1: the site name, 2: what stopped it. */
				__( '[%1$s] Blog autopilot has stopped: %2$s', 'october-mi' ),
				$site,
				self::cause_summary( $cause )
			);
			$lines = array(
				sprintf(
					/* translators: %s: what stopped it. */
					__( 'Blog autopilot is not writing: %s.', 'october-mi' ),
					self::cause_summary( $cause )
				),
				'',
				self::cause_remedy( $cause ),
			);
		}

		// Shared by both ways of saying it has gone wrong. Kept out of the
		// branches so a new cause with its own opening paragraph cannot ship
		// without the date and the promise, which is what an earlier draft of
		// the failed-run branch did.
		if ( 'recovered' !== $kind ) {
			$lines[] = '';
			if ( '' !== $last ) {
				$lines[] = sprintf(
					/* translators: %s: a date. */
					__( 'Last post written: %s.', 'october-mi' ),
					$last
				);
			} else {
				$lines[] = __( 'No post has been written yet.', 'october-mi' );
			}
			$lines[] = '';
			$lines[] = __( 'You will not get another email about this until it changes, and you will get one line when it starts writing again.', 'october-mi' );
		}

		if ( '' !== $url ) {
			$lines[] = '';
			$lines[] = $url;
		}

		return array(
			'subject' => $subject,
			'body'    => implode( "\n", $lines ) . "\n",
		);
	}

	// ── the WordPress side ─────────────────────────────────────────────────

	public static function state() {
		$stored = get_option( self::STATE_OPTION, array() );
		if ( ! is_array( $stored ) ) {
			$stored = array();
		}
		return array_merge( self::blank_state(), $stored );
	}

	/** Who hears about it. The brief's address, else whoever runs the site. */
	public static function recipient() {
		$brief = OctoberMI_Blog_Module::brief();
		$to    = isset( $brief['alert_email'] ) ? trim( (string) $brief['alert_email'] ) : '';
		if ( '' === $to || ! is_email( $to ) ) {
			$to = (string) get_option( 'admin_email' );
		}
		/**
		 * Where the blog autopilot stop alert is sent.
		 *
		 * @param string $to The address.
		 */
		return (string) apply_filters( 'octobermi_blog_alert_recipient', $to );
	}

	public static function enabled() {
		$brief = OctoberMI_Blog_Module::brief();
		return ! empty( $brief['alerts'] );
	}

	/** The cron and fallback entry point. */
	public static function check() {
		self::ensure_scheduled();
		self::evaluate( OctoberMI_Blog_Module::autopilot_state(), time() );
	}

	/**
	 * Classify, decide, record, send.
	 *
	 * Separate from check() so the whole path, including the order the record
	 * and the email happen in, can be run against stubs rather than asserted
	 * by reading the source. A grep for "store before send" passes just as
	 * happily when the store has been moved out of the send path altogether,
	 * which is how a flood of one email per run would get through a structural
	 * check: the lines are still in the right order, and one of them no longer
	 * runs. Executing it is the only test that notices.
	 *
	 * The record is written whatever happens, including when nothing is sent,
	 * because the confirmation window is measured from it.
	 *
	 * @param array $state From OctoberMI_Blog_Module::decide_state().
	 * @param int   $now   Unix time.
	 */
	public static function evaluate( array $state, $now ) {
		$now   = (int) $now;
		$cause = self::stop_cause( $state, $now );
		$last  = self::state();

		// On a site that has never been checked, this is the first sighting
		// even if the stop is months old, so the email arrives a window later
		// rather than at once. That is the right trade: an upgrade or a
		// restored backup must not fire a stack of alerts on its first visit.
		$outcome = self::decide( $cause, $last, $now );

		update_option( self::STATE_OPTION, $outcome['state'], false );

		if ( '' === $outcome['kind'] || ! self::enabled() ) {
			return;
		}

		$sent_cause = 'recovered' === $outcome['kind'] ? (string) $last['sent'] : $cause;
		$mail       = self::compose( $outcome['kind'], $sent_cause, self::facts( $state ) );
		$to         = self::recipient();

		if ( '' === $to ) {
			return;
		}

		$ok = wp_mail( $to, $mail['subject'], $mail['body'] );
		if ( ! $ok ) {
			// Worth a log line: an alert nobody received is indistinguishable
			// from a site that never stopped.
			OctoberMI_Log::error( 'blog.alert', 'Could not send the autopilot alert', array(
				'cause' => $sent_cause,
				'kind'  => $outcome['kind'],
			) );
		}
	}

	/** The few facts the email quotes, read once. */
	public static function facts( array $state ) {
		$q = new WP_Query( array(
			'post_type'      => 'post',
			'post_status'    => array( 'publish', 'future', 'draft', 'pending' ),
			'meta_key'       => OctoberMI_Blog_Schema::META_GENERATED, // phpcs:ignore WordPress.DB.SlowDBQuery
			'posts_per_page' => 1,
			'orderby'        => 'date',
			'order'          => 'DESC',
		) );
		$latest = $q->posts ? $q->posts[0] : null;

		return array(
			'site'      => wp_specialchars_decode( (string) get_bloginfo( 'name' ), ENT_QUOTES ),
			'url'       => admin_url( 'admin.php?page=' . OctoberMI_Blog_Module::MENU_SLUG ),
			'last_post' => $latest ? wp_date( 'j M Y', (int) get_post_timestamp( $latest ) ) : '',
			'next'      => ! empty( $state['next'] ) ? wp_date( 'j M Y', (int) $state['next'] ) : '',
		);
	}
}
