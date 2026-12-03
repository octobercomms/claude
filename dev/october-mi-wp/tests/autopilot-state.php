<?php
/**
 * What the screen is allowed to claim about an unattended system.
 *
 *   php tests/autopilot-state.php
 *
 * Scheduler::run() returns early, writing only to the log, when the module is
 * off, when generation is blocked, or when the site has never been learned.
 * The screen knew none of that. It read the autopilot checkbox and the next
 * cron timestamp and printed "Autopilot is on. Next run in 6 days" — the same
 * sentence, every week, for a site that had reached its cost cap in January
 * and would publish nothing until the following year.
 *
 * So these assertions are about ORDERING: which of several true things the
 * operator is told first. Every case below is a state the code can reach, and
 * the precedence between them is the design. A reading that is merely
 * accurate is no use; "autopilot is on" was accurate the whole time.
 *
 * The last group guards the other half of the same fault. human_time_diff()
 * reports an absolute difference, so "in 3 weeks" was also what three weeks
 * LATE looked like. The one forward-looking fact on the page was unsigned,
 * and unsigned it read as the reassuring one.
 */

define( 'ABSPATH', __DIR__ );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'MINUTE_IN_SECONDS', 60 );
define( 'WEEK_IN_SECONDS', 604800 );
date_default_timezone_set( 'UTC' );
if ( ! function_exists( 'wp_date' ) ) {
	function wp_date( $f, $ts = null ) { return date( $f, null === $ts ? time() : (int) $ts ); }
}
if ( ! function_exists( '__' ) ) {
	function __( $s, $d = null ) { return $s; }
}
// Faithful in the one respect under test: WordPress takes the absolute
// difference (wp-includes/formatting.php, `$diff = (int) abs( $to - $from )`).
if ( ! function_exists( 'human_time_diff' ) ) {
	function human_time_diff( $from, $to = 0 ) {
		if ( empty( $to ) ) { $to = time(); }
		$diff = (int) abs( $to - $from );
		if ( $diff < 3600 )  { return max( 1, (int) round( $diff / 60 ) ) . ' mins'; }
		if ( $diff < 86400 ) { return max( 1, (int) round( $diff / 3600 ) ) . ' hours'; }
		return max( 1, (int) round( $diff / 86400 ) ) . ' days';
	}
}

require_once __DIR__ . '/../includes/class-octobermi-modules.php';
require_once __DIR__ . '/../modules/blog/class-octobermi-blog.php';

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

define( 'NOW', 1800000000 );
define( 'WEEK', 604800 );

/** A fully healthy, producing system. Each test below spoils one thing. */
function healthy( array $over = array() ) {
	return array_merge( array(
		'engine'     => true,
		'learned'    => true,
		'planned'    => true,
		'autopilot'  => true,
		'module_on'  => true,
		'blocker'    => '',
		'next'       => NOW + ( 6 * 86400 ),
		'written'    => 4,
		'job_status' => 'done',
		'job_error'  => '',
		'job_at'     => NOW - 86400,
		'now'        => NOW,
	), $over );
}
function code( array $over = array() ) {
	return OctoberMI_Blog_Module::decide_state( healthy( $over ) )['code'];
}

echo "the healthy case\n";

check( 'a producing system reads as running', code(), 'running' );
check( 'and says how many posts exist',
	OctoberMI_Blog_Module::decide_state( healthy() )['written'], 4 );

echo "\nsetup outranks everything\n";

check( 'no engine', code( array( 'engine' => false ) ), 'setup' );
check( 'site never learned', code( array( 'learned' => false ) ), 'setup' );
// Setup first even when the switch is on and a run is scheduled: a scheduled
// run that cron will skip is not news the operator can act on, and the three
// steps are.
check( 'and it wins over an apparently working schedule',
	code( array( 'learned' => false, 'autopilot' => true, 'next' => NOW + 600 ) ), 'setup' );
$steps = OctoberMI_Blog_Module::decide_state( healthy( array(
	'engine' => true, 'learned' => false, 'planned' => false, 'autopilot' => true,
) ) )['steps'];
check( 'the checklist reports the engine done', $steps['engine'], true );
check( 'the learning not done', $steps['learned'], false );
check( 'the plan not done', $steps['planned'], false );
check( 'and the switch already on', $steps['switched'], true );

echo "\noff is a decision, not a fault\n";

check( 'the switch off reads as off', code( array( 'autopilot' => false ) ), 'off' );
// Said before any blocker: clearing the blocker would not start anything while
// the switch is off, so leading with the cost cap would send someone to
// Settings to fix the wrong thing.
check( 'and is said before a cost cap',
	code( array( 'autopilot' => false, 'blocker' => 'Monthly cost cap reached' ) ), 'off' );
check( 'and before an unscheduled cron',
	code( array( 'autopilot' => false, 'next' => 0 ) ), 'off' );

echo "\nblocked: the next run will be skipped\n";

check( 'the capability switched off in Settings',
	code( array( 'module_on' => false ) ), 'blocked' );
check( 'and is named as such',
	OctoberMI_Blog_Module::decide_state( healthy( array( 'module_on' => false ) ) )['blocker'],
	'The Blog Autopilot capability is switched off in Settings.' );
check( 'a cost cap', code( array( 'blocker' => 'Monthly cost cap reached' ) ), 'blocked' );
check( 'the reason is carried through verbatim',
	OctoberMI_Blog_Module::decide_state( healthy( array( 'blocker' => 'Monthly cost cap reached' ) ) )['blocker'],
	'Monthly cost cap reached' );
// A condition that stops the NEXT run outranks a past failure the engine has
// already recovered from by putting the topic back in the plan.
check( 'and outranks a failed last run',
	code( array( 'blocker' => 'capped', 'job_status' => 'error' ) ), 'blocked' );
check( 'and an overdue one',
	code( array( 'blocker' => 'capped', 'next' => NOW - ( 3 * WEEK ) ) ), 'blocked' );

echo "\nunscheduled: nothing will fire at all\n";

check( 'on, but no cron event exists', code( array( 'next' => 0 ) ), 'unscheduled' );
check( 'and that outranks a failed last run',
	code( array( 'next' => 0, 'job_status' => 'error' ) ), 'unscheduled' );

echo "\noverdue, with drift tolerated\n";

check( 'thirteen hours late is overdue', code( array( 'next' => NOW - ( 13 * 3600 ) ) ), 'overdue' );
check( 'and how late is reported',
	OctoberMI_Blog_Module::decide_state( healthy( array( 'next' => NOW - ( 13 * 3600 ) ) ) )['late'],
	13 * 3600 );
// WP-Cron fires on site requests, so a few hours of silence on a quiet
// weekend is normal. Reporting that as a fault would cry wolf weekly and the
// warning would stop meaning anything.
check( 'eleven hours late is drift, not a fault',
	code( array( 'next' => NOW - ( 11 * 3600 ) ) ), 'running' );
check( 'exactly the tolerance is still drift',
	code( array( 'next' => NOW - ( 12 * 3600 ) ) ), 'running' );
check( 'one second past it is not',
	code( array( 'next' => NOW - ( 12 * 3600 ) - 1 ) ), 'overdue' );
check( 'and overdue outranks a failed last run',
	code( array( 'next' => NOW - ( 3 * WEEK ), 'job_status' => 'error' ) ), 'overdue' );

echo "\nthe last run failed\n";

$f = OctoberMI_Blog_Module::decide_state( healthy( array(
	'job_status' => 'error',
	'job_error'  => 'The model did not return a usable article.',
	'job_at'     => NOW - ( 2 * 86400 ),
) ) );
check( 'a failed job is reported', $f['code'], 'failed' );
check( 'with the reason', $f['error'], 'The model did not return a usable article.' );
check( 'and when', $f['failed_at'], NOW - ( 2 * 86400 ) );
// Carried so the stop alert can tell a scheduled failure from one somebody
// started by hand and watched fail. Without it, pressing "Write one now" on a
// bad key would email about autopilot having stopped when it has not.
check( 'and whether it was a scheduled run or a manual one',
	OctoberMI_Blog_Module::decide_state( healthy( array(
		'job_status' => 'error',
		'job_source' => 'schedule',
	) ) )['source'], 'schedule' );
check( 'a manual run reports no source',
	OctoberMI_Blog_Module::decide_state( healthy( array(
		'job_status' => 'error',
	) ) )['source'], '' );
check( 'a job still running is not a failure',
	code( array( 'job_status' => 'running' ) ), 'running' );

echo "\nnothing produced yet\n";

check( 'on and scheduled, with no posts', code( array( 'written' => 0 ) ), 'first_run' );
check( 'one post is enough to be running', code( array( 'written' => 1 ) ), 'running' );
// A failure outranks first_run: told only "the first post is due Tuesday",
// someone whose first attempt already broke would wait a week for a second
// one that fails the same way.
check( 'but a failure is told before it',
	code( array( 'written' => 0, 'job_status' => 'error' ) ), 'failed' );

echo "\nis it late, or is it soon?\n";

$soon = OctoberMI_Blog_Module::when_label( NOW + ( 3 * WEEK ), NOW );
$late = OctoberMI_Blog_Module::when_label( NOW - ( 3 * WEEK ), NOW );
check( 'a run three weeks away', $soon, 'in 21 days' );
check( 'a run three weeks late', $late, '21 days overdue' );
// The whole point. These were the same four words.
check( 'and the two cannot be confused', $soon === $late, false );
check( 'within the minute it is imminent',
	OctoberMI_Blog_Module::when_label( NOW + 20, NOW ), 'any moment' );
check( 'and twenty seconds late is also imminent, not overdue',
	OctoberMI_Blog_Module::when_label( NOW - 20, NOW ), 'any moment' );
check( 'nothing scheduled describes nothing',
	OctoberMI_Blog_Module::when_label( 0, NOW ), '' );

echo "\nis a post actually coming?\n";

// The single definition behind both the header stat and the table's dates.
// They used to be worked out separately, which is how the card could say
// "cannot write" while the stat beside it promised a date next Wednesday.
check( 'running',     OctoberMI_Blog_Module::expects_post( 'running' ), true );
check( 'first run',   OctoberMI_Blog_Module::expects_post( 'first_run' ), true );
check( 'failed, because it retries on the cadence',
	OctoberMI_Blog_Module::expects_post( 'failed' ), true );
check( 'overdue, because cron fires it on the next visit',
	OctoberMI_Blog_Module::expects_post( 'overdue' ), true );
// Each of these leaves a live cron timestamp lying about. Printing it is the
// promise the old screen made and did not keep.
check( 'off',         OctoberMI_Blog_Module::expects_post( 'off' ), false );
check( 'blocked',     OctoberMI_Blog_Module::expects_post( 'blocked' ), false );
check( 'unscheduled', OctoberMI_Blog_Module::expects_post( 'unscheduled' ), false );
check( 'setup',       OctoberMI_Blog_Module::expects_post( 'setup' ), false );

echo "\nis it happening now, or is it a date?\n";

// The first run on a new site is scheduled two minutes out, so the screen has
// to stop printing a date for it. "The first post is due ~ Thu 4 Dec", shown
// while the post is being written, is how a working system reads as a wait.
check( 'two minutes away is now',
	OctoberMI_Blog_Module::imminent( array( 'next' => NOW + 120, 'now' => NOW ) ), true );
check( 'so is a run cron has not got to yet',
	OctoberMI_Blog_Module::imminent( array( 'next' => NOW - 300, 'now' => NOW ) ), true );
check( 'an hour away is the edge, and still now',
	OctoberMI_Blog_Module::imminent( array( 'next' => NOW + 3600, 'now' => NOW ) ), true );
check( 'beyond the hour it is a date again',
	OctoberMI_Blog_Module::imminent( array( 'next' => NOW + 3601, 'now' => NOW ) ), false );
check( 'next week is a date',
	OctoberMI_Blog_Module::imminent( array( 'next' => NOW + 604800, 'now' => NOW ) ), false );
// Nothing scheduled is not "now": off and blocked states carry next = 0, and
// saying a post is being written for them is the old lie in a new place.
check( 'nothing scheduled is never now',
	OctoberMI_Blog_Module::imminent( array( 'next' => 0, 'now' => NOW ) ), false );

// decide_state carries the clock out so the caller measures against the same
// one the decision used, rather than calling time() a second later.
check( 'the state carries the clock it decided on',
	OctoberMI_Blog_Module::decide_state( healthy() )['now'], NOW );

echo "\ndates at the precision they deserve\n";

$mon = mktime( 9, 0, 0, 12, 7, 2026 );   // Monday 7 December 2026
check( 'a date inside the window keeps its weekday',
	OctoberMI_Blog_Module::projected_label( $mon, $mon - 86400 ), '~ Mon 7 Dec' );
// Beyond about two months a single slipped run moves every later date, so
// naming a weekday would be precision the arithmetic cannot support.
check( 'a date beyond it drops to the month',
	OctoberMI_Blog_Module::projected_label( $mon + ( 30 * 604800 ), $mon ), '~ Jul 2027' );
check( 'eight weeks out is still inside',
	OctoberMI_Blog_Module::projected_label( $mon + ( 8 * 604800 ), $mon ), '~ Mon 1 Feb' );
check( 'nine is not',
	OctoberMI_Blog_Module::projected_label( $mon + ( 9 * 604800 ), $mon ), '~ Feb 2027' );
// Never a time of day: WP-Cron fires on site requests, so an hour-precise
// projection is a lie anyone can measure.
check( 'and never a time of day',
	false === strpos( OctoberMI_Blog_Module::projected_label( $mon, $mon - 86400 ), ':' ), true );
check( 'nothing scheduled gets no date at all',
	OctoberMI_Blog_Module::projected_label( 0, $mon ), '' );

echo "\none vocabulary end to end\n";

// The plan said Queued/Written; the post list said Draft (review)/Published.
// Neither reached from one end to the other, which is why "one says written
// but where?" was a fair question.
check( 'planned',   OctoberMI_Blog_Module::stage_label( 'planned' ), 'Planned' );
check( 'next up',   OctoberMI_Blog_Module::stage_label( 'next' ), 'Next up' );
check( 'writing',   OctoberMI_Blog_Module::stage_label( 'writing' ), 'Writing now' );
check( 'in review', OctoberMI_Blog_Module::stage_label( 'review' ), 'In review' );
check( 'published', OctoberMI_Blog_Module::stage_label( 'published' ), 'Published' );
// The word that described our bookkeeping while being read as a statement
// about the blog: a topic is marked used BEFORE the article exists.
check( 'and "Written" is gone from the vocabulary',
	in_array( 'Written', array_map( array( 'OctoberMI_Blog_Module', 'stage_label' ),
		array( 'planned', 'next', 'writing', 'review', 'scheduled', 'published', 'missing' ) ), true ),
	false );

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
