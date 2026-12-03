<?php
/**
 * Does saving the brief move the next post?
 *
 *   php tests/schedule.php
 *
 * reschedule() ran on every brief save and set the next run to a full cadence
 * from that moment. The brief is the one thing on the screen you go back and
 * fiddle with — tone of voice, word count, a typo in the audience line — so
 * the most ordinary action on the page silently pushed the next post a week
 * away, with the screen reporting the new date as though it had always been
 * the plan. Edit the brief weekly on a weekly cadence and nothing is ever
 * written. Nothing in the UI would have shown you why.
 *
 * The fix is to preserve a pending run whose cadence has not changed, and the
 * cases below are the ones that have to hold for that to be safe: a cadence
 * change must still move it, an overdue run must be left alone so a stalled
 * site can catch up, and switching autopilot off must still clear it.
 *
 * The collaborators are stubs. What is under test is the scheduler's decision,
 * not WordPress's cron table.
 */

define( 'ABSPATH', __DIR__ );
define( 'WEEK_IN_SECONDS', 604800 );
define( 'DAY_IN_SECONDS', 86400 );
define( 'MINUTE_IN_SECONDS', 60 );
if ( ! function_exists( '__' ) ) {
	function __( $s, $d = null ) { return $s; }
}

// ── a cron table of one event ──────────────────────────────────────────────
$GLOBALS['cron']      = null;   // array( timestamp, schedule ) or null
$GLOBALS['scheduled'] = 0;      // how many times an event was created

function add_filter( $h, $cb, $p = 10, $a = 1 ) {}
function wp_get_scheduled_event( $hook ) {
	return $GLOBALS['cron'] ? (object) $GLOBALS['cron'] : false;
}
function wp_next_scheduled( $hook ) {
	return $GLOBALS['cron'] ? $GLOBALS['cron']['timestamp'] : false;
}
function wp_schedule_event( $ts, $recurrence, $hook ) {
	$GLOBALS['cron'] = array( 'timestamp' => (int) $ts, 'schedule' => (string) $recurrence, 'hook' => $hook );
	$GLOBALS['scheduled']++;
	return true;
}
function wp_unschedule_event( $ts, $hook ) {
	$GLOBALS['cron'] = null;
	return true;
}

// ── stub collaborators ─────────────────────────────────────────────────────
$GLOBALS['brief']     = array( 'autopilot' => true, 'cadence' => 'weekly' );
$GLOBALS['module_on'] = true;

// How many posts the blog module has ever produced. 0 is a site that has
// never seen autopilot work, which is the case the prompt first run is for.
$GLOBALS['written'] = 3;

class OctoberMI_Blog_Module {
	public static function brief() { return $GLOBALS['brief']; }
	public static function generated_count() { return $GLOBALS['written']; }
}
class OctoberMI_Settings {
	public static function is_module_enabled( $id ) { return $GLOBALS['module_on']; }
}

require_once __DIR__ . '/../modules/blog/class-octobermi-scheduler.php';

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

/** Put a pending event in the table, as an earlier save would have left it. */
function pending( $timestamp, $schedule = 'octobermi_weekly' ) {
	$GLOBALS['cron'] = array( 'timestamp' => (int) $timestamp, 'schedule' => $schedule, 'hook' => OctoberMI_Blog_Scheduler::HOOK );
}

echo "the intervals the projection and the cron share\n";

check( 'weekly', OctoberMI_Blog_Scheduler::interval( 'weekly' ), 604800 );
check( 'every two weeks', OctoberMI_Blog_Scheduler::interval( 'biweekly' ), 1209600 );
check( 'monthly', OctoberMI_Blog_Scheduler::interval( 'monthly' ), 2592000 );
check( 'an unknown cadence falls back to weekly',
	OctoberMI_Blog_Scheduler::interval( 'fortnightly-ish' ), 604800 );

echo "\nsaving the brief does not move the next post\n";

$due = time() + ( 2 * 86400 );   // Tuesday, two days away
pending( $due );
$GLOBALS['brief']     = array( 'autopilot' => true, 'cadence' => 'weekly' );
$GLOBALS['scheduled'] = 0;
OctoberMI_Blog_Scheduler::reschedule();
check( 'the pending run is left exactly where it was',
	OctoberMI_Blog_Scheduler::next_run(), $due );
check( 'and no new event was created', $GLOBALS['scheduled'], 0 );

// Three saves in a row, which is what editing a brief actually looks like.
OctoberMI_Blog_Scheduler::reschedule();
OctoberMI_Blog_Scheduler::reschedule();
OctoberMI_Blog_Scheduler::reschedule();
check( 'and still after three more saves', OctoberMI_Blog_Scheduler::next_run(), $due );

echo "\nchanging the cadence does move it\n";

pending( $due );
$GLOBALS['brief'] = array( 'autopilot' => true, 'cadence' => 'monthly' );
OctoberMI_Blog_Scheduler::reschedule();
check( 'the pending weekly run is replaced',
	OctoberMI_Blog_Scheduler::next_run() !== $due, true );
check( 'with one a month out',
	abs( OctoberMI_Blog_Scheduler::next_run() - ( time() + 2592000 ) ) <= 2, true );
check( 'on the monthly recurrence', $GLOBALS['cron']['schedule'], 'octobermi_monthly' );

echo "\nan overdue run is left to catch up\n";

// WP-Cron fires a late event on the next request. Replacing it would push the
// post that is already late another cadence into the future — the stalled
// site would never catch up, and the screen would show a fresh date each time
// anyone saved anything.
$late = time() - ( 3 * 604800 );
pending( $late );
$GLOBALS['brief']     = array( 'autopilot' => true, 'cadence' => 'weekly' );
$GLOBALS['scheduled'] = 0;
OctoberMI_Blog_Scheduler::reschedule();
check( 'the late run stays late', OctoberMI_Blog_Scheduler::next_run(), $late );
check( 'rather than being pushed forward', $GLOBALS['scheduled'], 0 );

echo "\nnothing pending yet, on a site that has already published\n";

$GLOBALS['cron']    = null;
$GLOBALS['written'] = 3;
$GLOBALS['brief']   = array( 'autopilot' => true, 'cadence' => 'weekly' );
OctoberMI_Blog_Scheduler::reschedule();
check( 'a run is scheduled a cadence out',
	abs( OctoberMI_Blog_Scheduler::next_run() - ( time() + 604800 ) ) <= 2, true );

echo "\nthe first run on a site that has never produced a post\n";

// Switching autopilot on used to mean seven days of nothing on a weekly site,
// which is indistinguishable from broken and is the worst week to be unsure:
// the stop alert needs two cadence periods before it says anything.
$GLOBALS['cron']    = null;
$GLOBALS['written'] = 0;
$GLOBALS['brief']   = array( 'autopilot' => true, 'cadence' => 'weekly' );
OctoberMI_Blog_Scheduler::reschedule();
check( 'is minutes away, not a cadence',
	abs( OctoberMI_Blog_Scheduler::next_run() - ( time() + 120 ) ) <= 2, true );
check( 'and still on the weekly recurrence, so post two is a week after it',
	$GLOBALS['cron']['schedule'], 'octobermi_weekly' );

// The cadence is what the prompt run must NOT be measured against: a monthly
// site switching on would otherwise wait 30 days to find out whether it works.
$GLOBALS['cron']  = null;
$GLOBALS['brief'] = array( 'autopilot' => true, 'cadence' => 'monthly' );
OctoberMI_Blog_Scheduler::reschedule();
check( 'the same on a monthly cadence',
	abs( OctoberMI_Blog_Scheduler::next_run() - ( time() + 120 ) ) <= 2, true );

// This is the guard that keeps the old bug fixed. An ordinary brief save on a
// never-published site must not restart the clock either way: same cadence,
// pending event, nothing moves.
$GLOBALS['brief']     = array( 'autopilot' => true, 'cadence' => 'weekly' );
$GLOBALS['cron']      = null;
OctoberMI_Blog_Scheduler::reschedule();
$first                = OctoberMI_Blog_Scheduler::next_run();
$GLOBALS['scheduled'] = 0;
OctoberMI_Blog_Scheduler::reschedule();
OctoberMI_Blog_Scheduler::reschedule();
check( 'saving the brief does not re-trigger the prompt run',
	OctoberMI_Blog_Scheduler::next_run(), $first );
check( 'and creates no second event', $GLOBALS['scheduled'], 0 );

// One post written by hand is enough: somebody who has seen what it produces
// does not need the demonstration, so the next schedule is an ordinary one.
$GLOBALS['cron']    = null;
$GLOBALS['written'] = 1;
OctoberMI_Blog_Scheduler::reschedule();
check( 'a single post already written puts it back on the cadence',
	abs( OctoberMI_Blog_Scheduler::next_run() - ( time() + 604800 ) ) <= 2, true );
$GLOBALS['written'] = 3;

echo "\nswitching off still clears\n";

pending( time() + 86400 );
$GLOBALS['brief'] = array( 'autopilot' => false, 'cadence' => 'weekly' );
OctoberMI_Blog_Scheduler::reschedule();
check( 'autopilot off leaves nothing scheduled',
	OctoberMI_Blog_Scheduler::next_run(), 0 );

pending( time() + 86400 );
$GLOBALS['brief']     = array( 'autopilot' => true, 'cadence' => 'weekly' );
$GLOBALS['module_on'] = false;
OctoberMI_Blog_Scheduler::reschedule();
check( 'and so does the capability being switched off',
	OctoberMI_Blog_Scheduler::next_run(), 0 );
$GLOBALS['module_on'] = true;

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
