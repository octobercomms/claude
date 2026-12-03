<?php
/**
 * The stop alert: what it reports, what it stays quiet about, and how often.
 *
 *   php tests/alerts.php
 *
 * An alert has two failure modes and they pull in opposite directions.
 *
 * Send too readily and it becomes noise. A quiet weekend makes WP-Cron late; a
 * burst of manual generation trips the per-hour limit; somebody turns autopilot
 * off on purpose. Email about any of those and the next one gets filtered,
 * which leaves the site exactly as unwatched as before, now with a false sense
 * of cover. That is the worse failure, so most of this file is about silence.
 *
 * Send too rarely and the feature does not exist. The cost cap fills up in
 * February and nobody hears until somebody happens to open the screen in
 * November, by which time nine posts were never written.
 *
 * Both halves are decided by two pure functions, so the whole sequence of
 * observations over days can be run here in milliseconds with no WordPress, no
 * clock and no mail server.
 */

define( 'ABSPATH', __DIR__ );
if ( ! defined( 'HOUR_IN_SECONDS' ) ) { define( 'HOUR_IN_SECONDS', 3600 ); }
if ( ! defined( 'DAY_IN_SECONDS' ) ) { define( 'DAY_IN_SECONDS', 86400 ); }
if ( ! defined( 'WEEK_IN_SECONDS' ) ) { define( 'WEEK_IN_SECONDS', 604800 ); }
if ( ! function_exists( '__' ) ) {
	function __( $s, $d = null ) { return $s; }
}
if ( ! function_exists( '_n' ) ) {
	function _n( $single, $plural, $n, $d = null ) { return 1 === (int) $n ? $single : $plural; }
}

require_once __DIR__ . '/../modules/blog/class-octobermi-blog-alerts.php';

$failures = 0;
$checks   = 0;

function check( $label, $got, $want ) {
	global $failures, $checks;
	$checks++;
	if ( $got === $want ) { printf( "  ok    %s\n", $label ); return; }
	$failures++;
	printf( "  FAIL  %s\n          wanted: %s\n          got:    %s\n", $label,
		var_export( $want, true ), var_export( $got, true ) );
}

function check_contains( $label, $haystack, $needle ) {
	global $failures, $checks;
	$checks++;
	if ( false !== strpos( (string) $haystack, (string) $needle ) ) { printf( "  ok    %s\n", $label ); return; }
	$failures++;
	printf( "  FAIL  %s\n          expected to contain: %s\n          got: %s\n", $label, $needle, $haystack );
}

function check_lacks( $label, $haystack, $needle ) {
	global $failures, $checks;
	$checks++;
	if ( false === strpos( (string) $haystack, (string) $needle ) ) { printf( "  ok    %s\n", $label ); return; }
	$failures++;
	printf( "  FAIL  %s\n          expected NOT to contain: %s\n          got: %s\n", $label, $needle, $haystack );
}

$NOW = 1765000000; // A fixed moment. Nothing here may read the clock.

/** A state as decide_state() returns it. */
function st( $code, array $extra = array() ) {
	return array_merge( array(
		'code'         => $code,
		'blocker'      => '',
		'blocker_code' => '',
		'next'         => 0,
		'late'         => 0,
		'error'        => '',
		'failed_at'    => 0,
		'source'       => '',
		'written'      => 4,
		'interval'     => WEEK_IN_SECONDS,
		'last_post_at' => 0,
		'steps'        => array(),
	), $extra );
}

echo "states that must NEVER send an email\n";

// Both of these are a decision somebody made. An alert about the switch you
// just threw is how an alert gets ignored.
// These report QUIET, not ''. The difference is the whole of the bug below:
// '' means "it is writing", and a switch somebody threw is not that.
check( 'autopilot switched off is not a fault',
	OctoberMI_Blog_Alerts::stop_cause( st( 'off' ), $NOW ), OctoberMI_Blog_Alerts::QUIET );
check( 'never set up is not a fault either',
	OctoberMI_Blog_Alerts::stop_cause( st( 'setup' ), $NOW ), OctoberMI_Blog_Alerts::QUIET );
check( 'and neither of them is health', OctoberMI_Blog_Alerts::QUIET === '', false );
check( 'a healthy run says nothing',
	OctoberMI_Blog_Alerts::stop_cause( st( 'running', array( 'next' => $NOW + WEEK_IN_SECONDS ) ), $NOW ), '' );
check( 'nor does one that has not written its first post yet',
	OctoberMI_Blog_Alerts::stop_cause( st( 'first_run', array( 'next' => $NOW + 3 * DAY_IN_SECONDS, 'written' => 0 ) ), $NOW ), '' );

// The one that would have ruined it. generation_blocked() folds the per-hour
// runaway guard in with the two real stops, so an alert reading the blocked
// state alone would email "autopilot has stopped" every time somebody pressed
// "Write one now" a dozen times in an afternoon. It clears itself within the
// hour and autopilot never missed a scheduled run.
check( 'the per-hour generation limit is transient, not a stop',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'rate' ) ), $NOW ), OctoberMI_Blog_Alerts::HOLD );

// Switching the capability off in Settings runs the module teardown, which
// clears this watchdog with it. There is nothing left to send the email, and
// that is correct for a switch somebody just threw.
check( 'the capability being switched off is not alerted on',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'module' ) ), $NOW ), OctoberMI_Blog_Alerts::HOLD );

check( 'an unrecognised blocker is not guessed at',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'something-new' ) ), $NOW ), OctoberMI_Blog_Alerts::HOLD );

echo "\nlateness: WP-Cron slippage versus a site that has stopped\n";

// The screen calls a run overdue after 12 hours, which is right for somebody
// reading it. Emailing on the same threshold would email most quiet sites most
// weeks, because WP-Cron fires on traffic.
check( 'half a day late is how WordPress cron works',
	OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => 13 * HOUR_IN_SECONDS ) ), $NOW ), OctoberMI_Blog_Alerts::HOLD );
check( 'two days late is still not an email',
	OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => 2 * DAY_IN_SECONDS ) ), $NOW ), OctoberMI_Blog_Alerts::HOLD );
check( 'and three weeks certainly is',
	OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => 3 * WEEK_IN_SECONDS ) ), $NOW ), 'stalled' );

// Lateness is relative to how often somebody expects a post. Three days flat
// is 43% of a weekly interval, which is right, and 10% of a monthly one,
// which is far too eager: a monthly site that is rarely visited slips a week
// on WP-Cron alone with nothing wrong.
$monthly = array( 'interval' => 30 * DAY_IN_SECONDS );
check( 'a weekly site is given half its cadence',
	OctoberMI_Blog_Alerts::stalled_after( array( 'interval' => WEEK_IN_SECONDS ) ),
	(int) ( WEEK_IN_SECONDS / 2 ) );
check( 'a monthly site is given fifteen days, not three',
	OctoberMI_Blog_Alerts::stalled_after( $monthly ), 15 * DAY_IN_SECONDS );
check( 'so a week late on a monthly cadence is not an email',
	OctoberMI_Blog_Alerts::stop_cause(
		st( 'overdue', array_merge( $monthly, array( 'late' => 7 * DAY_IN_SECONDS ) ) ), $NOW ), OctoberMI_Blog_Alerts::HOLD );
check( 'but three weeks on the same cadence is',
	OctoberMI_Blog_Alerts::stop_cause(
		st( 'overdue', array_merge( $monthly, array( 'late' => 21 * DAY_IN_SECONDS ) ) ), $NOW ), 'stalled' );
check( 'and the three-day floor still holds for anything faster',
	OctoberMI_Blog_Alerts::stalled_after( array( 'interval' => DAY_IN_SECONDS ) ),
	3 * DAY_IN_SECONDS );

// decide_state() fills 'late', but a caller passing a state built by hand (or
// an older stored one) may not. Falling back to the timestamp is what stops a
// real three-week stall reading as zero seconds late and going unreported.
check( 'lateness is derived from the timestamp when it is not supplied',
	OctoberMI_Blog_Alerts::stop_cause(
		st( 'overdue', array( 'late' => 0, 'next' => $NOW - 10 * DAY_IN_SECONDS ) ), $NOW ), 'stalled' );

echo "\nthe stops worth an email\n";

check( 'no API key',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'engine' ) ), $NOW ), 'engine' );
check( 'the monthly cost cap is full',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'cap' ) ), $NOW ), 'cap' );
check( 'the cron event has gone',
	OctoberMI_Blog_Alerts::stop_cause( st( 'unscheduled' ), $NOW ), 'unscheduled' );
check( 'a scheduled run that errored',
	OctoberMI_Blog_Alerts::stop_cause(
		st( 'failed', array( 'error' => 'HTTP 401', 'source' => 'schedule' ) ), $NOW ), 'failed' );

// The person who pressed "Write one now" watched it fail. They do not need an
// email about it six hours later, and autopilot has not stopped: its own next
// run is still scheduled and will report itself if the fault is real.
check( 'but a run somebody started by hand is not emailed about',
	OctoberMI_Blog_Alerts::stop_cause(
		st( 'failed', array( 'error' => 'HTTP 401', 'source' => '' ) ), $NOW ), OctoberMI_Blog_Alerts::HOLD );

echo "\nconfirmation: a stop is seen twice before it is reported\n";

$blank = OctoberMI_Blog_Alerts::blank_state();

// The first sighting never sends. A deploy, a key swapped and swapped back, a
// cron table rebuilt a minute later: all pass without an email.
$first = OctoberMI_Blog_Alerts::decide( 'cap', $blank, $NOW );
check( 'the first sighting is silent', $first['kind'], '' );
check( 'but it is recorded', $first['state']['cause'], 'cap' );
check( 'with the time it was first seen', $first['state']['seen_at'], $NOW );
check( 'and nothing marked as sent', $first['state']['sent'], '' );

// Still inside the window: still silent. Matters because the admin-side
// fallback runs hourly, so this path is hit far more often than cron's.
$soon = OctoberMI_Blog_Alerts::decide( 'cap', $first['state'], $NOW + HOUR_IN_SECONDS );
check( 'an hour later is still inside the confirmation window', $soon['kind'], '' );
check( 'and the first-seen time is not pushed forward by the re-check',
	$soon['state']['seen_at'], $NOW );

$edge = OctoberMI_Blog_Alerts::decide( 'cap', $first['state'], $NOW + OctoberMI_Blog_Alerts::CONFIRM_AFTER - 1 );
check( 'one second short of the window sends nothing', $edge['kind'], '' );

$confirmed = OctoberMI_Blog_Alerts::decide( 'cap', $first['state'], $NOW + OctoberMI_Blog_Alerts::CONFIRM_AFTER );
check( 'the window exactly reached sends', $confirmed['kind'], 'stopped' );
check( 'and records what it sent about', $confirmed['state']['sent'], 'cap' );

echo "\none email per episode, however long it lasts\n";

// The watchdog runs twice a day. Without this, a cost cap that stays full for
// the rest of the month is sixty emails.
$state = $confirmed['state'];
$sent  = 0;
for ( $day = 1; $day <= 30; $day++ ) {
	$out = OctoberMI_Blog_Alerts::decide( 'cap', $state, $NOW + ( $day * DAY_IN_SECONDS ) );
	if ( 'stopped' === $out['kind'] ) { $sent++; }
	$state = $out['state'];
}
check( 'a month of the same stop sends nothing further', $sent, 0 );
check( 'and the record still names the cause', $state['sent'], 'cap' );
check( 'while the last check time keeps moving',
	$state['checked_at'], $NOW + 30 * DAY_IN_SECONDS );

echo "\na different cause starts again rather than being swallowed\n";

// A cap that fills while a key is being rotated must report what it settles
// on. Restarting the clock also means the second cause gets its own
// confirmation, so a flapping site does not alternate two emails.
$changed = OctoberMI_Blog_Alerts::decide( 'engine', $state, $NOW + 31 * DAY_IN_SECONDS );
check( 'the new cause does not send at once', $changed['kind'], '' );
check( 'the stored cause is the new one', $changed['state']['cause'], 'engine' );
check( 'and the earlier email is no longer counted as sent', $changed['state']['sent'], '' );

$changed2 = OctoberMI_Blog_Alerts::decide( 'engine', $changed['state'],
	$NOW + 31 * DAY_IN_SECONDS + OctoberMI_Blog_Alerts::CONFIRM_AFTER );
check( 'and it sends once confirmed', $changed2['kind'], 'stopped' );

echo "\ntwo bugs a design review found, reproduced then fixed\n";

/*
 * BUG 1: the all-clear congratulating somebody on a switch they just threw.
 *
 * The most likely response to the first alert is to turn autopilot off until
 * there is time to deal with it. Before the fix, stop_cause() returned '' for
 * 'off' exactly as it does for a healthy site, decide() saw an empty cause
 * with something marked sent, and emailed "Blog Autopilot is running again".
 */
$s1 = OctoberMI_Blog_Alerts::blank_state();
$s1 = OctoberMI_Blog_Alerts::decide( 'cap', $s1, $NOW )['state'];
$alarm = OctoberMI_Blog_Alerts::decide( 'cap', $s1, $NOW + DAY_IN_SECONDS );
check( 'the cap alert goes out', $alarm['kind'], 'stopped' );
$turned_off = OctoberMI_Blog_Alerts::stop_cause( st( 'off' ), $NOW + 2 * DAY_IN_SECONDS );
$after = OctoberMI_Blog_Alerts::decide( $turned_off, $alarm['state'], $NOW + 2 * DAY_IN_SECONDS );
check( 'switching autopilot off sends nothing at all', $after['kind'], '' );

/*
 * BUG 1b, the same hole one door along, found by the second review pass.
 *
 * QUIET covered the switch somebody throws. It did not cover the states that
 * are not a stop and not health either: a per-hour limit, a run short of the
 * lateness threshold, a hand-made run that failed. stop_cause() returns ''
 * for all three, and decide() read '' plus an open episode as recovery.
 *
 * The trace needs no coincidence. Autopilot fails on its schedule and emails
 * about it. Daniel presses "Write one now" to see whether it is really broken.
 * It fails too, which is the point. The source is now 'manual', so the cause
 * is '', and the next check emails "Blog Autopilot is writing again" about a
 * blog that has failed twice in a row.
 */
$s2    = OctoberMI_Blog_Alerts::decide( 'failed', OctoberMI_Blog_Alerts::blank_state(), $NOW )['state'];
$alarm = OctoberMI_Blog_Alerts::decide( 'failed', $s2, $NOW + DAY_IN_SECONDS );
check( 'the failed-run alert goes out', $alarm['kind'], 'stopped' );

$by_hand = OctoberMI_Blog_Alerts::stop_cause( st( 'failed', array( 'source' => 'manual' ) ), $NOW + 2 * DAY_IN_SECONDS );
$after2  = OctoberMI_Blog_Alerts::decide( $by_hand, $alarm['state'], $NOW + 2 * DAY_IN_SECONDS );
check( 'a hand-made failure does not read as recovery', $after2['kind'], '' );

// And it must not close the episode either, or the next scheduled failure
// would be announced as a fresh stop. HOLD changes nothing.
check( 'the open episode is held, not closed', $after2['state']['sent'], 'failed' );
check( 'with its first-sighting time intact', $after2['state']['seen_at'], $alarm['state']['seen_at'] );

// The same for a run that is late but not late enough, which is where a cap
// alert lands once the cap is raised and the slipped run has not caught up.
$not_late_enough = OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => DAY_IN_SECONDS ) ), $NOW + 2 * DAY_IN_SECONDS );
$after3 = OctoberMI_Blog_Alerts::decide( $not_late_enough, $alarm['state'], $NOW + 2 * DAY_IN_SECONDS );
check( 'nor does a run that is merely late', $after3['kind'], '' );
check( 'and that episode is held too', $after3['state']['sent'], 'failed' );

// The all-clear still has to work, or the fix has traded one silence for
// another. Only a state that is actually writing clears it.
$running = OctoberMI_Blog_Alerts::stop_cause( st( 'running' ), $NOW + 3 * DAY_IN_SECONDS );
$clear   = OctoberMI_Blog_Alerts::decide( $running, $alarm['state'], $NOW + 3 * DAY_IN_SECONDS );
check( 'but writing again does send the all-clear', $clear['kind'], 'recovered' );
check( 'and closes the episode', $clear['state']['sent'], '' );

// And a state code this function has never seen. decide_state() has gained
// codes twice already; the next one must not clear an open alarm merely by
// being unrecognised, which is the failure mode that reads as working.
check( 'an unknown state code holds rather than clearing',
	OctoberMI_Blog_Alerts::stop_cause( st( 'paused-for-christmas' ), $NOW ), OctoberMI_Blog_Alerts::HOLD );
$unknown = OctoberMI_Blog_Alerts::decide(
	OctoberMI_Blog_Alerts::stop_cause( st( 'paused-for-christmas' ), $NOW ),
	$alarm['state'],
	$NOW + 2 * DAY_IN_SECONDS
);
check( 'so it sends nothing', $unknown['kind'], '' );
check( 'and leaves the episode open', $unknown['state']['sent'], 'failed' );

check( 'and closes the episode, so turning it back on can alert afresh',
	$after['state']['sent'], '' );
// And the all-clear still works for the case it is actually for.
$fixed = OctoberMI_Blog_Alerts::decide( '', $alarm['state'], $NOW + 2 * DAY_IN_SECONDS );
check( 'while a genuine recovery still sends one', $fixed['kind'], 'recovered' );

/*
 * BUG 2: a run that fails forever reported once.
 *
 * wp_schedule_event is recurring, so 'next' keeps advancing and the state
 * stays 'failed' week after week. Before the fix that was one email, on day
 * two, saying "it will try again" and then a year of silence: the exact
 * failure this file exists to prevent, left intact.
 *
 * The fix is not a reminder timer. It is a cause that measures the outcome
 * rather than the mechanism, so a fault that goes on long enough to cost
 * posts reports itself as what it has become.
 */
$sched = array( 'source' => 'schedule', 'error' => 'HTTP 500', 'interval' => WEEK_IN_SECONDS );
$s2    = OctoberMI_Blog_Alerts::blank_state();
$sent_kinds = array();
for ( $day = 0; $day <= 120; $day++ ) {
	$t = $NOW + ( $day * DAY_IN_SECONDS );
	// The last post recedes because nothing new is being written.
	$state = st( 'failed', array_merge( $sched, array( 'last_post_at' => $NOW - DAY_IN_SECONDS ) ) );
	$out   = OctoberMI_Blog_Alerts::decide( OctoberMI_Blog_Alerts::stop_cause( $state, $t ), $s2, $t );
	if ( '' !== $out['kind'] ) {
		$sent_kinds[] = $out['state']['sent'];
	}
	$s2 = $out['state'];
}
check( 'four months of weekly failures now sends two emails, not one',
	count( $sent_kinds ), 2 );
check( 'the first names what broke', $sent_kinds[0], 'failed' );
check( 'the second names what it cost', $sent_kinds[1], 'silent' );
check( 'and then it stops, because a third would be nagging',
	OctoberMI_Blog_Alerts::decide(
		OctoberMI_Blog_Alerts::stop_cause(
			st( 'failed', array_merge( $sched, array( 'last_post_at' => $NOW - DAY_IN_SECONDS ) ) ),
			$NOW + 200 * DAY_IN_SECONDS
		), $s2, $NOW + 200 * DAY_IN_SECONDS )['kind'], '' );

echo "\nthe outcome cause\n";

// Every other cause watches a mechanism. This one reads the only fact that
// matters, which is why it also catches whatever breaks next that nobody has
// thought of.
$fresh = array( 'interval' => WEEK_IN_SECONDS, 'last_post_at' => $NOW - 3 * DAY_IN_SECONDS );
$stale = array( 'interval' => WEEK_IN_SECONDS, 'last_post_at' => $NOW - 3 * WEEK_IN_SECONDS );

check( 'a post three days ago on a weekly cadence is fine',
	OctoberMI_Blog_Alerts::too_quiet( $fresh, $NOW ), false );
check( 'one period is not yet a miss: the next post is due now',
	OctoberMI_Blog_Alerts::too_quiet(
		array( 'interval' => WEEK_IN_SECONDS, 'last_post_at' => $NOW - WEEK_IN_SECONDS ), $NOW ), false );
check( 'two periods is', OctoberMI_Blog_Alerts::too_quiet(
	array( 'interval' => WEEK_IN_SECONDS, 'last_post_at' => $NOW - 2 * WEEK_IN_SECONDS ), $NOW ), true );
check( 'a site that has never published has nothing to measure from',
	OctoberMI_Blog_Alerts::too_quiet( array( 'interval' => WEEK_IN_SECONDS, 'last_post_at' => 0 ), $NOW ), false );
check( 'and neither has one with no cadence',
	OctoberMI_Blog_Alerts::too_quiet( array( 'interval' => 0, 'last_post_at' => $NOW - 99 * DAY_IN_SECONDS ), $NOW ), false );

// Ordering. Early in a fault the specific, actionable cause wins because not
// enough time has passed. Late in one the outcome wins, which is what makes
// a persistent fault two emails rather than one.
check( 'a fresh cost cap reports the cap',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array_merge( $fresh, array( 'blocker_code' => 'cap' ) ) ), $NOW ), 'cap' );
check( 'the same cap three weeks on reports the posts it has cost',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array_merge( $stale, array( 'blocker_code' => 'cap' ) ) ), $NOW ), 'silent' );
check( 'but a site that is simply switched off is still quiet, however long',
	OctoberMI_Blog_Alerts::stop_cause( st( 'off', $stale ), $NOW ), OctoberMI_Blog_Alerts::QUIET );
check( 'and one never set up likewise',
	OctoberMI_Blog_Alerts::stop_cause( st( 'setup', $stale ), $NOW ), OctoberMI_Blog_Alerts::QUIET );
check( 'a running site with recent posts says nothing',
	OctoberMI_Blog_Alerts::stop_cause( st( 'running', array_merge( $fresh, array( 'next' => $NOW + DAY_IN_SECONDS ) ) ), $NOW ), '' );

echo "\nspans of time\n";

// Own formatter rather than human_time_diff(), which returns an absolute gap
// and reads the reassuring way round when given a direction it does not have.
check( 'hours', OctoberMI_Blog_Alerts::duration( 5 * HOUR_IN_SECONDS ), '5 hours' );
check( 'one hour is singular', OctoberMI_Blog_Alerts::duration( HOUR_IN_SECONDS ), '1 hour' );
check( 'days', OctoberMI_Blog_Alerts::duration( 4 * DAY_IN_SECONDS ), '4 days' );
check( 'weeks', OctoberMI_Blog_Alerts::duration( 3 * WEEK_IN_SECONDS ), '3 weeks' );
check( 'months', OctoberMI_Blog_Alerts::duration( 120 * DAY_IN_SECONDS ), '4 months' );
check( 'nothing negative ever reaches a reader', OctoberMI_Blog_Alerts::duration( -500 ), '1 hour' );

echo "\nthe all-clear";

// An alarm with no close leaves somebody wondering, and the thing they would
// do about it is open the screen, which is what this feature exists to avoid.
$ok = OctoberMI_Blog_Alerts::decide( '', $changed2['state'], $NOW + 40 * DAY_IN_SECONDS );
check( 'recovering after an alert sends one line', $ok['kind'], 'recovered' );
check( 'and clears the record', $ok['state']['cause'], '' );
check( 'including what was sent', $ok['state']['sent'], '' );

$again = OctoberMI_Blog_Alerts::decide( '', $ok['state'], $NOW + 41 * DAY_IN_SECONDS );
check( 'a healthy site then sends nothing at all', $again['kind'], '' );

// The volume of a site that never breaks has to be zero, not one a year.
$state = $blank;
$sent  = 0;
for ( $i = 1; $i <= 100; $i++ ) {
	$out = OctoberMI_Blog_Alerts::decide( '', $state, $NOW + ( $i * 12 * HOUR_IN_SECONDS ) );
	if ( '' !== $out['kind'] ) { $sent++; }
	$state = $out['state'];
}
check( 'fifty days of a working site is silent', $sent, 0 );

// A blip that never gets confirmed must not produce an all-clear either,
// because no alarm was raised. Seen once, gone by the next check.
$blip = OctoberMI_Blog_Alerts::decide( 'unscheduled', $blank, $NOW );
$gone = OctoberMI_Blog_Alerts::decide( '', $blip['state'], $NOW + HOUR_IN_SECONDS );
check( 'an unconfirmed blip produces no all-clear', $gone['kind'], '' );

echo "\nthe words\n";

$facts = array(
	'site'            => 'Hillcroft Gardens',
	'url'             => 'https://example.com/wp-admin/admin.php?page=october-mi-blog',
	'last_post'       => '2 Nov 2026',
	'last_post_state' => 'waiting for review',
	'quiet_for'       => '4 weeks',
	'missed'          => 3,
	'managed'         => false,
	'down_for'        => '6 days',
	'next'            => '9 Dec 2026',
);

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'cap', $facts );
check_contains( 'the subject names the site', $mail['subject'], 'Hillcroft Gardens' );
check_contains( 'and what stopped it', $mail['subject'], 'cost cap' );
check_contains( 'the body says it is not writing', $mail['body'], 'not writing' );
check_contains( 'names the remedy', $mail['body'], 'Raise the monthly cost cap' );
check_contains( 'with the menu path as the menu actually reads',
	$mail['body'], 'October Marketing, then Settings' );
// The cap is stored and displayed in US dollars. An email that said "cost cap"
// without the currency invites somebody to raise it by the wrong amount.
check_contains( 'states the currency the cap is set in', $mail['body'], 'US dollars' );
check_contains( 'says when the last post was written', $mail['body'], '2 Nov 2026' );
check_contains( 'promises not to email again until it changes', $mail['body'], 'not get another email' );
check_contains( 'and links to the screen', $mail['body'], 'page=october-mi-blog' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'unscheduled', $facts );
check_contains( 'the unscheduled email names the likely culprit', $mail['body'], 'caching' );
// Cron vocabulary at two removes. These go to clients, not to developers.
check_lacks( 'and does not say "run"', $mail['subject'], 'run is scheduled' );
check_contains( 'it says what a reader cares about', $mail['subject'], 'not booked in' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'stalled', $facts );
check_contains( 'the stalled email explains how WP-Cron works', $mail['body'], 'somebody visits the site' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'engine', $facts );
check_contains( 'the engine email covers a rotated key', $mail['body'], 'rotated' );

// On a site running a key October manages there is no key to add and no cap
// to raise, so the standing advice sends a client hunting for a setting that
// is not on their screen.
$managed = array_merge( $facts, array( 'managed' => true ) );
$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'engine', $managed );
check_lacks( 'a managed site is not told to add an API key', $mail['body'], 'Add a working Claude API key' );
check_contains( 'it is told the pairing has gone', $mail['body'], 're-pair' );
$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'cap', $managed );
check_lacks( 'nor to raise a cap it cannot see', $mail['body'], 'Raise the monthly cost cap' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'failed', $facts );
check_contains( 'the failed email says the topic is not lost', $mail['body'], 'back into the plan' );

// The silent email's subject and its cost line say the same thing, so the
// generic opening would say it a third time.
$m = OctoberMI_Blog_Alerts::compose( 'stopped', 'silent', $facts );
check_lacks( 'the silent email does not state its cause three times',
	$m['body'], 'is not writing: no posts' );
check_contains( 'it opens on the cost', $m['body'], 'Nothing has been written for 4 weeks' );
check_contains( 'and counts the posts', $m['body'], '3 posts missed' );
check_contains( 'the subject carries the span', $m['subject'], 'written nothing for 4 weeks' );

// A draft is a post that was written, not a post on the blog. Printing the
// date alone reads as the latter.
check_contains( 'a draft is named as one rather than passed off as published',
	$m['body'], '2 Nov 2026 (waiting for review)' );
check( 'and a published post carries no parenthetical',
	false === strpos(
		OctoberMI_Blog_Alerts::compose( 'stopped', 'cap',
			array_merge( $facts, array( 'last_post_state' => '' ) ) )['body'],
		'2 Nov 2026 (' ), true );
check( 'a draft', OctoberMI_Blog_Alerts::post_state_label( 'draft' ), 'waiting for review' );
check( 'a scheduled post', OctoberMI_Blog_Alerts::post_state_label( 'future' ), 'scheduled, not yet live' );
check( 'a published one needs no label', OctoberMI_Blog_Alerts::post_state_label( 'publish' ), '' );

// Default-on means the first of these lands at an address nobody chose.
foreach ( array( 'engine', 'cap', 'unscheduled', 'stalled', 'silent', 'failed' ) as $c ) {
	check_contains( "the '$c' email says where it is switched off",
		OctoberMI_Blog_Alerts::compose( 'stopped', $c, $facts )['body'],
		'switched on under "If it stops"' );
}
check_contains( 'and so does the all-clear',
	OctoberMI_Blog_Alerts::compose( 'recovered', 'cap', $facts )['body'],
	'switched on under "If it stops"' );
check_contains( 'which also says how long it was down',
	OctoberMI_Blog_Alerts::compose( 'recovered', 'cap', $facts )['body'], 'stopped for 6 days' );

// Four surfaces were using three casings. The email should match the menu
// item the reader is about to go hunting for.
foreach ( array( 'engine', 'cap', 'silent' ) as $c ) {
	check_contains( "'$c' uses the product name as the menu spells it",
		OctoberMI_Blog_Alerts::compose( 'stopped', $c, $facts )['subject'], 'Blog Autopilot' );
}

$blank_facts = array( 'site' => 'A Site', 'url' => '', 'last_post' => '', 'next' => '' );
$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'engine', $blank_facts );
check_contains( 'a site with no posts yet says so rather than printing nothing',
	$mail['body'], 'No post has been written yet' );
check_lacks( 'and prints no empty date line', $mail['body'], 'Last post written: .' );

$mail = OctoberMI_Blog_Alerts::compose( 'recovered', 'cap', $facts );
// "Running", not "writing". At this point it is unblocked and scheduled and
// nothing has been written yet, so "writing again" is a claim nothing checked.
check_contains( 'the all-clear says it is running again', $mail['subject'], 'running again' );
check_lacks( 'and does not claim a post has been written', $mail['subject'], 'writing again' );
check_contains( 'tells you nothing needs doing', $mail['body'], 'Nothing needs doing' );
check_contains( 'says what it had been', $mail['body'], 'cost cap' );
check_contains( 'and when the next post is due', $mail['body'], '9 Dec 2026' );
check_lacks( 'without repeating the remedy for a problem that is over',
	$mail['body'], 'Raise the monthly' );

// Every cause has to produce words of its own. A cause with no case in the
// switch falls through to "it has stopped" and a generic remedy, which reads
// as finished work and tells somebody nothing. That is how an unhandled cause
// would ship unnoticed, so each is checked for having been written.
$fallback_summary = OctoberMI_Blog_Alerts::cause_summary( 'no-such-cause' );
$fallback_remedy  = OctoberMI_Blog_Alerts::cause_remedy( 'no-such-cause' );
foreach ( array( 'engine', 'cap', 'unscheduled', 'stalled', 'failed' ) as $cause ) {
	$summary = OctoberMI_Blog_Alerts::cause_summary( $cause );
	$remedy  = OctoberMI_Blog_Alerts::cause_remedy( $cause );
	check( "'$cause' has a summary of its own, not the slug and not the fallback",
		( $summary !== $cause && $summary !== $fallback_summary ), true );
	check( "'$cause' has a remedy of its own", $remedy !== $fallback_remedy, true );
	$past = OctoberMI_Blog_Alerts::cause_past( $cause );
	check( "'$cause' has a past tense for the all-clear",
		( $past !== $summary && $past !== OctoberMI_Blog_Alerts::cause_past( 'no-such-cause' ) ), true );
	$m = OctoberMI_Blog_Alerts::compose( 'stopped', $cause, $facts );
	// 'failed' earns a subject of its own: see below. Every other cause puts
	// its summary in the subject, so the fault is readable from an inbox list
	// without opening anything.
	if ( 'failed' !== $cause ) {
		check_contains( "the subject for '$cause' carries its summary", $m['subject'], $summary );
	}
	check( "the body for '$cause' is a real message", strlen( $m['body'] ) > 120, true );
	check_contains( "the email for '$cause' says when the last post was",
		$m['body'], '2 Nov 2026' );
	check_contains( "and promises silence until '$cause' changes",
		$m['body'], 'not get another email' );
}

// A failed run is not a stopped autopilot. It retries on the cadence with the
// topic back in the plan, and an email headed "has stopped" that says "it will
// try again" two lines later is one somebody learns to skim.
$m = OctoberMI_Blog_Alerts::compose( 'stopped', 'failed', $facts );
check_lacks( 'a failed run is not announced as a stop', $m['subject'], 'has stopped' );
check_contains( 'it says what actually happened', $m['subject'], 'could not write the last post' );
check_contains( 'and that it will try again', $m['body'], 'try again' );

// The all-clear is written in the past tense throughout, or its second line
// contradicts its first.
$m = OctoberMI_Blog_Alerts::compose( 'recovered', 'cap', $facts );
check_contains( 'the all-clear puts the cause in the past', $m['body'], 'cost cap was spent' );
check_lacks( 'and does not say it still is', $m['body'], 'cost cap is spent' );

echo "\nwhat the card says about being told\n";

/*
 * The first version printed this in two of eight states, reasoning that a
 * card already reporting a stop need not explain how you would have found
 * out. Backwards: a stopped card is exactly where somebody learns whether
 * the email works.
 */
$addr = 'daniel@octobercomms.co.uk';
$blank_alert = OctoberMI_Blog_Alerts::blank_state();

check( 'setup says nothing: the checklist owns that card',
	OctoberMI_Blog_Alerts::watch_line( st( 'setup' ), true, $addr, $blank_alert ), null );

$w = OctoberMI_Blog_Alerts::watch_line( st( 'running' ), true, $addr, $blank_alert );
check_contains( 'running names the address', $w['text'], $addr );
check( 'and reads as reassurance', $w['tone'], 'ok' );
check( 'with nothing to offer', $w['offer'], false );

$w = OctoberMI_Blog_Alerts::watch_line( st( 'running' ), false, $addr, $blank_alert );
check_contains( 'with the alert off it says so plainly', $w['text'], 'Nothing will tell you' );
check( 'in the warning tone', $w['tone'], 'warn' );
check( 'and offers to fix it in place', $w['offer'], true );

// The card never claimed this before. "If it stops, one email goes to you" is
// false while autopilot is off, because QUIET sends nothing.
$w = OctoberMI_Blog_Alerts::watch_line( st( 'off' ), true, $addr, $blank_alert );
check_contains( 'switched off says nothing is watching', $w['text'], 'Nothing is watching' );
check( 'without alarm', $w['tone'], 'idle' );

// The states somebody stares at after a stop, which said nothing before.
// Each one is built so it actually classifies as a stop, because that is what
// the line is reporting on.
$stops = array(
	'cap'         => st( 'blocked', array( 'blocker_code' => 'cap' ) ),
	'unscheduled' => st( 'unscheduled' ),
	'stalled'     => st( 'overdue', array( 'late' => 30 * DAY_IN_SECONDS ) ),
	'failed'      => st( 'failed', array( 'source' => 'schedule' ) ),
);
foreach ( $stops as $cause => $state ) {
	check( "('$cause') is a stop, so the line is about an email", OctoberMI_Blog_Alerts::stop_cause( $state, $NOW ), $cause );

	$sent = array_merge( $blank_alert, array( 'sent' => $cause, 'sent_at' => $NOW ) );
	$w    = OctoberMI_Blog_Alerts::watch_line( $state, true, $addr, $sent );
	check( "a stopped card ('$cause') now says something", is_array( $w ), true );
	check_contains( "and confirms the email went ('$cause')", $w['text'], 'has gone to ' . $addr );

	$w = OctoberMI_Blog_Alerts::watch_line( $state, true, $addr, $blank_alert );
	check_contains( "or that it has not yet ('$cause')", $w['text'], 'No email has gone out' );
	check_contains( "while naming where it will go ('$cause')", $w['text'], $addr );

	// An episode about something else is not an episode about this. Saying
	// "an email about this has gone" off the back of a stale cause would
	// point somebody at an inbox that holds a different story.
	$other = array_merge( $blank_alert, array( 'sent' => 'engine', 'sent_at' => $NOW ) );
	if ( 'cap' !== $cause ) {
		$w = OctoberMI_Blog_Alerts::watch_line( $state, true, $addr, $other );
		check_contains( "a sent email about another cause does not count ('$cause')", $w['text'], 'No email has gone out' );
	}
}

/*
 * The inverse, and the reason this block exists at all. Three stopped states
 * are never emailed about on purpose. The card used to tell all of them that
 * an email was coming at the next check, which is the one thing on this
 * screen that must not be wrong: somebody reads it, stops watching, and
 * nothing ever arrives.
 */
$silent_states = array(
	'a rate limit'    => st( 'blocked', array( 'blocker_code' => 'rate' ) ),
	'a hand-made run' => st( 'failed', array( 'source' => 'manual' ) ),
);
foreach ( $silent_states as $what => $state ) {
	check( "$what is not a stop", OctoberMI_Blog_Alerts::stop_cause( $state, $NOW ), OctoberMI_Blog_Alerts::HOLD );
	$w = OctoberMI_Blog_Alerts::watch_line( $state, true, $addr, $blank_alert );
	check_contains( "and the card says no email goes out ($what)", $w['text'], 'no email goes out' );
	check( "without promising one ($what)", false !== strpos( $w['text'], 'one goes to' ), false );
	check( "and without alarm ($what)", $w['tone'], 'idle' );
}

// Overdue but not yet stalled is the other one, and it is different: an email
// IS coming if it lasts, so the line gives the remaining time rather than
// claiming the next check will do it.
$soon = st( 'overdue', array( 'late' => DAY_IN_SECONDS ) );
check( 'a day late is not yet a stop', OctoberMI_Blog_Alerts::stop_cause( $soon, $NOW ), OctoberMI_Blog_Alerts::HOLD );
$w = OctoberMI_Blog_Alerts::watch_line( $soon, true, $addr, $blank_alert );
check_contains( 'and the card says how long is left', $w['text'], '3 days' );
check_contains( 'before an email goes out', $w['text'], $addr );
check_contains( 'while saying why this is normal', $w['text'], 'quiet site' );

// With the alert off, every state says the same thing and offers the same
// fix. The warning is the only place that action is ever needed.
foreach ( array( 'running', 'first_run', 'off', 'blocked', 'unscheduled', 'overdue', 'failed' ) as $code ) {
	$w = OctoberMI_Blog_Alerts::watch_line( st( $code ), false, $addr, $blank_alert );
	check( "('$code') offers the one-click switch when nothing is watching", $w['offer'], true );
}

echo "\nthe watchdog keeps its own time\n";

// The point of the whole file. A check living on the autopilot's own cron hook
// could never report that hook having stopped, which is the most common way
// this breaks. Read as source, because proving it needs WordPress.
/**
 * The file's code with every comment and doc block removed.
 *
 * The first version of these checks read the raw file and two of them failed
 * on prose: the class comment explains at length why this must NOT hang off
 * octobermi_blog_scheduled_run, and the one below it mentions wp_mail() while
 * describing the order to call it in. Scanning source for the absence of a
 * name is worthless if a comment saying "never do X" counts as doing X.
 */
function php_code_only( $src ) {
	$out = '';
	foreach ( token_get_all( $src ) as $t ) {
		if ( is_array( $t ) && in_array( $t[0], array( T_COMMENT, T_DOC_COMMENT ), true ) ) {
			continue;
		}
		$out .= is_array( $t ) ? $t[1] : $t;
	}
	return $out;
}

$src = php_code_only( file_get_contents( __DIR__ . '/../modules/blog/class-octobermi-blog-alerts.php' ) );
check_contains( 'the comments were stripped, so these checks read code',
	file_get_contents( __DIR__ . '/../modules/blog/class-octobermi-blog-alerts.php' ), 'octobermi_blog_scheduled_run' );
check_lacks( 'and the stripper actually removed them', $src, 'A check inside' );
check( 'the watchdog has its own hook, not the scheduler\'s',
	false !== strpos( $src, "const HOOK = 'octobermi_blog_watchdog'" ), true );
check_lacks( 'and never hangs itself off the autopilot run',
	$src, 'octobermi_blog_scheduled_run' );
check( 'it re-asserts its own schedule when it runs',
	1 === preg_match( '/function check\(\)\s*\{\s*self::ensure_scheduled\(\);/', $src ), true );
check( 'there is an admin-side fallback for a site with no cron at all',
	false !== strpos( $src, "add_action( 'admin_init', array( __CLASS__, 'maybe_check' ) )" ), true );

// This one carries every existing install. A site that already had the blog
// module switched on never runs activate() again on upgrade, so the hook in
// activate() schedules nothing for them. The 'init' hook is the only thing
// that gives an existing site a watchdog at all, and it works because modules
// boot on plugins_loaded, which runs first.
check( 'and the schedule is asserted from init, which is what covers an upgrade',
	false !== strpos( $src, "add_action( 'init', array( __CLASS__, 'ensure_scheduled' ) )" ), true );
$plugin = php_code_only( file_get_contents( __DIR__ . '/../october-marketing-intelligence.php' ) );
check( 'modules boot on plugins_loaded, so that init hook is still early enough',
	false !== strpos( $plugin, "add_action( 'plugins_loaded', array( 'OctoberMI_Modules', 'boot_enabled' )" ), true );

$blog = php_code_only( file_get_contents( __DIR__ . '/../modules/blog/class-octobermi-blog.php' ) );
check( 'the module boots the watchdog',
	false !== strpos( $blog, 'OctoberMI_Blog_Alerts::init();' ), true );

// The hands-off claim contradicted the line above it on every install using
// the recommended draft mode: "saves it as a draft for Daniel to approve" and
// then, in bold, "you do not need to do anything".
check( 'the hands-off claim needs auto-publish as well as a watcher',
	false !== strpos( $blog, 'OctoberMI_Blog_Alerts::enabled() && ! $to_draft' ), true );
check( 'and draft mode gets a sentence that is true instead',
	false !== strpos( $blog, 'Nothing else needs doing.' ), true );
check( 'the one-click switch is registered',
	false !== strpos( $blog, "admin_post_octobermi_blog_alerts" ), true );
// A disabled input does not submit, so this nearly shipped as a quiet wipe of
// the stored address on the next brief save.
check( 'an absent address field falls back to the stored one, not to empty',
	false !== strpos( $blog, "(string) self::brief()['alert_email']" ), true );
check( 'switching the capability off stops the watchdog with it',
	false !== strpos( $blog, 'OctoberMI_Blog_Alerts::clear();' ), true );

/*
 * Read from the raw file, not the comment-stripped copy: this is about markup,
 * and the regression is invisible in a source review. A <form> is block-level,
 * so an HTML parser closes an enclosing <p> at its start tag. The warning band
 * ended above its own button, which rendered as a problem on one block and its
 * remedy stranded on another, while the source read as one element.
 */
$blog_raw = file_get_contents( __DIR__ . '/../modules/blog/class-octobermi-blog.php' );
check( 'the warning band is a div, so the form it carries stays inside it',
	false !== strpos( $blog_raw, '<div class="octobermi-autopilot-watch is-' ), true );
check( 'and is not a paragraph, which the parser would close at the form',
	false !== strpos( $blog_raw, '<p class="octobermi-autopilot-watch' ), false );

// "Email daniel@example.com" on a button is a statement, and reads like a
// mailto: press it and something gets sent now.
check( 'the button says what pressing it does',
	false !== strpos( $blog_raw, "'Tell me if it stops'" ), true );
check( 'and there is a route to a different address',
	false !== strpos( $blog_raw, '#octobermi_alert_email' ), true );

echo "\nthe send path, run rather than read\n";

/*
 * The structural checks above cannot see this. An earlier version asserted
 * "update_option appears before wp_mail in the source", and a mutation that
 * moved the store inside an early return passed it: the two lines were still
 * in that order and the store no longer ran on the send path, so the site
 * would have emailed once per check for as long as the stop lasted. Running
 * evaluate() against stubs is what catches that, and it is also the only way
 * to prove the switch in the brief silences the email without silencing the
 * record that measures the confirmation window.
 */
$MAILS   = array();
$MANAGED = false;
$LATEST  = (object) array( 'ID' => 7, 'post_status' => 'publish' );
$OPTIONS = array( 'admin_email' => 'site@example.com' );
$BRIEF   = array( 'alerts' => true, 'alert_email' => 'daniel@example.com' );

function get_option( $k, $d = false ) {
	global $OPTIONS;
	return array_key_exists( $k, $OPTIONS ) ? $OPTIONS[ $k ] : $d;
}
function update_option( $k, $v, $autoload = null ) {
	global $OPTIONS;
	$OPTIONS[ $k ] = $v;
	return true;
}
function wp_mail( $to, $subject, $body ) {
	global $MAILS;
	$MAILS[] = array( 'to' => $to, 'subject' => $subject, 'body' => $body );
	return true;
}
function is_email( $e ) { return (bool) filter_var( $e, FILTER_VALIDATE_EMAIL ); }
function apply_filters( $tag, $value ) { return $value; }
function wp_date( $fmt, $ts ) { return gmdate( $fmt, (int) $ts ); }
function wp_specialchars_decode( $s, $q = null ) { return $s; }
function get_bloginfo( $what ) { return 'Hillcroft Gardens'; }
function admin_url( $path ) { return 'https://example.com/wp-admin/' . $path; }
function get_post_timestamp( $p ) { return 1762000000; }
function get_post_status( $p ) { return is_object( $p ) && isset( $p->post_status ) ? $p->post_status : 'publish'; }

class WP_Query {
	public $posts = array();
	public function __construct( $args ) { $this->posts = array( (object) array( 'ID' => 7 ) ); }
}
class OctoberMI_Blog_Schema { const META_GENERATED = '_octobermi_generated'; }
class OctoberMI_Blog_Module {
	const MENU_SLUG = 'october-mi-blog';
	public static function brief() { global $BRIEF; return $BRIEF; }
	public static function latest_generated() { global $LATEST; return $LATEST; }
}
class OctoberMI_Settings {
	public static function is_managed_key() { global $MANAGED; return (bool) $MANAGED; }
}
class OctoberMI_Log {
	public static $errors = array();
	public static function error( $c, $m, array $d = array() ) { self::$errors[] = array( $c, $m, $d ); }
}

/** Run one check at $now and report how many emails it produced. */
function tick( $state, $now ) {
	global $MAILS;
	$before = count( $MAILS );
	OctoberMI_Blog_Alerts::evaluate( $state, $now );
	return count( $MAILS ) - $before;
}

$capped  = st( 'blocked', array( 'blocker_code' => 'cap', 'next' => $NOW + WEEK_IN_SECONDS ) );
$healthy = st( 'running', array( 'next' => $NOW + WEEK_IN_SECONDS ) );

check( 'the first check of a stopped site sends nothing', tick( $capped, $NOW ), 0 );
check( 'and the observation was recorded',
	isset( $OPTIONS[ OctoberMI_Blog_Alerts::STATE_OPTION ]['cause'] )
		? $OPTIONS[ OctoberMI_Blog_Alerts::STATE_OPTION ]['cause'] : '', 'cap' );

check( 'a re-check inside the window still sends nothing',
	tick( $capped, $NOW + HOUR_IN_SECONDS ), 0 );

check( 'once confirmed it sends exactly one',
	tick( $capped, $NOW + OctoberMI_Blog_Alerts::CONFIRM_AFTER ), 1 );
check( 'to the address in the brief, not the site admin',
	$MAILS[0]['to'], 'daniel@example.com' );

// This is the mutation the source grep missed. Thirty more checks, no more
// email: only possible if the record written on the sending run survived.
$extra = 0;
for ( $day = 1; $day <= 30; $day++ ) {
	$extra += tick( $capped, $NOW + ( $day * DAY_IN_SECONDS ) );
}
check( 'and then nothing for a month of the same stop', $extra, 0 );

check( 'recovery sends the all-clear', tick( $healthy, $NOW + 31 * DAY_IN_SECONDS ), 1 );
check_contains( 'which says it is running again', $MAILS[1]['subject'], 'running again' );
check( 'and nothing after that', tick( $healthy, $NOW + 32 * DAY_IN_SECONDS ), 0 );

// With no address in the brief it falls back to whoever runs the site.
$BRIEF['alert_email'] = '';
$OPTIONS[ OctoberMI_Blog_Alerts::STATE_OPTION ] = OctoberMI_Blog_Alerts::blank_state();
tick( $capped, $NOW + 40 * DAY_IN_SECONDS );
tick( $capped, $NOW + 41 * DAY_IN_SECONDS );
check( 'with no address set it goes to the site admin',
	$MAILS[ count( $MAILS ) - 1 ]['to'], 'site@example.com' );

// Switched off: silent, but still watching. If the switch also stopped the
// record being written, turning alerts back on would start the confirmation
// window from scratch and delay the first real alert by a day.
$BRIEF['alerts'] = false;
$OPTIONS[ OctoberMI_Blog_Alerts::STATE_OPTION ] = OctoberMI_Blog_Alerts::blank_state();
$sent = tick( $capped, $NOW + 50 * DAY_IN_SECONDS )
	+ tick( $capped, $NOW + 51 * DAY_IN_SECONDS );
check( 'with the alert switched off nothing is sent', $sent, 0 );
check( 'but the stop is still being tracked',
	$OPTIONS[ OctoberMI_Blog_Alerts::STATE_OPTION ]['cause'], 'cap' );

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
