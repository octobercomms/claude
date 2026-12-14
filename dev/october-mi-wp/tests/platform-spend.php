<?php
/**
 * "Spent this month: $0.00 USD", for ever.
 *
 *   php tests/platform-spend.php
 *
 * The Blog Autopilot screen carries one figure about money, and on a site
 * using a key October manages it was always zero. Not stale, not missing:
 * zero, stated with the same confidence as a real number, on a screen whose
 * whole purpose is telling the truth about a run nobody is watching.
 *
 * The cause is that OctoberMI_Usage::record() counts tokens, and a managed
 * site never sees any: it posts the request to the platform and gets prose
 * back. So the counter the screen reads is fed by a code path that site never
 * takes.
 *
 * The platform does know, because it performs the calls and logs every one,
 * so it now reports the month-to-date total, the cap and the month it covers
 * with every generation and every hero image. What is pinned here:
 *
 *   a reported figure is stored and read back;
 *   a figure from a month that is not the one showing now reads as NOTHING,
 *     never as this month's — the fault being fixed is a confident wrong
 *     number, and last month's total would be a second one;
 *   a malformed report changes nothing rather than zeroing the figure;
 *   the screen asks for the managed figure before the own-key one, and says
 *     "Managed by October" rather than $0.00 when none has arrived yet;
 *   both call sites that receive a spend block record it;
 *   uninstall takes the option away with the rest.
 */

define( 'ABSPATH', __DIR__ );

// Minimal WordPress surface: an in-memory options table.
$GLOBALS['octobermi_test_options'] = array();
if ( ! function_exists( 'get_option' ) ) {
	function get_option( $k, $default = false ) {
		return array_key_exists( $k, $GLOBALS['octobermi_test_options'] )
			? $GLOBALS['octobermi_test_options'][ $k ] : $default;
	}
}
if ( ! function_exists( 'update_option' ) ) {
	function update_option( $k, $v, $autoload = null ) {
		$GLOBALS['octobermi_test_options'][ $k ] = $v;
		return true;
	}
}
if ( ! function_exists( 'apply_filters' ) ) {
	function apply_filters( $tag, $value ) { return $value; }
}

require_once __DIR__ . '/../includes/class-octobermi-usage.php';

$failures = 0;
$checks   = 0;

function check( $label, $got, $want ) {
	global $failures, $checks;
	$checks++;
	if ( $got === $want ) {
		printf( "  ok    %s\n", $label );
		return;
	}
	$failures++;
	printf(
		"  FAIL  %s\n          wanted: %s\n          got:    %s\n",
		$label,
		var_export( $want, true ),
		var_export( $got, true )
	);
}

function check_true( $label, $cond ) {
	check( $label, (bool) $cond, true );
}

$this_month = gmdate( 'Y-m' );

echo "record_platform / platform_spend\n";

check( 'nothing reported yet reads as nothing, not as zero', OctoberMI_Usage::platform_spend(), null );

OctoberMI_Usage::record_platform( array(
	'month_to_date_usd' => 1.2345,
	'cap_usd'           => 20,
	'period'            => $this_month,
) );
$got = OctoberMI_Usage::platform_spend();
check_true( 'a reported figure comes back', is_array( $got ) );
check( 'the spend is the figure the platform reported', $got['spend'], 1.2345 );
check( 'the cap comes with it', $got['cap'], 20.0 );
check_true( 'and when it was reported', $got['as_of'] > 0 );

// The failure this guards against is a confident wrong number, so a figure
// from a month that is not the one on screen must read as no figure at all.
OctoberMI_Usage::record_platform( array(
	'month_to_date_usd' => 17.40,
	'cap_usd'           => 20,
	'period'            => '2001-01',
) );
check( 'last month\'s total is never shown as this month\'s', OctoberMI_Usage::platform_spend(), null );

// A report that arrives malformed must not overwrite a good figure with a
// zero: a site would then show $0.00 again, which is the original bug.
OctoberMI_Usage::record_platform( array(
	'month_to_date_usd' => 5.0,
	'cap_usd'           => 20,
	'period'            => $this_month,
) );
foreach ( array(
	'not an array'        => 'nope',
	'empty'               => array(),
	'no period'           => array( 'month_to_date_usd' => 99 ),
	'no figure'           => array( 'period' => $this_month ),
) as $label => $bad ) {
	OctoberMI_Usage::record_platform( $bad );
	$still = OctoberMI_Usage::platform_spend();
	check( "a malformed report ($label) leaves the last good figure alone", $still['spend'], 5.0 );
}

// Zero IS a real figure when the platform states it for this month — a site
// that has written nothing yet has spent nothing.
OctoberMI_Usage::record_platform( array(
	'month_to_date_usd' => 0,
	'cap_usd'           => 20,
	'period'            => $this_month,
) );
$zero = OctoberMI_Usage::platform_spend();
check_true( 'a stated zero is a figure, not a missing one', is_array( $zero ) );
check( 'and it is zero', $zero['spend'], 0.0 );

echo "\nthe screen and the call sites\n";

$blog = file_get_contents( __DIR__ . '/../modules/blog/class-octobermi-blog.php' );
check_true(
	'the screen asks for the managed figure',
	false !== strpos( $blog, 'OctoberMI_Usage::platform_spend()' )
);
check_true(
	'it still reads the own-key counter for a site with its own key',
	false !== strpos( $blog, 'OctoberMI_Usage::month_cost()' )
);
check_true(
	'a managed site with no figure yet says so rather than showing $0.00',
	false !== strpos( $blog, 'Managed by October' )
);

// Both managed calls return a spend block; both must record it, or the screen
// goes stale on whichever one the site happens to make.
$claude = file_get_contents( __DIR__ . '/../includes/class-octobermi-claude.php' );
check_true(
	'the generate path records the reported spend',
	false !== strpos( $claude, 'OctoberMI_Usage::record_platform(' )
);
$images = file_get_contents( __DIR__ . '/../modules/blog/class-octobermi-images.php' );
check_true(
	'the hero-image path records it too',
	false !== strpos( $images, 'OctoberMI_Usage::record_platform(' )
);

// An image is billed per attempt and costs far more than the words it sits
// above, so a retry after a slow first attempt pays twice for one picture.
check_true(
	'the hero-image call does not retry',
	(bool) preg_match( "/'image',.*?'retries'\s*=>\s*0/s", $images )
);
// And it must outlast the platform's own 150s fal timeout, or the site hangs
// up on an image it has already paid for.
check_true(
	'and waits longer than the platform does',
	(bool) preg_match( "/'image',.*?'timeout'\s*=>\s*(\d+)/s", $images, $m ) && (int) $m[1] >= 180
);

$uninstall = file_get_contents( __DIR__ . '/../uninstall.php' );
check_true(
	'uninstall removes the stored figure',
	false !== strpos( $uninstall, "'" . OctoberMI_Usage::PLATFORM_OPTION . "'" )
);

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures ? 1 : 0 );
