<?php
/**
 * Font guard for a built plugin zip.
 *
 * `bin/build-zip.sh` ships three DejaVu families instead of eleven, cutting
 * 19.1MB of fonts to 4.8MB. Two things have to hold for that to be safe, and
 * neither is visible by reading the diff:
 *
 *   1. Every font a proposal render reaches is still in the zip. mPDF throws
 *      on a file it cannot find for a family in its table, so dropping the
 *      wrong italic takes PDF generation down for every proposal, not just one
 *      that happens to use italics.
 *   2. A font the trim removed does not take PDF generation down. mPDF throws
 *      "Cannot find TTF TrueType font file" for any family in its `fontdata`
 *      table whose file is absent, and section bodies are user-authored rich
 *      text, so a hand-written `font-family: DejaVuSans` is reachable.
 *      class-ocp-pdf.php prunes that table to the shipped files to turn the
 *      throw into the group fallback mPDF uses for any unknown family.
 *
 * This drives the plugin's own `new_mpdf()` by reflection rather than a copy of
 * it, so what passes here is the shipped code path and not a replica that can
 * drift away from it.
 *
 *   bash bin/build-zip.sh /tmp/out
 *   unzip -q /tmp/out/oc-proposals-*.zip -d /tmp/unpacked
 *   php tests/smoke-fonts.php /tmp/unpacked/oc-proposals
 *
 * Needs `pdffonts` (poppler-utils) to read back which fonts a PDF embeds.
 * Without it the embedded-font assertions are skipped loudly rather than
 * passing quietly.
 *
 * Not shipped: build-zip.sh removes tests/ from the zip.
 *
 * @package OctoberProposals
 */

if ( PHP_SAPI !== 'cli' ) {
	exit( 1 );
}

$root = isset( $argv[1] ) ? rtrim( $argv[1], '/' ) : '';
if ( '' === $root || ! is_file( $root . '/vendor/autoload.php' ) ) {
	fwrite( STDERR, "Usage: php tests/smoke-fonts.php <unpacked-plugin-dir>\n" );
	exit( 2 );
}

// class-ocp-pdf.php bails unless ABSPATH is defined, and new_mpdf() reads
// OCP_PATH to find assets/fonts. Nothing else in the class is touched here.
define( 'ABSPATH', $root . '/' );
define( 'OCP_PATH', $root . '/' );

// new_mpdf() asks WordPress for the temp dir. Stubbing only what that method
// reaches keeps this a test of the font configuration rather than a WordPress
// bootstrap; anything else it starts calling will fail loudly here, which is
// the behaviour we want from a stub.
if ( ! function_exists( 'get_temp_dir' ) ) {
	/**
	 * @return string
	 */
	function get_temp_dir() {
		return sys_get_temp_dir() . '/';
	}
}

require $root . '/vendor/autoload.php';
require $root . '/includes/class-ocp-pdf.php';

$failures = 0;
$tmp      = sys_get_temp_dir() . '/oc-proposals-fonts';
if ( ! is_dir( $tmp ) ) {
	mkdir( $tmp, 0777, true );
}

/**
 * Report one assertion.
 *
 * @param string $label  What was checked.
 * @param bool   $ok     Whether it held.
 * @param string $detail Measured value, so a pass states what it saw.
 */
function check( $label, $ok, $detail = '' ) {
	global $failures;
	$suffix = '' !== $detail ? "  ({$detail})" : '';
	if ( $ok ) {
		echo "  PASS  {$label}{$suffix}\n";
		return;
	}
	echo "  FAIL  {$label}{$suffix}\n";
	++$failures;
}

/**
 * Render HTML through the plugin's own new_mpdf(), by reflection.
 *
 * @param string $html  Document body.
 * @param string $out   Destination path.
 * @return string|null  Error message, or null on success.
 */
function render_via_plugin( $html, $out ) {
	// A leftover file from an earlier run must not be mistaken for this one's.
	if ( file_exists( $out ) ) {
		unlink( $out );
	}
	try {
		$method = new ReflectionMethod( 'OCP_PDF', 'new_mpdf' );
		$method->setAccessible( true );
		$mpdf = $method->invoke( null, array( 'region' => 'global' ) );
		$mpdf->WriteHTML( $html );
		$mpdf->Output( $out, \Mpdf\Output\Destination::FILE );
		return null;
	} catch ( \Throwable $e ) {
		return get_class( $e ) . ': ' . $e->getMessage();
	}
}

/**
 * The font names a PDF embeds, via pdffonts.
 *
 * @param string $pdf Path.
 * @return array|null Names, or null when pdffonts is unavailable.
 */
function embedded_fonts( $pdf ) {
	exec( 'command -v pdffonts', $o, $code );
	if ( 0 !== $code ) {
		return null;
	}
	exec( 'pdffonts ' . escapeshellarg( $pdf ) . ' 2>/dev/null', $lines );
	$names = array();
	foreach ( array_slice( $lines, 2 ) as $l ) {
		if ( preg_match( '/^\s*\S*?\+?([A-Za-z0-9-]+)\s/', $l, $m ) ) {
			$names[] = $m[1];
		}
	}
	return $names;
}

// ---------------------------------------------------------------------------
// 1. The files the build is supposed to ship, and only those.
// ---------------------------------------------------------------------------
$expected = array(
	'DejaVuSansCondensed.ttf',
	'DejaVuSansCondensed-Bold.ttf',
	'DejaVuSansCondensed-Oblique.ttf',
	'DejaVuSansCondensed-BoldOblique.ttf',
	'DejaVuSerifCondensed.ttf',
	'DejaVuSerifCondensed-Bold.ttf',
	'DejaVuSerifCondensed-Italic.ttf',
	'DejaVuSerifCondensed-BoldItalic.ttf',
	'DejaVuSansMono.ttf',
	'DejaVuSansMono-Bold.ttf',
	'DejaVuSansMono-Oblique.ttf',
	'DejaVuSansMono-BoldOblique.ttf',
);
$dir     = $root . '/vendor/mpdf/mpdf/ttfonts';
$present = array_map( 'basename', glob( $dir . '/*.ttf' ) ?: array() );
sort( $present );
$want = $expected;
sort( $want );
$missing = array_diff( $want, $present );
$extra   = array_diff( $present, $want );
check(
	'the zip ships exactly the 12 fonts a render can reach',
	! $missing && ! $extra,
	$missing || $extra
		? 'missing: ' . ( implode( ', ', $missing ) ?: 'none' )
			. '; unexpected: ' . ( implode( ', ', $extra ) ?: 'none' )
		: count( $present ) . ' files, '
			. round( array_sum( array_map( fn( $f ) => filesize( $dir . '/' . $f ), $present ) ) / 1048576, 1 ) . ' MB'
);

// ---------------------------------------------------------------------------
// 2. A proposal-shaped render, through the plugin's own config.
// ---------------------------------------------------------------------------
// Mirrors the families ::html()'s CSS and an editor's output actually produce.
$proposal = '<style>body{font-family:sans-serif;font-size:11px;}'
	. '.price{font-size:26px;font-weight:bold;}</style>'
	. '<h1>A proposal for Falcon Enamelware</h1>'
	. '<p>Regular, <strong>bold</strong>, <em>italic</em>, <strong><em>both</em></strong>.</p>'
	. '<p>&pound;12,500 &mdash; &euro;14,000 &mdash; quote&rsquo;s and bullets &bull;</p>'
	. '<p style="font-family:Georgia">Pasted from Word in a serif face.</p>'
	. '<pre>a code block a client pasted</pre>'
	. '<div class="price">&pound;12,500</div>';

$out = $tmp . '/proposal.pdf';
$err = render_via_plugin( $proposal, $out );
check( 'a proposal renders through the plugin\'s own new_mpdf()', null === $err, $err ?: filesize( $out ) . ' bytes' );

$fonts = ( null === $err ) ? embedded_fonts( $out ) : array();
if ( null !== $err ) {
	// Without this the embed checks below read whatever PDF was left at this
	// path by an earlier run and pass while the render is broken. That is not
	// hypothetical: it is what the first version of this file did.
	echo "  (render failed — the embedded-font checks below cannot pass)\n";
}
if ( null === $fonts ) {
	echo "  SKIP  embedded-font checks — pdffonts not installed (poppler-utils)\n";
} else {
	// Every family the document asked for has to be present. A style missing
	// from the pruned `fontdata` table — as opposed to a missing file, which
	// throws — is the quiet case: mPDF synthesises or reuses a style it has and
	// says nothing, so the assertion is on what the PDF actually embeds.
	foreach ( array(
		'DejaVuSansCondensed'      => 'body text',
		'DejaVuSansCondensed-Bold' => 'bold',
		'DejaVuSansCondensed-Oblique' => 'italic',
		'DejaVuSerifCondensed'     => 'a pasted serif face',
		'DejaVuSansMono'           => '<pre>',
	) as $font => $why ) {
		check( "embeds {$font} for {$why}", in_array( $font, $fonts, true ), implode( ', ', $fonts ) );
	}
}

// ---------------------------------------------------------------------------
// 3. A family the trim removed must not take the render down.
// ---------------------------------------------------------------------------
$named = '<p style="font-family:DejaVuSans">Names a removed font</p>'
	. '<p style="font-family:FreeSerif">Names another removed font</p>'
	. '<p style="font-family:Brockmann">Names a font that never shipped</p>';
$out2  = $tmp . '/named.pdf';
$err2  = render_via_plugin( $named, $out2 );
check(
	'content naming a removed font falls back instead of throwing',
	null === $err2,
	$err2 ?: filesize( $out2 ) . ' bytes'
);

echo $failures ? "\n{$failures} check(s) FAILED\n" : "\nall checks passed\n";
exit( $failures ? 1 : 0 );
