<?php
/**
 * Request parameters that a thinking model rejects or silently truncates.
 *
 *   php tests/model-params.php
 *
 * This reads the source rather than calling the API, because the two faults it
 * guards are invisible until a real request is made and then surface as
 * something else entirely:
 *
 *   max_tokens sized for the JSON alone. MODEL_DRAFT and MODEL_POLISH think
 *   adaptively whenever a request omits `thinking`, and max_tokens caps
 *   thinking plus visible text together. The blog profile step asked for 2200,
 *   spent it reasoning, returned half an object, and reported a parse error.
 *
 *   a non-default `temperature`. Those models reject one with a 400. The blog
 *   writer sent 0.6 from the day it was written, so that step could not have
 *   succeeded on any site, and the failure read as "generation failed
 *   upstream".
 *
 * Neither is visible in review: both look like ordinary tuning.
 */

define( 'ABSPATH', __DIR__ );

$root = dirname( __DIR__ );

// Floor for a call that must return a complete structure. Well under
// STRUCTURED_MAX so a deliberate smaller budget is still allowed, but above
// anything that would be consumed by reasoning alone.
const MIN_STRUCTURED_TOKENS = 6000;

$failures = 0;
$checks   = 0;

function fail( $msg ) {
	global $failures;
	$failures++;
	printf( "  FAIL  %s\n", $msg );
}
function pass( $msg ) {
	printf( "  ok    %s\n", $msg );
}

/** Every complete()/ask() call in the plugin, as source text. */
function call_sites( $root ) {
	$sites = array();
	$it = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $root ) );
	foreach ( $it as $file ) {
		if ( ! $file->isFile() || 'php' !== $file->getExtension() ) {
			continue;
		}
		$path = $file->getPathname();
		if ( false !== strpos( $path, '/tests/' ) || false !== strpos( $path, '/vendor/' ) ) {
			continue;
		}
		$src    = file_get_contents( $path );
		$blocks = array();

		// Each OctoberMI_Claude::complete( array( ... ) ) argument block.
		if ( preg_match_all( '/OctoberMI_Claude::(?:complete|ask)\s*\(\s*array\s*\((.*?)\n\t*\)\s*\)\s*;/s', $src, $m ) ) {
			$blocks = $m[1];
		}

		// And each one built as a variable first: complete( $request ), with
		// $request = array( ... ) earlier in the same file. The writer has to
		// build its request that way because it sends the same one twice, and
		// when it did this matcher stopped seeing it. Three call sites were
		// checked instead of four and every check still passed, which is the
		// failure mode this whole file exists to prevent: a guard that goes
		// quiet reads exactly like a guard that is satisfied.
		if ( preg_match_all( '/OctoberMI_Claude::(?:complete|ask)\s*\(\s*(\$[a-zA-Z_][a-zA-Z0-9_]*)\s*\)\s*;/', $src, $vm ) ) {
			foreach ( array_unique( $vm[1] ) as $var ) {
				$pattern = '/' . preg_quote( $var, '/' ) . '\s*=\s*array\s*\((.*?)\n\t*\)\s*;/s';
				if ( preg_match( $pattern, $src, $am ) ) {
					$blocks[] = $am[1];
				}
			}
		}

		foreach ( $blocks as $block ) {
			$sites[] = array(
				'file'  => str_replace( $root . '/', '', $path ),
				'block' => $block,
				'src'   => $src,
			);
		}
	}
	return $sites;
}

$sites = call_sites( $root );

echo "model request parameters\n";

$checks++;
if ( count( $sites ) < 4 ) {
	// If the matcher stops finding call sites, every check below passes
	// vacuously and this file becomes decoration.
	fail( sprintf( 'only found %d call sites — the matcher has stopped working, not the code', count( $sites ) ) );
} else {
	pass( sprintf( 'found %d model call sites to check', count( $sites ) ) );
}

foreach ( $sites as $site ) {
	$block = $site['block'];
	$where = $site['file'];

	$thinking_model = ( false !== strpos( $block, 'MODEL_DRAFT' ) || false !== strpos( $block, 'MODEL_POLISH' ) );

	// ── a sampling parameter those models reject ─────────────────────────
	$checks++;
	if ( $thinking_model && preg_match( '/^\s*\'(temperature|top_p|top_k)\'\s*=>/m', $block, $tm ) ) {
		fail( sprintf(
			'%s passes %s to a thinking model. Those models return a 400 for a non-default sampling value; steer with the prompt instead.',
			$where,
			$tm[1]
		) );
	} else {
		pass( sprintf( '%s sends no rejected sampling parameter', $where ) );
	}

	// ── a budget that reasoning will eat ─────────────────────────────────
	$checks++;
	if ( ! $thinking_model ) {
		pass( sprintf( '%s is not on a thinking model, any budget is its own business', $where ) );
		continue;
	}
	if ( ! preg_match( '/\'max_tokens\'\s*=>\s*([^,\n]+)/', $block, $mm ) ) {
		fail( sprintf( '%s sets no max_tokens on a thinking model, so it takes the 4096 default', $where ) );
		continue;
	}
	$value = trim( $mm[1] );
	if ( preg_match( '/^\d+$/', $value ) ) {
		if ( (int) $value < MIN_STRUCTURED_TOKENS ) {
			fail( sprintf(
				'%s caps max_tokens at %d on a thinking model. Reasoning is charged against the same cap, so the reply gets cut off mid-output; use OctoberMI_Claude::STRUCTURED_MAX or at least %d.',
				$where,
				(int) $value,
				MIN_STRUCTURED_TOKENS
			) );
		} else {
			pass( sprintf( '%s allows %d tokens for reasoning plus output', $where, (int) $value ) );
		}
	} else {
		// A computed budget. Require that STRUCTURED_MAX bounds it, which is
		// the only form that cannot drift below the floor unnoticed. The
		// budget is usually worked out a few lines above the call rather than
		// inside it, so resolve a plain variable back to its assignment before
		// judging it — otherwise this rejects correct code and the next person
		// rewrites the code to suit the test.
		$expr = $value;
		if ( preg_match( '/^\$[A-Za-z_][A-Za-z0-9_]*$/', $value )
			&& preg_match( '/' . preg_quote( $value, '/' ) . '\s*=\s*([^;]+);/', $site['src'], $am ) ) {
			$expr = trim( $am[1] );
		}
		if ( false !== strpos( $expr, 'STRUCTURED_MAX' ) ) {
			pass( sprintf( '%s computes max_tokens within STRUCTURED_MAX', $where ) );
		} else {
			fail( sprintf(
				'%s computes max_tokens as "%s" without reference to STRUCTURED_MAX, so nothing stops it sitting below the floor.',
				$where,
				$expr
			) );
		}
	}
}

printf( "\n%d checks, %d failures\n", $checks, $failures );
exit( $failures > 0 ? 1 : 0 );
