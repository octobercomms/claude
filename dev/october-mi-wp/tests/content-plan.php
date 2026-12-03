<?php
/**
 * The content plan's bookkeeping: which row became which post.
 *
 *   php tests/content-plan.php
 *
 * claim_next() marks a topic "used" before the article exists, so two runs
 * cannot write the same post. Everything here guards the consequences of that
 * choice, because every one of them has already been seen on a live plan:
 *
 *   a row reading "Written" with no post behind it, because the run that
 *     claimed it failed (release);
 *   a row reading "Written" with no way to reach the post, because nothing
 *     recorded which post it was (mark_written);
 *   a row stranded in that state with no cure short of clearing the whole
 *     plan (requeue).
 *
 * The last assertion is the odd one out: it reads the generate job itself and
 * checks the call is made, and made after the post exists. A recording method
 * that is never called is indistinguishable from the bug it was written for.
 */

define( 'ABSPATH', __DIR__ );

// Minimal WordPress surface: the options API and one sanitiser.
$GLOBALS['opts'] = array();
function get_option( $k, $d = false )          { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
function update_option( $k, $v, $a = null )    { $GLOBALS['opts'][ $k ] = $v; return true; }
function delete_option( $k )                   { unset( $GLOBALS['opts'][ $k ] ); return true; }
function sanitize_text_field( $s )             { return trim( strip_tags( (string) $s ) ); }

require_once __DIR__ . '/../modules/blog/class-octobermi-planner.php';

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

/** Seed the plan directly, as the planner job would have left it. */
function seed( array $rows ) {
	$GLOBALS['opts'][ OctoberMI_Blog_Planner::OPTION ] = $rows;
}
function row( $title, $angle = '', $status = 'queued' ) {
	return array( 'title' => $title, 'angle' => $angle, 'cluster' => 'c', 'status' => $status, 'created' => 1 );
}
function plan() {
	return OctoberMI_Blog_Planner::all();
}

echo "claiming a topic\n";

seed( array( row( 'Specifying oak for a wet room' ), row( 'Lead times that hold' ) ) );
$topic = OctoberMI_Blog_Planner::claim_next();
check( 'the first queued topic is handed out', $topic, 'Specifying oak for a wet room' );
check( 'and marked used so a second run cannot take it', plan()[0]['status'], 'used' );
check( 'the second row is untouched', plan()[1]['status'], 'queued' );
check( 'and is what the next claim returns', OctoberMI_Blog_Planner::claim_next(), 'Lead times that hold' );
check( 'a dry plan hands out nothing', OctoberMI_Blog_Planner::claim_next(), '' );

echo "\nrecording the post the topic became\n";

seed( array( row( 'Specifying oak', 'for a wet room' ) ) );
$topic = OctoberMI_Blog_Planner::claim_next();
check( 'the angle is carried into the topic string', $topic, 'Specifying oak — for a wet room' );
check( 'the post is recorded against the row', OctoberMI_Blog_Planner::mark_written( $topic, 412 ), true );
check( 'with the id the row needs to link to it', plan()[0]['post_id'], 412 );
check( 'and a timestamp', is_int( plan()[0]['written'] ), true );

// The row the RUN claimed, not merely a row whose title matches. The claimed
// row here is the second of two identical titles, so a scan that ignores
// status picks the wrong one — and recording against a queued row points the
// plan at a post that row did not produce, while leaving the real one blank.
seed( array( row( 'Oak' ), row( 'Oak', '', 'used' ) ) );
OctoberMI_Blog_Planner::mark_written( 'Oak', 77 );
check( 'the claimed row is the one updated', isset( plan()[1]['post_id'] ) ? plan()[1]['post_id'] : null, 77 );
check( 'the queued row with the same title is left alone', isset( plan()[0]['post_id'] ), false );

seed( array( row( 'Oak' ) ) );
check( 'a topic with no claimed row records nothing',
	OctoberMI_Blog_Planner::mark_written( 'Oak', 9 ), false );
check( 'and the row is not quietly marked used', plan()[0]['status'], 'queued' );

seed( array( row( 'Oak', '', 'used' ) ) );
check( 'a post id of zero is refused rather than stored',
	OctoberMI_Blog_Planner::mark_written( 'Oak', 0 ), false );
check( 'an empty topic matches nothing',
	OctoberMI_Blog_Planner::mark_written( '', 5 ), false );

echo "\nputting a topic back\n";

seed( array( row( 'Oak', '', 'used' ) ) );
$GLOBALS['opts'][ OctoberMI_Blog_Planner::OPTION ][0]['post_id'] = 300;
check( 'release puts the topic back in the queue',
	OctoberMI_Blog_Planner::release( 'Oak' ), true );
check( 'and it is queued again', plan()[0]['status'], 'queued' );
// A released row that kept its post_id would link a queued topic to a post
// that was never written — the original fault wearing a different label.
check( 'with no post id left pointing at nothing', isset( plan()[0]['post_id'] ), false );
check( 'and it is claimable again', OctoberMI_Blog_Planner::claim_next(), 'Oak' );

seed( array( row( 'A', '', 'used' ), row( 'B', '', 'used' ) ) );
check( 'a stranded row can be requeued by position',
	OctoberMI_Blog_Planner::requeue( 1 ), true );
check( 'the right one', plan()[1]['status'], 'queued' );
check( 'and only that one', plan()[0]['status'], 'used' );
check( 'a position that does not exist changes nothing',
	OctoberMI_Blog_Planner::requeue( 9 ), false );

echo "\nqueued()\n";

seed( array( row( 'A' ), row( 'B', '', 'used' ), row( 'C' ) ) );
check( 'counts only what is still to be written', count( OctoberMI_Blog_Planner::queued() ), 2 );
check( 'in plan order', OctoberMI_Blog_Planner::queued()[0]['title'], 'A' );

echo "\nwhen each queued topic is expected\n";

$week = 7 * 86400;
seed( array( row( 'A' ), row( 'B', '', 'used' ), row( 'C' ), row( 'D' ) ) );
$soon  = time() + 3600;
$dates = OctoberMI_Blog_Planner::projected_dates( $soon, $week );
check( 'only queued rows get a date', array_keys( $dates ), array( 0, 2, 3 ) );
check( 'the first is the next run itself', $dates[0], $soon );
// Counted by position in the QUEUE, not by position in the plan: row 2 is the
// second topic still to be written, so it is one cadence out, not two. Index
// arithmetic here would quietly add a fortnight to every date after a
// written row.
check( 'the second is one cadence later', $dates[2], $soon + $week );
check( 'the third is two', $dates[3], $soon + ( 2 * $week ) );

// Cron that has not fired yet. Dating the first topics in the past would read
// as a failing engine rather than one waiting for a visitor.
$dates = OctoberMI_Blog_Planner::projected_dates( time() - ( 3 * $week ), $week );
check( 'an overdue run is projected from now, not from the past',
	$dates[0] >= time() - 2, true );
check( 'and the rest still step forward', $dates[2] - $dates[0], $week );

check( 'nothing scheduled means no dates',
	OctoberMI_Blog_Planner::projected_dates( 0, $week ), array() );
check( 'and neither does a cadence of nothing',
	OctoberMI_Blog_Planner::projected_dates( $soon, 0 ), array() );

seed( array( row( 'A', '', 'used' ) ) );
check( 'a fully written plan has no dates to give',
	OctoberMI_Blog_Planner::projected_dates( $soon, $week ), array() );

echo "\nthe generate job actually records it\n";

$job = file_get_contents( __DIR__ . '/../modules/blog/class-octobermi-blog.php' );
$made = strpos( $job, 'OctoberMI_Blog_Publisher::create_from_generated' );
$mark = strpos( $job, 'OctoberMI_Blog_Planner::mark_written' );
$ret  = strpos( $job, "'post_id' => (int) \$post_id" );
check( 'the generate job records the post against the plan', false !== $mark, true );
check( 'after the post exists', false !== $mark && false !== $made && $mark > $made, true );
check( 'and before the job returns', false !== $mark && false !== $ret && $mark < $ret, true );

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
