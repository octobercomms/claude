<?php
/**
 * Where a post gets filed, and when the screen is allowed to ask for a new
 * category.
 *
 *   php tests/categories.php
 *
 * The module writes a post a week and never creates a category. That is the
 * design, not an omission: taxonomy shows in URLs, in menus, in the archive
 * and to Google, and an autopilot inventing terms weekly makes a mess nobody
 * is watching for. Two consequences had to be handled without breaking it.
 *
 * A site with no categories at all files everything under Uncategorized. So
 * category_proposal() offers the content plan's own clusters, once, and the
 * assertion that matters most here is the one that proves it offers NOTHING to
 * a site that already has a scheme. A proposal engine pointed at a working
 * taxonomy finds something to suggest every time it runs, somebody approves
 * one in a hurry, and a year later the archive holds eleven categories with
 * two posts each.
 *
 * An established site may genuinely be missing one. The only evidence allowed
 * is a post that was written, offered every category the site has, and matched
 * none: category_gap() counts those and stays quiet below the threshold. A
 * model asked "what categories is this site missing?" answers every time it is
 * asked, whether or not anything is missing, which is why nothing here asks it.
 */

define( 'ABSPATH', __DIR__ );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'MINUTE_IN_SECONDS', 60 );
define( 'DAY_IN_SECONDS', 86400 );
define( 'WEEK_IN_SECONDS', 604800 );
date_default_timezone_set( 'UTC' );

if ( ! function_exists( '__' ) ) {
	function __( $s, $d = null ) { return $s; }
}
if ( ! function_exists( 'wp_date' ) ) {
	function wp_date( $f, $ts = null ) { return date( $f, null === $ts ? time() : (int) $ts ); }
}
if ( ! function_exists( 'human_time_diff' ) ) {
	function human_time_diff( $from, $to = 0 ) { return '1 day'; }
}

// ── the WordPress surface these methods actually touch ─────────────────────
$GLOBALS['opts']  = array();
$GLOBALS['terms'] = array();   // lowercased category name => term id
$GLOBALS['posts'] = array();   // post id => array( 'title' => …, 'status' => … )

function get_option( $k, $d = false )       { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; return true; }
function delete_option( $k )                { unset( $GLOBALS['opts'][ $k ] ); return true; }
function sanitize_text_field( $s )          { return trim( strip_tags( (string) $s ) ); }

function get_term_by( $field, $value, $tax ) {
	$key = strtolower( trim( (string) $value ) );
	return isset( $GLOBALS['terms'][ $key ] )
		? (object) array( 'term_id' => (int) $GLOBALS['terms'][ $key ], 'name' => (string) $value )
		: false;
}
function get_post_status( $id ) {
	$id = (int) $id;
	return isset( $GLOBALS['posts'][ $id ] ) ? $GLOBALS['posts'][ $id ]['status'] : false;
}
function get_the_title( $id ) {
	$id = (int) $id;
	return isset( $GLOBALS['posts'][ $id ] ) ? $GLOBALS['posts'][ $id ]['title'] : '';
}
function wp_list_pluck( $list, $field ) {
	$out = array();
	foreach ( (array) $list as $row ) {
		$out[] = isset( $row[ $field ] ) ? $row[ $field ] : null;
	}
	return $out;
}

/**
 * The writer, stubbed to the one method the proposal reads.
 *
 * category_names() is the site's own list with the default term removed, so
 * an empty return is "this site has no categories of its own" — the same
 * signal the writer gives the model when it asks it to choose one.
 */
class OctoberMI_Blog_Writer {
	public static function category_names() { return $GLOBALS['own_categories']; }
}
$GLOBALS['own_categories'] = array();

require_once __DIR__ . '/../includes/class-octobermi-modules.php';
require_once __DIR__ . '/../modules/blog/class-octobermi-planner.php';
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

/** Seed the content plan as the planner job would have left it. */
function seed_plan( array $rows ) {
	$GLOBALS['opts'][ OctoberMI_Blog_Planner::OPTION ] = $rows;
}
function topic( $title, $cluster, $post_id = 0 ) {
	return array(
		'title'   => $title,
		'angle'   => '',
		'cluster' => $cluster,
		'status'  => $post_id ? 'written' : 'queued',
		'post_id' => $post_id,
		'created' => 1,
	);
}
/**
 * Categories the site already has, beyond the default term.
 *
 * Each gets a term id, because the publisher reads term_id off whatever
 * get_term_by() hands back and a stub without one passes the lookup and then
 * files the post under term 0.
 */
function site_has( array $names ) {
	$GLOBALS['own_categories'] = $names;
	$GLOBALS['terms']          = array();
	$GLOBALS['term_ids']       = array();
	$id                        = 7;
	foreach ( $names as $n ) {
		$GLOBALS['terms'][ strtolower( $n ) ] = $id;
		$GLOBALS['term_ids'][ $id ]           = $n;
		$id++;
	}
}
/** A published post the misses can point at. */
function post( $id, $title ) {
	$GLOBALS['posts'][ (int) $id ] = array( 'title' => $title, 'status' => 'publish' );
}
function reset_all() {
	$GLOBALS['opts']  = array();
	$GLOBALS['posts'] = array();
	site_has( array() );
}
/**
 * A site with a scheme of its own, which is the only kind that can record a
 * miss. "Journal" is deliberately not one of the pillars tested below, so the
 * suggestion logic is never reading this.
 */
function established() {
	site_has( array( 'Journal' ) );
}

reset_all();

echo "the plan's clusters are the category scheme\n";

// The planner already asks for "~12 topics organised into 3-4 clusters" and
// stores the cluster on every row. Those clusters ARE the categories; they
// were being stored as a label and never used. Deriving the proposal from
// them is what stops two prompts about the same site disagreeing.
seed_plan( array(
	topic( 'Specifying oak for a wet room', 'Materials' ),
	topic( 'Lead times that hold', 'Procurement' ),
	topic( 'Choosing a tiler', 'Materials' ),
	topic( 'What a survey costs', 'Fees' ),
) );
check( 'each cluster once, in the order the plan introduces it',
	OctoberMI_Blog_Planner::clusters(), array( 'Materials', 'Procurement', 'Fees' ) );

// The model writes the cluster name freehand on every topping-up run, so
// "Materials" and "materials" arrive in the same plan. Two categories
// differing by a capital letter is the mess this is here to prevent.
seed_plan( array(
	topic( 'A', 'Materials' ),
	topic( 'B', 'materials' ),
	topic( 'C', ' MATERIALS ' ),
) );
check( 'a difference of case or spacing is the same cluster',
	OctoberMI_Blog_Planner::clusters(), array( 'Materials' ) );

seed_plan( array( topic( 'A', '' ), topic( 'B', '   ' ), topic( 'C', 'Fees' ) ) );
check( 'a row with no cluster contributes none',
	OctoberMI_Blog_Planner::clusters(), array( 'Fees' ) );

seed_plan( array() );
check( 'an unplanned site has no clusters', OctoberMI_Blog_Planner::clusters(), array() );

echo "\nwhich cluster a published post came from\n";

seed_plan( array( topic( 'A', 'Materials', 0 ), topic( 'B', 'Fees', 41 ) ) );
check( 'the row that claimed the post names its pillar',
	OctoberMI_Blog_Planner::cluster_for_post( 41 ), 'Fees' );
check( 'a post the plan does not know is not guessed at',
	OctoberMI_Blog_Planner::cluster_for_post( 999 ), '' );
check( 'and nor is a post id of zero',
	OctoberMI_Blog_Planner::cluster_for_post( 0 ), '' );

echo "\nwhat is proposed at setup\n";

reset_all();
seed_plan( array(
	topic( 'A', 'Materials' ),
	topic( 'B', 'Procurement' ),
	topic( 'C', 'Fees' ),
) );
check( 'a site with no categories is offered the plan\'s pillars',
	OctoberMI_Blog_Module::category_proposal(), array( 'Materials', 'Procurement', 'Fees' ) );

// This is the assertion the whole design rests on. An established site keeps
// the scheme it has, and the only route to a new category there is a gap the
// content has proved.
site_has( array( 'Targeting Clients', 'Brand Awareness' ) );
check( 'a site that already has a scheme is offered nothing at all',
	OctoberMI_Blog_Module::category_proposal(), array() );

// One category of its own is still a scheme. Nothing about having few
// categories means the site wants more.
site_has( array( 'Journal' ) );
check( 'one category counts as a scheme',
	OctoberMI_Blog_Module::category_proposal(), array() );

// A blank site whose plan names something that exists as a term anyway: the
// default category, or a term with no posts that category_names() filters out.
$GLOBALS['own_categories']        = array();
$GLOBALS['terms']['procurement']  = 99;
check( 'a cluster that already exists as a term is not offered again',
	OctoberMI_Blog_Module::category_proposal(), array( 'Materials', 'Fees' ) );

reset_all();
$many = array();
for ( $i = 1; $i <= 14; $i++ ) {
	$many[] = topic( 'T' . $i, 'Cluster ' . $i );
}
seed_plan( $many );
check( 'a plan with fourteen pillars is capped at eight',
	count( OctoberMI_Blog_Module::category_proposal() ), 8 );

seed_plan( array() );
check( 'and a site with no plan yet is offered nothing',
	OctoberMI_Blog_Module::category_proposal(), array() );

echo "\nrecording a post that no category fitted\n";

reset_all();
established();
seed_plan( array( topic( 'Referral pipeline drying up', 'Targeting Clients', 11 ) ) );
post( 11, 'Referral pipeline drying up' );
OctoberMI_Blog_Module::record_category_miss( 11 );
$misses = OctoberMI_Blog_Module::category_misses();
check( 'one miss is recorded', count( $misses ), 1 );
check( 'with the post it was', $misses[0]['post_id'], 11 );
check( 'its title', $misses[0]['title'], 'Referral pipeline drying up' );
check( 'and the pillar it was planned under, which is the suggestion later',
	$misses[0]['cluster'], 'Targeting Clients' );

// Regenerating a post calls the publisher again. The same article failing
// twice is one gap, not two, and counting it twice would reach the threshold
// on a single post.
OctoberMI_Blog_Module::record_category_miss( 11 );
OctoberMI_Blog_Module::record_category_miss( 11 );
check( 'the same post recorded again is still one piece of evidence',
	count( OctoberMI_Blog_Module::category_misses() ), 1 );

OctoberMI_Blog_Module::record_category_miss( 0 );
check( 'and a post id of zero is not evidence of anything',
	count( OctoberMI_Blog_Module::category_misses() ), 1 );

// The blank site is the one case where a post landing in Uncategorized is
// not evidence of a missing category: there was nothing to choose from, the
// writer was offered no list, and category_proposal() is already handling
// that site. Without this, four posts on a new site reach the threshold and
// the screen shows a proposal and a proved gap at the same time, both naming
// the same clusters.
reset_all();
seed_plan( array( topic( 'A', 'Materials' ) ) );
post( 51, 'First post on a blank site' );
OctoberMI_Blog_Module::record_category_miss( 51 );
check( 'a site with no categories records no miss at all',
	OctoberMI_Blog_Module::category_misses(), array() );
check( 'so the proposal has the blank site to itself',
	OctoberMI_Blog_Module::category_proposal(), array( 'Materials' ) );
check( 'and nothing proves a gap there', OctoberMI_Blog_Module::category_gap(), null );

// Once it has a scheme, the same post is evidence again.
reset_all();
established();
post( 11, 'Referral pipeline drying up' );
OctoberMI_Blog_Module::record_category_miss( 11 );
post( 12, 'Fee transparency' );

// A post deleted since proves nothing, and its title in a list of "these
// found no home" sends somebody looking for an article that is not there.
post( 12, 'Fee transparency' );
OctoberMI_Blog_Module::record_category_miss( 12 );
check( 'two posts, two misses', count( OctoberMI_Blog_Module::category_misses() ), 2 );
unset( $GLOBALS['posts'][12] );
check( 'a post deleted since drops out of the record',
	count( OctoberMI_Blog_Module::category_misses() ), 1 );

reset_all();
established();
for ( $i = 1; $i <= 18; $i++ ) {
	post( $i, 'Post ' . $i );
	OctoberMI_Blog_Module::record_category_miss( $i );
}
$kept = OctoberMI_Blog_Module::category_misses();
check( 'the record is capped', count( $kept ), OctoberMI_Blog_Module::MISSES_KEPT );
check( 'and it is the recent ones that are kept', $kept[0]['post_id'], 7 );
check( 'through to the newest', $kept[ count( $kept ) - 1 ]['post_id'], 18 );

OctoberMI_Blog_Module::clear_category_misses();
check( 'clearing empties it', OctoberMI_Blog_Module::category_misses(), array() );

echo "\nthe gap the content has proved\n";

reset_all();
established();
seed_plan( array(
	topic( 'A', 'Fee Transparency', 21 ),
	topic( 'B', 'Fee Transparency', 22 ),
	topic( 'C', 'Fee Transparency', 23 ),
	topic( 'D', 'Procurement', 24 ),
) );
foreach ( array( 21 => 'A', 22 => 'B', 23 => 'C', 24 => 'D' ) as $id => $t ) {
	post( $id, $t );
}

OctoberMI_Blog_Module::record_category_miss( 21 );
check( 'one post with nowhere to go says nothing',
	OctoberMI_Blog_Module::category_gap(), null );
OctoberMI_Blog_Module::record_category_miss( 22 );
OctoberMI_Blog_Module::record_category_miss( 23 );
check( 'and nor do three',
	OctoberMI_Blog_Module::category_gap(), null );

OctoberMI_Blog_Module::record_category_miss( 24 );
$gap = OctoberMI_Blog_Module::category_gap();
check( 'the fourth is what makes it a pattern', is_array( $gap ), true );
check( 'it counts the posts', $gap['count'], 4 );
check( 'names them, so the claim can be checked against real articles',
	$gap['titles'], array( 'A', 'B', 'C', 'D' ) );
check( 'and suggests the pillar most of them were planned under',
	$gap['suggested'], 'Fee Transparency' );

// The suggestion is drawn from the plan. A pillar that is already a category
// is not what these posts were missing, so suggesting it would have somebody
// create a duplicate of a term they already have.
site_has( array( 'Journal', 'Fee Transparency' ) );
$gap = OctoberMI_Blog_Module::category_gap();
check( 'a pillar that already exists is not suggested',
	$gap['suggested'], 'Procurement' );
check( 'but the posts are still counted, because they still found no home',
	$gap['count'], 4 );

// Nothing to suggest is a blank field, not a guess. The count and the titles
// are the finding; the name is for somebody to type.
site_has( array( 'Journal', 'Fee Transparency', 'Procurement' ) );
check( 'with every pillar covered, no name is offered',
	OctoberMI_Blog_Module::category_gap()['suggested'], '' );

// Posts written by hand, outside the plan, have no pillar at all.
reset_all();
established();
seed_plan( array() );
for ( $i = 31; $i <= 34; $i++ ) {
	post( $i, 'Hand-written ' . $i );
	OctoberMI_Blog_Module::record_category_miss( $i );
}
$gap = OctoberMI_Blog_Module::category_gap();
check( 'posts with no pillar still prove the gap', $gap['count'], 4 );
check( 'they just cannot name it', $gap['suggested'], '' );

// Deleting the posts removes the evidence, which drops it back under the
// threshold rather than leaving the screen asking about articles that no
// longer exist.
unset( $GLOBALS['posts'][33], $GLOBALS['posts'][34] );
check( 'and deleting them takes the finding with them',
	OctoberMI_Blog_Module::category_gap(), null );

echo "\nsaying no to the proposal\n";

// The proposal shipped without a way out, which was the worse half of a
// mistake: the finding drawn from four real articles could be dismissed while
// the guess drawn from a plan could not. Nothing ever empties a proposal
// except creating a category, so a site that does not use them had a
// full-width card above the fold, a band telling it to set categories up
// first, and no primary button anywhere, for ever. The card also said
// "Offered once", which the code did not honour.
reset_all();
seed_plan( array( topic( 'A', 'Materials' ), topic( 'B', 'Fees' ) ) );
check( 'the proposal is open', OctoberMI_Blog_Module::category_proposal(),
	array( 'Materials', 'Fees' ) );

update_option( OctoberMI_Blog_Module::PROPOSAL_DECLINED_OPTION, time(), false );
check( 'and saying no closes it', OctoberMI_Blog_Module::category_proposal(), array() );

// Permanent, unlike the gap's snooze: "we do not use categories" is a
// decision about the site, not an observation that ages.
update_option( OctoberMI_Blog_Module::PROPOSAL_DECLINED_OPTION, time() - ( 400 * 86400 ), false );
check( 'and it stays closed a year later',
	OctoberMI_Blog_Module::category_proposal(), array() );

// Topping up the plan with new pillars does not reopen it either.
seed_plan( array( topic( 'A', 'Materials' ), topic( 'C', 'Planning' ), topic( 'D', 'Procurement' ) ) );
check( 'nor does a plan with new pillars reopen it',
	OctoberMI_Blog_Module::category_proposal(), array() );

// The way back is making one by hand, which moots the proposal anyway.
site_has( array( 'Journal' ) );
check( 'a category made by hand leaves nothing to propose',
	OctoberMI_Blog_Module::category_proposal(), array() );

echo "\n\"not a gap\" has to hold\n";

// Clearing the record was not an answer on its own. The evidence rebuilds
// itself from the next four posts, so a site filing unmatched posts under a
// general category on purpose would be asked the same question monthly, for
// ever. That is the nagging this feature was written to avoid.
reset_all();
established();
seed_plan( array() );
for ( $i = 61; $i <= 64; $i++ ) {
	post( $i, 'P' . $i );
	OctoberMI_Blog_Module::record_category_miss( $i );
}
check( 'the gap is open', OctoberMI_Blog_Module::category_gap()['count'], 4 );

// What the dismiss button does.
OctoberMI_Blog_Module::clear_category_misses();
update_option( OctoberMI_Blog_Module::GAP_SNOOZE_OPTION, time(), false );
for ( $i = 65; $i <= 70; $i++ ) {
	post( $i, 'P' . $i );
	OctoberMI_Blog_Module::record_category_miss( $i );
}
check( 'six more posts find no home and nothing is said',
	OctoberMI_Blog_Module::category_gap(), null );
check( 'though the evidence is still being collected',
	count( OctoberMI_Blog_Module::category_misses() ), 6 );

// Not permanent. Content drifts, and a gap still there in three months is
// worth raising again.
update_option( OctoberMI_Blog_Module::GAP_SNOOZE_OPTION, time() - ( 89 * 86400 ), false );
check( 'a dismissal from 89 days ago still holds',
	OctoberMI_Blog_Module::category_gap(), null );
update_option( OctoberMI_Blog_Module::GAP_SNOOZE_OPTION, time() - ( 91 * 86400 ), false );
check( 'from 91 days ago it does not',
	OctoberMI_Blog_Module::category_gap()['count'], 6 );

// And when it comes back it can say when it was last dismissed, because
// every miss behind it was recorded after that date: the record is cleared on
// dismissal and keeps accruing through the snooze. A question that returns
// unexplained reads as one that was never answered.
$then = time() - ( 91 * 86400 );
update_option( OctoberMI_Blog_Module::GAP_SNOOZE_OPTION, $then, false );
check( 'and it carries the date it was dismissed',
	OctoberMI_Blog_Module::category_gap()['dismissed'], $then );

OctoberMI_Blog_Module::clear_category_misses();
delete_option( OctoberMI_Blog_Module::GAP_SNOOZE_OPTION );
for ( $i = 81; $i <= 84; $i++ ) {
	post( $i, 'P' . $i );
	OctoberMI_Blog_Module::record_category_miss( $i );
}
check( 'a gap that was never dismissed says so with a zero',
	OctoberMI_Blog_Module::category_gap()['dismissed'], 0 );

echo "\ncreating one closes it\n";

// handle_categories() clears the record once a term is created. Without
// that, the next post lands in the new category and the screen goes on
// asking for the thing it has just been given.
reset_all();
established();
seed_plan( array( topic( 'A', 'Fees', 41 ) ) );
for ( $i = 41; $i <= 44; $i++ ) {
	post( $i, 'P' . $i );
	OctoberMI_Blog_Module::record_category_miss( $i );
}
check( 'the gap is open', OctoberMI_Blog_Module::category_gap()['count'], 4 );
OctoberMI_Blog_Module::clear_category_misses();
check( 'and creating a category closes it',
	OctoberMI_Blog_Module::category_gap(), null );

echo "\nthe publisher's own order of events\n";

/*
 * The assertions above call record_category_miss() directly, which is how the
 * fault below survived them. assign_category() applied the brief's Category
 * fallback FIRST and returned, so on any site that had set a fallback the
 * miss was never recorded and the gap could not be found. Those are the
 * established, well-run sites the gap exists for, and the brief's own help
 * text invites them to set one.
 *
 * So this runs the real method. A miss is a statement about the taxonomy —
 * the writer saw every category and none fitted — not about where the post
 * was eventually filed.
 */
function get_term( $id, $tax = '' ) {
	$id = (int) $id;
	return isset( $GLOBALS['term_ids'][ $id ] )
		? (object) array( 'term_id' => $id, 'name' => $GLOBALS['term_ids'][ $id ] )
		: false;
}
function is_wp_error( $t )                        { return false; }
function wp_set_post_terms( $post_id, $ids, $tax, $append ) {
	$GLOBALS['filed'][ (int) $post_id ] = array_map( 'intval', $ids );
	return $ids;
}
class OctoberMI_Log {
	public static function error( $a, $b, $c = array() ) {}
}
$GLOBALS['term_ids'] = array();
$GLOBALS['filed']    = array();

require_once __DIR__ . '/../modules/blog/class-octobermi-publisher.php';

/** Run the real assign_category() against one generated post. */
function file_post( $post_id, $returned_category, $fallback_id ) {
	$m = new ReflectionMethod( 'OctoberMI_Blog_Publisher', 'assign_category' );
	$m->setAccessible( true );
	$m->invoke( null, $post_id, array( 'category' => $returned_category ), array( 'default_category' => $fallback_id ) );
}

reset_all();
$GLOBALS['filed'] = array();
// An established site: two categories of its own, and a fallback set to the
// first of them, which is what the brief's help text tells you to do.
site_has( array( 'Journal', 'Projects' ) );   // Journal = 7, Projects = 8
seed_plan( array( topic( 'A', 'Fee Transparency', 71 ) ) );
post( 71, 'What a measured survey costs' );

file_post( 71, 'Fee Transparency', 7 );
check( 'a name matching nothing is still filed, under the fallback',
	$GLOBALS['filed'][71], array( 7 ) );
check( 'and the miss is recorded all the same, which is the whole point',
	count( OctoberMI_Blog_Module::category_misses() ), 1 );

// The ordinary case must not have changed: a name that matches goes there and
// records nothing.
post( 72, 'A post about a project' );
file_post( 72, 'Projects', 7 );
check( 'a name that matches is filed under it', $GLOBALS['filed'][72], array( 8 ) );
check( 'and records no miss', count( OctoberMI_Blog_Module::category_misses() ), 1 );

// Case differences and stray spaces were already forgiven. Still are.
post( 73, 'Another project' );
file_post( 73, '  projects ', 7 );
check( 'and so is one that matches but for case and spacing',
	$GLOBALS['filed'][73], array( 8 ) );
check( 'still no miss', count( OctoberMI_Blog_Module::category_misses() ), 1 );

// With no fallback set the post is left where WordPress put it, and the miss
// is recorded for the same reason.
post( 74, 'Nothing fits this' );
file_post( 74, 'Fee Transparency', 0 );
check( 'with no fallback the post is left alone',
	isset( $GLOBALS['filed'][74] ), false );
check( 'and that is a second miss', count( OctoberMI_Blog_Module::category_misses() ), 2 );

// Four of them, on a site with a fallback set, is the finding that could not
// previously be reached at all.
post( 75, 'Nor this' );
file_post( 75, 'Fee Transparency', 7 );
post( 76, 'Nor this one' );
file_post( 76, '', 7 );
$gap = OctoberMI_Blog_Module::category_gap();
check( 'a site routing everything to a fallback can now prove a gap',
	$gap['count'], 4 );
check( 'and it is named from the plan, not from the fallback',
	$gap['suggested'], 'Fee Transparency' );

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
