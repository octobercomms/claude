<?php
/**
 * Asking the API to guarantee the JSON, instead of hoping the model escapes it.
 *
 *   php tests/structured-output.php
 *
 * On 10 December 2026 autopilot wrote an article containing the phrase
 * the “people also search for” box. Those quotes went into the body_html
 * value unescaped, so the JSON string ended at character 2,612, the reply was
 * rejected, and a post that had been written and paid for was thrown away.
 * Autopilot writes weekly, so one unreadable reply cost seven days of silence.
 *
 * repair_json deliberately refuses to guess at that fault, and it is right to:
 * an unescaped quote cannot be told apart from the value ending there, and a
 * wrong guess publishes an article that stops mid-sentence under a real
 * byline. The fix is upstream. A JSON Schema on the request makes the API
 * responsible for producing a reply that parses.
 *
 * What is pinned here:
 *
 *   the writer sends a schema, and that schema matches the shape the publisher
 *   reads, because two descriptions of the same object that can disagree
 *   eventually do;
 *
 *   the schema obeys the limits structured outputs actually has
 *   (additionalProperties:false everywhere, no length or numeric bounds);
 *
 *   a request the backend will not take falls back to an unconstrained call
 *   rather than failing, since the schema is an improvement and not a
 *   precondition;
 *
 *   that fallback is narrow: a refusal about anything else must not be
 *   retried into a second bill.
 */

define( 'ABSPATH', __DIR__ );
if ( ! function_exists( '__' ) ) {
	function __( $s, $d = null ) { return $s; }
}
if ( ! function_exists( 'number_format_i18n' ) ) {
	function number_format_i18n( $n ) { return number_format( (float) $n ); }
}
// Enough of WP_Error to carry a message, which is all schema_was_rejected reads.
if ( ! class_exists( 'WP_Error' ) ) {
	class WP_Error {
		private $code;
		private $message;
		public function __construct( $code = '', $message = '' ) { $this->code = $code; $this->message = $message; }
		public function get_error_code() { return $this->code; }
		public function get_error_message() { return $this->message; }
	}
}
if ( ! function_exists( 'is_wp_error' ) ) {
	function is_wp_error( $t ) { return $t instanceof WP_Error; }
}

$root = dirname( __DIR__ );
require_once $root . '/includes/class-octobermi-claude.php';

$failures = 0;
$checks   = 0;
function check( $label, $cond, $detail = '' ) {
	global $failures, $checks;
	$checks++;
	if ( $cond ) { printf( "  ok    %s\n", $label ); return; }
	$failures++;
	printf( "  FAIL  %s%s\n", $label, '' !== $detail ? "\n        " . $detail : '' );
}

echo "structured output\n";

// ── the writer asks for one ──────────────────────────────────────────────
$writer_src = file_get_contents( $root . '/modules/blog/class-octobermi-writer.php' );

check(
	'the writer sends an output_config on its request',
	false !== strpos( $writer_src, "'output_config'" ),
	'without it the model hand-escapes the article and this breaks again'
);
check(
	"the format is a json_schema",
	(bool) preg_match( "/'type'\s*=>\s*'json_schema'/", $writer_src ),
	'output_config.format.type must be json_schema'
);

// Pull the schema out of the class itself rather than re-describing it here:
// a copy in the test would be a second description that can drift.
require_once $root . '/modules/blog/class-octobermi-writer.php';
$method = new ReflectionMethod( 'OctoberMI_Blog_Writer', 'article_schema' );
$method->setAccessible( true );
$schema = $method->invoke( null );

check( 'the schema is an object schema', isset( $schema['type'] ) && 'object' === $schema['type'] );

// ── it matches what the rest of the pipeline reads ───────────────────────
// Every field the prompt's JSON block names must be in the schema. With
// additionalProperties:false the model can only return the keys listed, so a
// field left out of the schema is a field the publisher will never receive.
$prompt_fields = array(
	'title', 'slug', 'meta_description', 'excerpt', 'body_html',
	'category', 'tags', 'faq', 'hero_image_prompt', 'internal_links_used',
);
$missing = array_diff( $prompt_fields, array_keys( $schema['properties'] ) );
check(
	'every field the prompt asks for is in the schema',
	empty( $missing ),
	'missing: ' . implode( ', ', $missing )
);
$extra = array_diff( array_keys( $schema['properties'] ), $prompt_fields );
check(
	'and the schema invents none the prompt does not describe',
	empty( $extra ),
	'extra: ' . implode( ', ', $extra )
);
check(
	'the two the publisher cannot do without are required',
	in_array( 'title', $schema['required'], true ) && in_array( 'body_html', $schema['required'], true )
);

// ── it obeys the limits structured outputs has ───────────────────────────
$objects  = array();
$walk     = function ( $node, $path ) use ( &$walk, &$objects ) {
	if ( ! is_array( $node ) ) { return; }
	if ( isset( $node['type'] ) && 'object' === $node['type'] ) {
		$objects[ $path ] = $node;
	}
	foreach ( $node as $k => $v ) {
		$walk( $v, $path . '/' . $k );
	}
};
$walk( $schema, '' );
check( 'the walk found the nested objects too', count( $objects ) >= 2, count( $objects ) . ' found' );

$open = array();
foreach ( $objects as $path => $node ) {
	if ( ! isset( $node['additionalProperties'] ) || false !== $node['additionalProperties'] ) {
		$open[] = $path;
	}
}
check(
	'every object sets additionalProperties:false, which the API requires',
	empty( $open ),
	'open objects: ' . implode( ', ', $open )
);

$banned = array( 'minLength', 'maxLength', 'minimum', 'maximum', 'multipleOf', 'minItems', 'maxItems', 'pattern' );
$json   = json_encode( $schema );
$found  = array();
foreach ( $banned as $b ) {
	if ( false !== strpos( $json, '"' . $b . '"' ) ) { $found[] = $b; }
}
check(
	'it uses no constraint structured outputs rejects',
	empty( $found ),
	'found: ' . implode( ', ', $found )
);
check(
	'the schema encodes as a JSON object, not an array',
	'{' === substr( $json, 0, 1 ),
	substr( $json, 0, 40 )
);

// category is a plain string on purpose: see the comment in article_schema().
check(
	'category is not an enum, so a renamed category cannot fail the schema',
	! isset( $schema['properties']['category']['enum'] )
);

// ── the fallback is narrow ───────────────────────────────────────────────
$rejected = new ReflectionMethod( 'OctoberMI_Claude', 'schema_was_rejected' );
$rejected->setAccessible( true );
$says = function ( $msg ) use ( $rejected ) {
	return $rejected->invoke( null, new WP_Error( 'x', $msg ) );
};

check( 'a refusal naming output_config drops the schema and retries', $says( 'The model API rejected the request: output_config: unsupported' ) );
check( 'so does one naming json_schema', $says( 'json_schema is not available on this model' ) );
check( 'and the older output_format spelling', $says( 'output_format requires a beta header' ) );
check( 'a token-budget refusal is not retried', ! $says( 'max_tokens: must be less than 64000' ) );
check( 'nor a revoked connection', ! $says( 'The platform connection was revoked. Re-pair the site.' ) );
check( 'nor a cap', ! $says( 'Monthly usage cap reached.' ) );

// ── the body builder carries it ──────────────────────────────────────────
$build = new ReflectionMethod( 'OctoberMI_Claude', 'build_body' );
$build->setAccessible( true );
$body = $build->invoke( null, array(
	'model'         => 'claude-sonnet-5',
	'max_tokens'    => 16000,
	'messages'      => array( array( 'role' => 'user', 'content' => 'x' ) ),
	'output_config' => array( 'format' => array( 'type' => 'json_schema', 'schema' => $schema ) ),
) );
check( 'build_body sends output_config to the backend', isset( $body['output_config']['format']['schema'] ) );
check( 'and leaves it out when there is none', ! isset( $build->invoke( null, array( 'messages' => array() ) )['output_config'] ) );

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures ? 1 : 0 );
