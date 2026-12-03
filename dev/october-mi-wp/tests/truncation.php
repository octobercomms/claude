<?php
/**
 * Does a cut-off reply get reported as a cut-off reply?
 *
 *   php tests/truncation.php
 *
 * The bug this guards is not a model that fails. It is a model that half
 * succeeds, and a diagnostic that describes the wrong thing: a JSON object
 * truncated by the token limit reported as "could not read a structured
 * profile", with 180 characters of the reply quoted as if that were evidence.
 * The reply, the stop reason and the length were all discarded, so the message
 * told you nothing about which of two unrelated faults had happened. Six
 * sessions of "the parser is broken" start there.
 *
 * So the assertions below are about the TELLING, not the parsing:
 *
 *   a reply cut off mid-JSON says it was cut off;
 *   a reply that was never JSON says that instead, and quotes it;
 *   a COMPLETE object whose values contain braces or quotes is not accused of
 *     being truncated — the false positive that would send the next person
 *     raising token limits that were never the problem.
 */

define( 'ABSPATH', __DIR__ );

// Minimal WordPress surface used by the helpers under test.
if ( ! function_exists( '__' ) ) {
	function __( $s, $d = null ) { return $s; }
}
if ( ! function_exists( 'number_format_i18n' ) ) {
	function number_format_i18n( $n ) { return number_format( (float) $n ); }
}

require_once __DIR__ . '/../includes/class-octobermi-claude.php';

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

function check_contains( $label, $haystack, $needle ) {
	global $failures, $checks;
	$checks++;
	if ( false !== strpos( $haystack, $needle ) ) {
		printf( "  ok    %s\n", $label );
		return;
	}
	$failures++;
	printf( "  FAIL  %s\n          expected to contain: %s\n          message was: %s\n", $label, $needle, $haystack );
}

// The reply that actually failed on Daniel's site, as the error quoted it:
// a profile object that stops partway through a string value.
$real_truncated = '{ "company_name": "October Communications", "one_line": "PR, marketing and brand strategy, built how creatives actually win work.", "positioning": "October Communications is a PR a';

echo "looks_truncated\n";

check( 'the reply that failed in production', OctoberMI_Claude::looks_truncated( $real_truncated ), true );

check(
	'a complete object is not truncated',
	OctoberMI_Claude::looks_truncated( '{"company_name":"October","themes":["a","b"]}' ),
	false
);

check(
	'a complete object inside a fence is not truncated',
	OctoberMI_Claude::looks_truncated( "```json\n{\"a\":1}\n```" ),
	false
);

check(
	'a complete object wrapped in prose is not truncated',
	OctoberMI_Claude::looks_truncated( 'Here is the profile: {"a":1} — let me know if you need more.' ),
	false
);

// The false positive that matters. A counter that does not track string state
// sees three opening braces and one closing one, and calls a finished object
// truncated. The next person then raises max_tokens on a step that was fine.
// An UNBALANCED brace inside a string value. The balanced version of this
// ("the {old} mill") proves nothing: a scanner with no string tracking counts
// one open and one close and reaches the right answer by luck. Here the stray
// brace is never closed, so only a scanner that knows it is inside a string
// gets this right, and getting it wrong accuses a finished object of being
// truncated — sending the next person to raise a limit that was never the
// problem.
check(
	'an unclosed brace INSIDE a string value does not read as open structure',
	OctoberMI_Claude::looks_truncated( '{"positioning":"we restored the {old mill and sold the wing"}' ),
	false
);

// Likewise, escaped quotes in pairs cancel out. One escaped quote at the end
// of a value is what separates handling escapes from ignoring them: read the
// backslash as nothing and the scan ends believing a string is still open.
check(
	'an escaped quote at the end of a value does not break the scan',
	OctoberMI_Claude::looks_truncated( '{"one_line":"they said \\""}' ),
	false
);

check(
	'a backslash before the closing quote does not swallow it',
	OctoberMI_Claude::looks_truncated( '{"path":"C:\\\\work\\\\"}' ),
	false
);

check(
	'truncated inside an array',
	OctoberMI_Claude::looks_truncated( '{"themes":["fees","process",' ),
	true
);

check(
	'truncated between keys, structure still open',
	OctoberMI_Claude::looks_truncated( '{"a":1,"b":2' ),
	true
);

check(
	'truncated mid-string with a brace already inside it',
	OctoberMI_Claude::looks_truncated( '{"note":"the {old' ),
	true
);

check(
	'prose with no JSON at all is a different fault, not truncation',
	OctoberMI_Claude::looks_truncated( 'I am unable to produce that profile.' ),
	false
);

check( 'an empty reply is not truncation', OctoberMI_Claude::looks_truncated( '' ), false );

echo "\nparse_failure_message\n";

check_contains(
	'a truncated reply is described as cut off',
	OctoberMI_Claude::parse_failure_message( $real_truncated ),
	'cut off'
);

check_contains(
	'and names the token limit as the thing to change',
	OctoberMI_Claude::parse_failure_message( $real_truncated ),
	'token limit'
);

check_contains(
	'and reports the length, so a cap is recognisable next time',
	OctoberMI_Claude::parse_failure_message( $real_truncated ),
	(string) strlen( $real_truncated )
);

$prose = 'I cannot build that profile from the pages provided.';
$msg   = OctoberMI_Claude::parse_failure_message( $prose );
check_contains( 'a non-JSON reply is NOT described as cut off', $msg, 'not valid JSON' );
check( 'and is not called truncated', false !== strpos( $msg, 'cut off' ), false );
check_contains( 'and quotes what came back, since that is the evidence here', $msg, 'cannot build that profile' );

check_contains(
	'an empty reply says so plainly',
	OctoberMI_Claude::parse_failure_message( '' ),
	'empty reply'
);

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
