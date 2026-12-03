<?php
/**
 * Every OctoberMI_Foo::bar() call reaches a method that exists.
 *
 *   php tests/static-calls.php
 *
 * PHP resolves a static call at the moment it runs, so a typo or a method
 * that was never written sits there looking correct and fails only when that
 * line executes. Three of these have already been shipped from this codebase:
 * a logger `info()` that does not exist, called on the success path of every
 * generated post; a frontend `api.del`; a React `Field` that was never
 * imported. In each case the file parsed, the linter passed, and the failure
 * arrived in front of someone trying to use the thing.
 *
 * Linting cannot catch it and neither can a unit test that does not execute
 * the exact branch, which on an error path is most of them. So this reads
 * every static call in the plugin and checks the method is declared on the
 * class, or inherited from its parent.
 */

define( 'ABSPATH', __DIR__ );

$root  = dirname( __DIR__ );
$files = array();
$it    = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $root ) );
foreach ( $it as $f ) {
	if ( ! $f->isFile() || 'php' !== $f->getExtension() ) {
		continue;
	}
	$p = $f->getPathname();
	if ( false !== strpos( $p, '/tests/' ) || false !== strpos( $p, '/vendor/' ) ) {
		continue;
	}
	$files[] = $p;
}
sort( $files );

// ── what each class declares, and what it extends ──────────────────────────
$declared = array();  // class => [method => true]
$parent   = array();  // class => parent class
foreach ( $files as $p ) {
	$src = file_get_contents( $p );
	if ( ! preg_match_all( '/^\s*(?:final\s+|abstract\s+)?class\s+([A-Za-z0-9_]+)(?:\s+extends\s+([A-Za-z0-9_\\\\]+))?/m', $src, $cm, PREG_SET_ORDER ) ) {
		continue;
	}
	foreach ( $cm as $c ) {
		$class = $c[1];
		if ( ! empty( $c[2] ) ) {
			$parent[ $class ] = ltrim( $c[2], '\\' );
		}
		if ( ! isset( $declared[ $class ] ) ) {
			$declared[ $class ] = array();
		}
		// Methods anywhere in the file. Good enough: the plugin is one class
		// per file, and over-counting can only cause a missed fault, never a
		// false alarm that sends someone chasing nothing.
		if ( preg_match_all( '/function\s+&?\s*([A-Za-z0-9_]+)\s*\(/', $src, $fm ) ) {
			foreach ( $fm[1] as $m ) {
				$declared[ $class ][ $m ] = true;
			}
		}
	}
}

/** Walk up the extends chain. */
function class_has( $class, $method, array $declared, array $parent ) {
	$seen = array();
	while ( $class && ! isset( $seen[ $class ] ) ) {
		$seen[ $class ] = true;
		if ( isset( $declared[ $class ][ $method ] ) ) {
			return true;
		}
		if ( isset( $declared[ $class ]['__callStatic'] ) ) {
			return true; // Magic dispatch: cannot be checked statically.
		}
		$class = isset( $parent[ $class ] ) ? $parent[ $class ] : null;
	}
	return false;
}

$failures = 0;
$checked  = 0;

// Constants look identical to methods without the parens, so require them.
foreach ( $files as $p ) {
	$src  = file_get_contents( $p );
	$rel  = str_replace( $root . '/', '', $p );
	$line = 1;
	// `self::` counts too: a missing self:: method is the same fatal, and the
	// first version of this file looked only for OctoberMI_Foo:: — which is
	// how a call to a cadence_label() that had never been written got past it.
	$own = '';
	if ( preg_match( '/^\s*(?:final\s+|abstract\s+)?class\s+([A-Za-z0-9_]+)/m', $src, $own_m ) ) {
		$own = $own_m[1];
	}
	if ( ! preg_match_all( '/\b(OctoberMI_[A-Za-z0-9_]+|self|static)::([A-Za-z0-9_]+)\s*\(/', $src, $m, PREG_OFFSET_CAPTURE | PREG_SET_ORDER ) ) {
		continue;
	}
	foreach ( $m as $call ) {
		$class  = $call[1][0];
		$method = $call[2][0];
		if ( 'self' === $class || 'static' === $class ) {
			if ( '' === $own ) {
				continue;
			}
			$class = $own;
		}
		$offset = $call[0][1];
		// Only check classes this plugin defines.
		if ( ! isset( $declared[ $class ] ) ) {
			continue;
		}
		$checked++;
		if ( class_has( $class, $method, $declared, $parent ) ) {
			continue;
		}
		$failures++;
		$line = substr_count( substr( $src, 0, $offset ), "\n" ) + 1;
		printf(
			"  FAIL  %s:%d calls %s::%s(), which is not declared on that class.\n",
			$rel,
			$line,
			$class,
			$method
		);
	}
}

if ( $checked < 200 ) {
	// If the matcher stops finding calls, everything passes while checking
	// nothing. The plugin has hundreds.
	printf( "  FAIL  only %d static calls found — the matcher has stopped working, not the code\n", $checked );
	$failures++;
}

printf( "\n%d static calls checked, %d unresolved\n", $checked, $failures );
exit( $failures > 0 ? 1 : 0 );
