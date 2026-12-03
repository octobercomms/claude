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
		'steps'        => array(),
	), $extra );
}

echo "states that must NEVER send an email\n";

// Both of these are a decision somebody made. An alert about the switch you
// just threw is how an alert gets ignored.
check( 'autopilot switched off is not a fault',
	OctoberMI_Blog_Alerts::stop_cause( st( 'off' ), $NOW ), '' );
check( 'never set up is not a fault either',
	OctoberMI_Blog_Alerts::stop_cause( st( 'setup' ), $NOW ), '' );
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
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'rate' ) ), $NOW ), '' );

// Switching the capability off in Settings runs the module teardown, which
// clears this watchdog with it. There is nothing left to send the email, and
// that is correct for a switch somebody just threw.
check( 'the capability being switched off is not alerted on',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'module' ) ), $NOW ), '' );

check( 'an unrecognised blocker is not guessed at',
	OctoberMI_Blog_Alerts::stop_cause( st( 'blocked', array( 'blocker_code' => 'something-new' ) ), $NOW ), '' );

echo "\nlateness: WP-Cron slippage versus a site that has stopped\n";

// The screen calls a run overdue after 12 hours, which is right for somebody
// reading it. Emailing on the same threshold would email most quiet sites most
// weeks, because WP-Cron fires on traffic.
check( 'half a day late is how WordPress cron works',
	OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => 13 * HOUR_IN_SECONDS ) ), $NOW ), '' );
check( 'two days late is still not an email',
	OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => 2 * DAY_IN_SECONDS ) ), $NOW ), '' );
check( 'three days is a site that will not catch up by itself',
	OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => 3 * DAY_IN_SECONDS ) ), $NOW ), 'stalled' );
check( 'and three weeks certainly is',
	OctoberMI_Blog_Alerts::stop_cause( st( 'overdue', array( 'late' => 3 * WEEK_IN_SECONDS ) ), $NOW ), 'stalled' );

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
		st( 'failed', array( 'error' => 'HTTP 401', 'source' => '' ) ), $NOW ), '' );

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

echo "\nthe all-clear\n";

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
	'site'      => 'Hillcroft Gardens',
	'url'       => 'https://example.com/wp-admin/admin.php?page=october-mi-blog',
	'last_post' => '2 Nov 2026',
	'next'      => '9 Dec 2026',
);

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'cap', $facts );
check_contains( 'the subject names the site', $mail['subject'], 'Hillcroft Gardens' );
check_contains( 'and what stopped it', $mail['subject'], 'cost cap' );
check_contains( 'the body says it is not writing', $mail['body'], 'not writing' );
check_contains( 'names the remedy', $mail['body'], 'Raise the monthly cost cap' );
// The cap is stored and displayed in US dollars. An email that said "cost cap"
// without the currency invites somebody to raise it by the wrong amount.
check_contains( 'states the currency the cap is set in', $mail['body'], 'US dollars' );
check_contains( 'says when the last post was written', $mail['body'], '2 Nov 2026' );
check_contains( 'promises not to email again until it changes', $mail['body'], 'not get another email' );
check_contains( 'and links to the screen', $mail['body'], 'page=october-mi-blog' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'unscheduled', $facts );
check_contains( 'the unscheduled email names the likely culprit', $mail['body'], 'caching' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'stalled', $facts );
check_contains( 'the stalled email explains how WP-Cron works', $mail['body'], 'somebody visits the site' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'engine', $facts );
check_contains( 'the engine email covers a rotated key', $mail['body'], 'rotated' );

$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'failed', $facts );
check_contains( 'the failed email says the topic is not lost', $mail['body'], 'back into the plan' );

$blank_facts = array( 'site' => 'A Site', 'url' => '', 'last_post' => '', 'next' => '' );
$mail = OctoberMI_Blog_Alerts::compose( 'stopped', 'engine', $blank_facts );
check_contains( 'a site with no posts yet says so rather than printing nothing',
	$mail['body'], 'No post has been written yet' );
check_lacks( 'and prints no empty date line', $mail['body'], 'Last post written: .' );

$mail = OctoberMI_Blog_Alerts::compose( 'recovered', 'cap', $facts );
check_contains( 'the all-clear says it is writing again', $mail['subject'], 'writing again' );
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
check_contains( 'the all-clear puts the cause in the past', $m['body'], 'cost cap was full' );
check_lacks( 'and does not say it still is', $m['body'], 'cost cap is full' );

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
check( 'switching the capability off stops the watchdog with it',
	false !== strpos( $blog, 'OctoberMI_Blog_Alerts::clear();' ), true );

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

class WP_Query {
	public $posts = array();
	public function __construct( $args ) { $this->posts = array( (object) array( 'ID' => 7 ) ); }
}
class OctoberMI_Blog_Schema { const META_GENERATED = '_octobermi_generated'; }
class OctoberMI_Blog_Module {
	const MENU_SLUG = 'october-mi-blog';
	public static function brief() { global $BRIEF; return $BRIEF; }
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
check_contains( 'which says it is writing again', $MAILS[1]['subject'], 'writing again' );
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
