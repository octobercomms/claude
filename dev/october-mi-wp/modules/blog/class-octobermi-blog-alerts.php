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

	/**
	 * How many cadence periods of nothing published counts as stopped.
	 *
	 * Every other cause here is a proxy for "is the blog being written" and
	 * none of them measures it. A scheduled run that fails every week keeps
	 * the state at 'failed', keeps reporting the same cause, and after the one
	 * email saying "it will try again" goes quiet for a year. This is the
	 * cause that reads the only fact that matters, which also means it catches
	 * whatever breaks next that nobody has thought of.
	 */
	const SILENT_PERIODS = 2;

	/**
	 * Nothing is running and nothing is wrong.
	 *
	 * Distinct from both a cause and from health, because collapsing it into
	 * "no cause" is how an alert about a full cost cap was followed, the
	 * moment somebody switched autopilot off to deal with it later, by an
	 * email congratulating them: "Blog autopilot is writing again."
	 */
	const QUIET = 'quiet';

	/**
	 * Not a stop, and not writing either. Change nothing, say nothing.
	 *
	 * QUIET closed the episode for a switch somebody threw. These are the
	 * states in between: a per-hour limit that clears itself, a run that is
	 * late but not late enough, a "Write one now" that failed. Reading them
	 * as health sent an all-clear about a blog that had just failed twice in
	 * a row. Reading them as QUIET would close the episode and let the next
	 * scheduled failure announce itself as fresh news. So HOLD defers both:
	 * the all-clear waits until something is genuinely writing again, and ''
	 * means only that.
	 */
	const HOLD = 'hold';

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

		// Somebody's choice, not a fault, and not health either: nothing is
		// being written and nothing should be. QUIET closes an open episode
		// without claiming anything started working again.
		if ( 'off' === $code || 'setup' === $code ) {
			return self::QUIET;
		}

		// The outcome, checked before any mechanism.
		//
		// Early in a fault this does not trip, because not enough time has
		// passed, so the specific and actionable cause is what goes out. Late
		// in one it does, and because it is a different cause the episode
		// restarts and a second email names what has actually happened: no
		// posts. Any fault that persists is therefore two emails, ever: what
		// broke, and then what it cost.
		if ( self::too_quiet( $state, $now ) ) {
			return 'silent';
		}

		switch ( $code ) {
			case 'blocked':
				$why = isset( $state['blocker_code'] ) ? (string) $state['blocker_code'] : '';
				// 'rate' clears itself within the hour, so it is not a stop.
				// 'module' is not here either, and not by oversight: turning
				// the capability off in Settings runs the module's teardown,
				// which clears this watchdog along with the autopilot. There
				// is no email to send because there is nothing left running to
				// send it, and that is the right outcome for a switch somebody
				// has just thrown on purpose.
				return in_array( $why, array( 'engine', 'cap' ), true ) ? $why : self::HOLD;

			case 'unscheduled':
				return 'unscheduled';

			case 'overdue':
				$late = isset( $state['late'] ) ? (int) $state['late'] : 0;
				if ( $late <= 0 && ! empty( $state['next'] ) ) {
					$late = $now - (int) $state['next'];
				}
				return $late >= self::stalled_after( $state ) ? 'stalled' : self::HOLD;

			case 'failed':
				// Only a scheduled run. A "Write one now" that failed already
				// put its error on the screen of the person who pressed it;
				// emailing them about it six hours later is noise, and it is
				// not autopilot that stopped. The next scheduled run will
				// report itself if the fault is real.
				return 'schedule' === ( isset( $state['source'] ) ? (string) $state['source'] : '' )
					? 'failed'
					: self::HOLD;
		}

		// Everything that reaches here is 'running' or 'first_run', or a code
		// nobody has added yet. Only the first two are health; an unknown
		// code holds rather than clearing an open alarm on a state this
		// function has never seen.
		return self::expects_quiet( $code ) ? '' : self::HOLD;
	}

	/**
	 * How late is too late, for this site's cadence.
	 *
	 * Three days flat is 43% of a weekly interval, which is right, and 10% of
	 * a monthly one, which is far too eager: a monthly site that is visited
	 * rarely slips a week on WP-Cron alone without anything being wrong. How
	 * late "late" feels is relative to how often somebody expects a post, and
	 * the brief already knows the cadence.
	 *
	 * @return int Seconds.
	 */
	public static function stalled_after( array $state ) {
		$interval = isset( $state['interval'] ) ? (int) $state['interval'] : 0;
		return max( self::STALLED_AFTER, (int) ( $interval / 2 ) );
	}

	/**
	 * Has it gone long enough without publishing to count as stopped.
	 *
	 * Measured from the last post, so it needs one to measure from. A site
	 * that has never published anything is covered by the mechanism causes
	 * instead, which is a real gap and is written down as one in the usage
	 * doc rather than papered over here.
	 */
	public static function too_quiet( array $state, $now ) {
		$interval = isset( $state['interval'] ) ? (int) $state['interval'] : 0;
		$last     = isset( $state['last_post_at'] ) ? (int) $state['last_post_at'] : 0;
		if ( $interval <= 0 || $last <= 0 ) {
			return false;
		}
		return ( (int) $now - $last ) >= ( self::SILENT_PERIODS * $interval );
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

		if ( self::HOLD === $cause ) {
			// Deliberately inert. Not an alarm, not an all-clear, and not a
			// close: the stored episode is exactly as it was, so a fault that
			// resumes is still the same fault and is not re-announced.
			return array( 'kind' => '', 'state' => $state );
		}

		if ( '' === $cause || self::QUIET === $cause ) {
			// Working, or deliberately not. An all-clear only where an alarm
			// was raised AND something is actually running again, so the email
			// volume of a healthy site is zero rather than one a year, and
			// switching autopilot off after an alert does not reply "writing
			// again".
			$kind = ( '' === $cause && '' !== $last['sent'] ) ? 'recovered' : '';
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

	/**
	 * What the Autopilot card says about being told when it stops.
	 *
	 * The first version printed one line in two of the eight states, on the
	 * grounds that a card already reporting a stop did not need to explain how
	 * you would have found out. That is backwards. A stopped card is the exact
	 * moment somebody learns whether the email works: if they got one, seeing
	 * the screen say so is what turns one working alert into trust in the
	 * whole arrangement, and if they did not, "why did nobody tell me" is the
	 * first thing they think and the screen was silent about it.
	 *
	 * Pure, so every state's wording can be checked without a WordPress
	 * install. Returns null where there is nothing worth saying.
	 *
	 * @param array  $state       From decide_state().
	 * @param bool   $enabled     Whether the alert is switched on.
	 * @param string $recipient   Where it would go.
	 * @param array  $alert_state The stored alert record.
	 * @return array|null text, tone ('ok'|'warn'|'idle'), offer (bool).
	 */
	public static function watch_line( array $state, $enabled, $recipient, array $alert_state = array() ) {
		$code = isset( $state['code'] ) ? (string) $state['code'] : '';
		if ( 'setup' === $code ) {
			// The checklist owns this card. Nothing can stop that has not
			// started.
			return null;
		}

		if ( ! $enabled ) {
			return array(
				'text'  => __( 'Nothing will tell you if it stops.', 'october-mi' ),
				'tone'  => 'warn',
				'offer' => true,
			);
		}

		if ( 'off' === $code ) {
			return array(
				'text'  => __( 'Nothing is watching while autopilot is off.', 'october-mi' ),
				'tone'  => 'idle',
				'offer' => false,
			);
		}

		$alert_state = array_merge( self::blank_state(), $alert_state );

		if ( self::expects_quiet( $code ) ) {
			return array(
				'text'  => sprintf(
					/* translators: %s: an email address. */
					__( 'If it stops, one email goes to %s.', 'october-mi' ),
					$recipient
				),
				'tone'  => 'ok',
				'offer' => false,
			);
		}

		// A stopped state. The question somebody standing in front of this
		// card is asking is whether the email has gone, so answer that from
		// the classifier rather than from the state code: several stopped
		// states are deliberately never emailed about, and telling somebody
		// an email is coming when none is would be wrong about the one thing
		// this card exists to settle.
		$cause = self::stop_cause( $state );

		if ( '' === $cause || self::HOLD === $cause ) {
			return array(
				'text'  => self::no_email_reason( $state, $recipient ),
				'tone'  => 'idle',
				'offer' => false,
			);
		}

		if ( $cause === $alert_state['sent'] ) {
			return array(
				'text'  => sprintf(
					/* translators: %s: an email address. */
					__( 'An email about this has gone to %s.', 'october-mi' ),
					$recipient
				),
				'tone'  => 'ok',
				'offer' => false,
			);
		}

		return array(
			'text'  => sprintf(
				/* translators: %s: an email address. */
				__( 'No email has gone out about this yet. If it is still the case at the next check, one goes to %s.', 'october-mi' ),
				$recipient
			),
			'tone'  => 'idle',
			'offer' => false,
		);
	}

	/**
	 * Why a stopped state is not being emailed about.
	 *
	 * Each of these is a deliberate exclusion in stop_cause(), and each has a
	 * different reason. A single "nothing is emailed about this" would read as
	 * a gap in the watchdog rather than a decision.
	 *
	 * @param array  $state     The autopilot state.
	 * @param string $recipient Where an alert would go.
	 * @return string One sentence.
	 */
	private static function no_email_reason( array $state, $recipient ) {
		$code = isset( $state['code'] ) ? (string) $state['code'] : '';

		if ( 'overdue' === $code ) {
			// It will be emailed about, just not yet: WordPress runs
			// scheduled tasks on site visits, so a few hours late is the
			// normal state of a quiet site.
			$late = isset( $state['late'] ) ? (int) $state['late'] : 0;
			if ( $late <= 0 && ! empty( $state['next'] ) ) {
				$late = time() - (int) $state['next'];
			}
			$left = self::stalled_after( $state ) - $late;
			if ( $left > 0 ) {
				return sprintf(
					/* translators: 1: a length of time, 2: an email address. */
					__( 'A run this late is normal on a quiet site. If nothing has run in the next %1$s, one email goes to %2$s.', 'october-mi' ),
					self::duration( $left ),
					$recipient
				);
			}
		}

		if ( 'failed' === $code ) {
			return __( 'That post was asked for by hand, so no email goes out. A scheduled run that fails is emailed about.', 'october-mi' );
		}

		if ( 'blocked' === $code ) {
			return __( 'This clears itself within the hour, so no email goes out.', 'october-mi' );
		}

		return sprintf(
			/* translators: %s: an email address. */
			__( 'If this becomes a stop, one email goes to %s.', 'october-mi' ),
			$recipient
		);
	}

	/** States where autopilot is running and a stop would be news. */
	public static function expects_quiet( $code ) {
		return in_array( $code, array( 'running', 'first_run' ), true );
	}

	// ── the words ──────────────────────────────────────────────────────────

	/**
	 * A span of time in words.
	 *
	 * Own function rather than human_time_diff(), which takes two timestamps
	 * and returns the absolute gap: fed a direction it does not have, it reads
	 * the reassuring way round. Everything here is already a known-positive
	 * elapsed time, so there is nothing for it to get backwards.
	 */
	public static function duration( $seconds ) {
		$seconds = max( 0, (int) $seconds );
		if ( $seconds < 2 * DAY_IN_SECONDS ) {
			$h = max( 1, (int) round( $seconds / HOUR_IN_SECONDS ) );
			/* translators: %d: a number of hours. */
			return sprintf( _n( '%d hour', '%d hours', $h, 'october-mi' ), $h );
		}
		if ( $seconds < 2 * WEEK_IN_SECONDS ) {
			$d = (int) round( $seconds / DAY_IN_SECONDS );
			/* translators: %d: a number of days. */
			return sprintf( _n( '%d day', '%d days', $d, 'october-mi' ), $d );
		}
		if ( $seconds < 10 * WEEK_IN_SECONDS ) {
			$w = (int) round( $seconds / WEEK_IN_SECONDS );
			/* translators: %d: a number of weeks. */
			return sprintf( _n( '%d week', '%d weeks', $w, 'october-mi' ), $w );
		}
		$m = max( 1, (int) round( $seconds / ( 30 * DAY_IN_SECONDS ) ) );
		/* translators: %d: a number of months. */
		return sprintf( _n( '%d month', '%d months', $m, 'october-mi' ), $m );
	}

	/** One line naming what stopped, for the body and the subject. */
	public static function cause_summary( $cause ) {
		switch ( $cause ) {
			case 'engine':
				return __( 'the content engine is not set up', 'october-mi' );
			case 'cap':
				return __( 'the monthly cost cap is spent', 'october-mi' );
			case 'unscheduled':
				return __( 'the next post is not booked in', 'october-mi' );
			case 'stalled':
				return __( 'the next post is overdue', 'october-mi' );
			case 'silent':
				return __( 'no posts are being written', 'october-mi' );
			case 'failed':
				return __( 'the last run failed', 'october-mi' );
		}
		return __( 'it has stopped', 'october-mi' );
	}

	/**
	 * The same thing in the past tense, for the all-clear.
	 *
	 * "What had stopped it: the cost cap is spent" reads as though it still
	 * is. Two forms of six short phrases is the cheapest way to keep an email
	 * from contradicting itself in its second line.
	 */
	public static function cause_past( $cause ) {
		switch ( $cause ) {
			case 'engine':
				return __( 'the content engine was not set up', 'october-mi' );
			case 'cap':
				return __( 'the monthly cost cap was spent', 'october-mi' );
			case 'unscheduled':
				return __( 'the next post was not booked in', 'october-mi' );
			case 'stalled':
				return __( 'a post was overdue', 'october-mi' );
			case 'silent':
				return __( 'no posts were being written', 'october-mi' );
			case 'failed':
				return __( 'a run had failed', 'october-mi' );
		}
		return __( 'it had stopped', 'october-mi' );
	}

	/**
	 * What to do about it. One cause, one instruction.
	 *
	 * The engine and cap remedies differ on a site using a key October
	 * manages: there is no key to add and no cap to raise on the site itself,
	 * so telling a client to go and find one sends them looking for a setting
	 * that is not there.
	 *
	 * @param string $cause   The cause slug.
	 * @param bool   $managed Whether the site runs on a key October manages.
	 */
	public static function cause_remedy( $cause, $managed = false ) {
		switch ( $cause ) {
			case 'engine':
				return $managed
					? __( 'This site runs on a key October manages, so the connection to October has been lost rather than the key being wrong. Get in touch and we will re-pair it.', 'october-mi' )
					: __( 'Add a working Claude API key under October Marketing, then Settings. A key rotated or revoked somewhere else shows up this way.', 'october-mi' );
			case 'cap':
				return $managed
					? __( 'The cap on this site is managed by October. Get in touch and we will raise it.', 'october-mi' )
					: __( 'Raise the monthly cost cap under October Marketing, then Settings, or wait for the month to roll over. The cap is set in US dollars.', 'october-mi' );
			case 'unscheduled':
				return __( 'Open Blog Autopilot and save the content brief, which books the next post in. If it keeps happening, a caching or optimisation plugin is probably clearing WordPress scheduled tasks.', 'october-mi' );
			case 'stalled':
				return __( 'WordPress only runs scheduled work when somebody visits the site, so a quiet site falls behind. Ask your host to set up a real cron job, or open Blog Autopilot and write one now to catch up.', 'october-mi' );
			case 'silent':
				return __( 'Open Blog Autopilot. Whatever it reports there is what has been stopping each run, and it has been going on long enough to cost you posts.', 'october-mi' );
			case 'failed':
				return __( 'The error is on the Blog Autopilot screen. The topic has gone back into the plan, so it will try again on the next run.', 'october-mi' );
		}
		return __( 'Open Blog Autopilot to see where it stands.', 'october-mi' );
	}

	/** The subject line. Readable from a phone list without opening it. */
	public static function cause_subject( $cause, $site, array $facts ) {
		$quiet = isset( $facts['quiet_for'] ) ? (string) $facts['quiet_for'] : '';

		if ( 'failed' === $cause ) {
			// One failed run is not a stopped autopilot: it retries on the
			// cadence with the topic back in the plan. Heading it "has
			// stopped" and then saying "it will try again" two lines later is
			// how an alert teaches somebody to skim it.
			/* translators: %s: the site name. */
			return sprintf( __( '[%s] Blog Autopilot could not write the last post', 'october-mi' ), $site );
		}
		if ( 'silent' === $cause && '' !== $quiet ) {
			/* translators: 1: the site name, 2: a span of time, e.g. "4 weeks". */
			return sprintf( __( '[%1$s] Blog Autopilot has written nothing for %2$s', 'october-mi' ), $site, $quiet );
		}
		/* translators: 1: the site name, 2: what stopped it. */
		return sprintf( __( '[%1$s] Blog Autopilot has stopped: %2$s', 'october-mi' ), $site, self::cause_summary( $cause ) );
	}

	/**
	 * The email.
	 *
	 * Plain text, because it has one job: tell somebody who is not looking at
	 * the site that it has stopped, and what to do.
	 *
	 * The first line carries what the subject could not, which is the cost:
	 * how long it has been and how many posts that is. A date on its own makes
	 * the reader do the arithmetic that decides whether they act now or at the
	 * weekend, which is the only decision this email exists to support.
	 *
	 * @param string $kind  'stopped' | 'recovered'.
	 * @param string $cause The cause slug.
	 * @param array  $facts From facts().
	 * @return array subject, body.
	 */
	public static function compose( $kind, $cause, array $facts ) {
		$site    = isset( $facts['site'] ) ? (string) $facts['site'] : '';
		$url     = isset( $facts['url'] ) ? (string) $facts['url'] : '';
		$last    = isset( $facts['last_post'] ) ? (string) $facts['last_post'] : '';
		$state   = isset( $facts['last_post_state'] ) ? (string) $facts['last_post_state'] : '';
		$quiet   = isset( $facts['quiet_for'] ) ? (string) $facts['quiet_for'] : '';
		$missed  = isset( $facts['missed'] ) ? (int) $facts['missed'] : 0;
		$managed = ! empty( $facts['managed'] );

		if ( 'recovered' === $kind ) {
			/* translators: %s: the site name. */
			$subject = sprintf( __( '[%s] Blog Autopilot is running again', 'october-mi' ), $site );
			$lines   = array(
				// "Running", not "writing": at this point it is unblocked and
				// scheduled. Nothing has been written yet, and saying so would
				// be a claim nothing has checked.
				__( 'Blog Autopilot is running again. Nothing needs doing.', 'october-mi' ),
				'',
				sprintf(
					/* translators: %s: what had stopped it, in the past tense. */
					__( 'It had stopped because %s.', 'october-mi' ),
					self::cause_past( $cause )
				),
			);
			if ( ! empty( $facts['down_for'] ) ) {
				$lines[] = sprintf(
					/* translators: %s: a span of time, e.g. "6 days". */
					__( 'It was stopped for %s.', 'october-mi' ),
					(string) $facts['down_for']
				);
			}
			if ( ! empty( $facts['next'] ) ) {
				$lines[] = sprintf(
					/* translators: %s: a date. */
					__( 'Next post due around %s.', 'october-mi' ),
					(string) $facts['next']
				);
			}
		} else {
			$subject = self::cause_subject( $cause, $site, $facts );

			if ( 'failed' === $cause ) {
				$opening = __( 'The last scheduled run did not produce a post.', 'october-mi' );
			} elseif ( 'silent' === $cause && '' !== $quiet ) {
				// Its summary and its cost line are the same sentence, so the
				// generic opening would read "is not writing: no posts are
				// being written" and then say it a third time underneath.
				$opening = '';
			} else {
				$opening = sprintf(
					/* translators: %s: what stopped it. */
					__( 'Blog Autopilot is not writing: %s.', 'october-mi' ),
					self::cause_summary( $cause )
				);
			}

			$lines = '' === $opening ? array() : array( $opening );

			// The cost, in the second line, where the subject could not put
			// it. Only where there is something true to say.
			if ( '' !== $quiet && $missed > 0 ) {
				$lines[] = sprintf(
					/* translators: 1: a span of time, 2: a number of posts. */
					_n(
						'Nothing has been written for %1$s, which is %2$d post missed.',
						'Nothing has been written for %1$s, which is %2$d posts missed.',
						$missed,
						'october-mi'
					),
					$quiet,
					$missed
				);
			} elseif ( '' !== $quiet ) {
				$lines[] = sprintf(
					/* translators: %s: a span of time. */
					__( 'Nothing has been written for %s.', 'october-mi' ),
					$quiet
				);
			}

			$lines[] = '';
			$lines[] = self::cause_remedy( $cause, $managed );
		}

		// Shared by both ways of saying it has gone wrong. Kept out of the
		// branches so a new cause with its own opening paragraph cannot ship
		// without the date and the promise.
		if ( 'recovered' !== $kind ) {
			$lines[] = '';
			if ( '' !== $last && '' !== $state ) {
				$lines[] = sprintf(
					/* translators: 1: a date, 2: the post's state, e.g. "waiting for review". */
					__( 'Last post written: %1$s (%2$s).', 'october-mi' ),
					$last,
					$state
				);
			} elseif ( '' !== $last ) {
				$lines[] = sprintf(
					/* translators: %s: a date. */
					__( 'Last post written: %s.', 'october-mi' ),
					$last
				);
			} else {
				$lines[] = __( 'No post has been written yet.', 'october-mi' );
			}
			$lines[] = '';
			$lines[] = __( 'You will not get another email about this until it changes, and you will get one line when it starts running again.', 'october-mi' );
		}

		if ( '' !== $url ) {
			$lines[] = '';
			$lines[] = $url;
		}

		// Where it is switched off. The alert defaults to on, so the first one
		// of these arrives at an address nobody chose, often a shared inbox or
		// whoever built the site. One line both fixes that and teaches the
		// setting exists.
		$lines[] = '';
		$lines[] = __( 'This email is switched on under "If it stops" on the Blog Autopilot screen.', 'october-mi' );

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
		// $last, not $outcome['state']: the all-clear needs the time the alarm
		// went out, which the new state has just cleared.
		$mail       = self::compose( $outcome['kind'], $sent_cause, self::facts( $state, $now, $last ) );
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
	public static function facts( array $state, $now = 0, array $last_alert = array() ) {
		$now      = $now > 0 ? (int) $now : time();
		$latest   = OctoberMI_Blog_Module::latest_generated();
		$interval = isset( $state['interval'] ) ? (int) $state['interval'] : 0;
		$since    = isset( $state['last_post_at'] ) ? (int) $state['last_post_at'] : 0;

		$quiet  = '';
		$missed = 0;
		if ( $since > 0 && $interval > 0 && $now > $since ) {
			$quiet = self::duration( $now - $since );
			// A post is due every interval. One interval after the last post
			// the next is due now, not missed; two means one has been.
			$missed = max( 0, (int) floor( ( $now - $since ) / $interval ) - 1 );
		}

		return array(
			'site'            => wp_specialchars_decode( (string) get_bloginfo( 'name' ), ENT_QUOTES ),
			'url'             => admin_url( 'admin.php?page=' . OctoberMI_Blog_Module::MENU_SLUG ),
			'last_post'       => $latest ? wp_date( 'j M Y', (int) get_post_timestamp( $latest ) ) : '',
			// A draft is a post that was written, so it counts for "is the
			// machine still producing". It does not count as a post on the
			// blog, and "Last post written: 2 Nov" reads as though it does.
			'last_post_state' => $latest ? self::post_state_label( get_post_status( $latest ) ) : '',
			'quiet_for'       => $quiet,
			'missed'          => $missed,
			'managed'         => OctoberMI_Settings::is_managed_key(),
			'down_for'        => ! empty( $last_alert['sent_at'] ) ? self::duration( $now - (int) $last_alert['sent_at'] ) : '',
			'next'            => ! empty( $state['next'] ) ? wp_date( 'j M Y', (int) $state['next'] ) : '',
		);
	}

	/** '' for a published post, else what is holding it. */
	public static function post_state_label( $status ) {
		switch ( (string) $status ) {
			case 'draft':
				return __( 'waiting for review', 'october-mi' );
			case 'pending':
				return __( 'waiting for review', 'october-mi' );
			case 'future':
				return __( 'scheduled, not yet live', 'october-mi' );
		}
		return '';
	}
}
