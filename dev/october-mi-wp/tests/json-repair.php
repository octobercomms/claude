<?php
/**
 * Reading back a long article the model wrapped in JSON.
 *
 *   php tests/json-repair.php
 *
 * A 1,400-word post is several thousand characters of HTML inside a single
 * JSON string, and that is the hard part. The model writes the article
 * correctly and then lays it out for a human to read, with real line breaks
 * between the tags, which JSON does not permit inside a string. The whole
 * reply is then rejected and the article is thrown away, having been paid for.
 *
 * Two opposite failures are guarded here, and the second is the dangerous one:
 *
 *   a repairable reply must be repaired, not discarded;
 *
 *   an AMBIGUOUS reply must NOT be repaired into something plausible. An
 *   unescaped quote inside the content cannot be told apart from the value
 *   ending there, so any repair is a guess about where the article stops. A
 *   wrong guess publishes a post that ends mid-sentence, under Daniel's name,
 *   with nothing reporting a problem. Refusing is the correct outcome.
 */

define( 'ABSPATH', __DIR__ );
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
	if ( $got === $want ) { printf( "  ok    %s\n", $label ); return; }
	$failures++;
	printf( "  FAIL  %s\n          wanted: %s\n          got:    %s\n", $label,
		var_export( $want, true ), var_export( $got, true ) );
}

function check_contains( $label, $haystack, $needle ) {
	global $failures, $checks;
	$checks++;
	if ( false !== strpos( (string) $haystack, $needle ) ) { printf( "  ok    %s\n", $label ); return; }
	$failures++;
	printf( "  FAIL  %s\n          expected to contain: %s\n          got: %s\n", $label, $needle, $haystack );
}

echo "an article with real line breaks in the HTML\n";

// What the model actually produces: valid content, laid out to be read.
$pretty = "```json\n"
	. '{' . "\n"
	. '  "title": "Why Your Referral Pipeline Keeps Drying Up",' . "\n"
	. '  "slug": "why-your-referral-pipeline-keeps-drying-up",' . "\n"
	. '  "body_html": "<h2>What changed?</h2>' . "\n"
	. '<p>Referrals used to arrive without asking. They do not any more.</p>' . "\n"
	. '<ul>' . "\n"
	. '  <li>Search comes first now.</li>' . "\n"
	. '</ul>",' . "\n"
	. '  "excerpt": "A short summary."' . "\n"
	. '}' . "\n"
	. '```';

$decoded = OctoberMI_Claude::json_from_reply( $pretty );
check( 'it decodes rather than being thrown away', is_array( $decoded ), true );
check( 'the title survives', $decoded['title'] ?? null, 'Why Your Referral Pipeline Keeps Drying Up' );
check_contains( 'the body survives whole, to the last tag', $decoded['body_html'] ?? '', '<li>Search comes first now.</li>' );
check_contains( 'and its opening heading', $decoded['body_html'] ?? '', '<h2>What changed?</h2>' );
check( 'the line breaks are kept as line breaks, not dropped',
	substr_count( $decoded['body_html'] ?? '', "\n" ) >= 3, true );

echo "\nother faults in an otherwise finished reply\n";

$trailing = '{"title":"A post","tags":["seo","pr",],"excerpt":"x",}';
$d = OctoberMI_Claude::json_from_reply( $trailing );
check( 'a trailing comma is repaired', is_array( $d ), true );
check( 'without losing the list', $d['tags'] ?? null, array( 'seo', 'pr' ) );

$tabbed = "{\"title\":\"A post\",\"body_html\":\"<p>One\tTwo</p>\"}";
$d = OctoberMI_Claude::json_from_reply( $tabbed );
check( 'a raw tab inside a value is repaired', is_array( $d ), true );
check_contains( 'and the tab is preserved', $d['body_html'] ?? '', "\t" );

echo "\nreplies that must NOT be rescued\n";

// An unescaped quote in an href. Where does body_html end? "<a href=" is one
// reading; the whole paragraph is another. Guessing wrong truncates a live
// post silently, so this has to fail.
$ambiguous = '{"title":"A post","body_html":"<p>See <a href="https://example.com">the guide</a>.</p>","excerpt":"x"}';
$d = OctoberMI_Claude::json_from_reply( $ambiguous );
check( 'an unescaped quote is refused, not guessed at', $d, null );
check_contains(
	'and the message names it as the cause',
	OctoberMI_Claude::parse_failure_message( $ambiguous ),
	'not escaped'
);
// The offset has to point at the quote that ended the value early, not at
// wherever the scan happened to give up. Without this assertion the message
// reads correctly while pointing somewhere useless, which is how the first
// version of this passed with the offset variable never declared at all.
$amb_fault = OctoberMI_Claude::json_fault( $ambiguous );
check( 'and points at the offending quote',
	substr( $ambiguous, $amb_fault['offset'], 1 ), '"' );
check( 'which is the one that closed href=',
	substr( $ambiguous, $amb_fault['offset'] - 6, 7 ), ' href="' );

check(
	'repair never invents a value out of prose',
	OctoberMI_Claude::json_from_reply( 'I was unable to write that article.' ),
	null
);

echo "\nthe fault report\n";

$msg = OctoberMI_Claude::parse_failure_message( $pretty );
check( 'a repairable reply is not reported as broken at all',
	is_array( OctoberMI_Claude::json_from_reply( $pretty ) ), true );

// A genuinely unrepairable control-character case: report where, not "Syntax error".
$fault = OctoberMI_Claude::json_fault( '{"a":"one' . "\n" . 'two"}' );
check( 'the fault is found', is_array( $fault ), true );
check_contains( 'and described in words', $fault['reason'] ?? '', 'line break' );
check( 'with the offset of the offending character', $fault['offset'] ?? null, 9 );
check_contains( 'and the text around it', $fault['context'] ?? '', 'one two' );

check( 'valid JSON has no fault to report',
	OctoberMI_Claude::json_fault( '{"a":"one two"}' ), null );

check_contains(
	'an unterminated value is named as an unescaped quote',
	OctoberMI_Claude::json_fault( '{"a":"never closed' )['reason'] ?? '',
	'never closed'
);

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
