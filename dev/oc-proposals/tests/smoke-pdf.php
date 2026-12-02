<?php
/**
 * Smoke test for a built plugin zip's vendor tree.
 *
 * Why this exists: bin/build-zip.sh strips the dependencies' own test suites
 * and sample files, because `composer install --no-dev` leaves them in place
 * and for a PDF library they are PDFs (47.4MB of zip, 70MB of it fixtures).
 * The build asserts that composer's optimised classmap still resolves, which
 * catches pruning a package's src/. It cannot catch pruning something that is
 * loaded by path rather than autoloaded — mpdf/mpdf/data is the live example,
 * and removing it fails only when somebody generates a proposal.
 *
 * So this exercises the real paths instead: render a PDF, read it back, import
 * a page. Run it against an UNPACKED zip, not against the source tree, so it
 * tests what actually ships.
 *
 *   bash bin/build-zip.sh /tmp/out
 *   unzip -q /tmp/out/oc-proposals-*.zip -d /tmp/unpacked
 *   php tests/smoke-pdf.php /tmp/unpacked/oc-proposals
 *
 * Exits non-zero on any failure. Verified on PHP 8.3, which is what readme.txt
 * requires; the release workflow sets up 7.4 for composer resolution, so wiring
 * this into CI means deciding which runtime it should assert against.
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
	fwrite( STDERR, "Usage: php tests/smoke-pdf.php <unpacked-plugin-dir>\n" );
	fwrite( STDERR, "Expected to find <dir>/vendor/autoload.php\n" );
	exit( 2 );
}
require $root . '/vendor/autoload.php';

$failures = 0;

/**
 * Report one assertion.
 *
 * @param string $label  What was checked.
 * @param bool   $cond   Whether it held.
 * @param string $detail Measured value, so a pass says what it saw.
 */
function check( $label, $cond, $detail = '' ) {
	global $failures;
	$suffix = '' !== $detail ? "  ($detail)" : '';
	if ( $cond ) {
		echo "  PASS  {$label}{$suffix}\n";
		return;
	}
	echo "  FAIL  {$label}{$suffix}\n";
	++$failures;
}

$tmp = sys_get_temp_dir() . '/oc-proposals-smoke';
if ( ! is_dir( $tmp ) ) {
	mkdir( $tmp, 0777, true );
}

// 1. mPDF renders. The markup deliberately uses a non-ASCII run and a table,
// because font loading and table layout are the paths that touch data/ and
// ttfonts/ — the two directories a prune could plausibly break.
$mpdf = new \Mpdf\Mpdf(
	array(
		'tempDir'      => $tmp,
	)
);
$mpdf->SetTitle( 'oc-proposals smoke' );
$mpdf->WriteHTML(
	'<h1 style="font-family: sans-serif">Proposal</h1>'
	. '<p>Fee: &pound;12,500 &mdash; accented: &agrave;&eacute;&icirc;&ouml;&uuml; &#8364;</p>'
	. '<table border="1"><tr><td>Stage</td><td>Fee</td></tr>'
	. '<tr><td>Concept</td><td>&pound;4,000</td></tr></table>'
);
$pdf = $mpdf->Output( '', \Mpdf\Output\Destination::STRING_RETURN );
check( 'mPDF renders a PDF', strlen( $pdf ) > 2000, strlen( $pdf ) . ' bytes' );
check( 'output is a real PDF', '%PDF-' === substr( $pdf, 0, 5 ), substr( $pdf, 0, 8 ) );

// 2. The font set build-zip.sh keeps (DejaVu + Free*) is present. Pruning the
// wrong glob here leaves mPDF silently substituting and mangling glyphs.
// Only that fonts survived the vendor prune at all. Which fonts, and whether
// each one a render reaches is present, is tests/smoke-fonts.php's job — this
// file has no opinion on the font set and should not break when it changes.
$kept = glob( $root . '/vendor/mpdf/mpdf/ttfonts/*.ttf' );
check( 'the font dir survived the vendor prune', is_array( $kept ) && count( $kept ) > 0, count( (array) $kept ) . ' files' );

// 3. mpdf/mpdf/data is required by path from Mpdf.php, so no classmap check
// sees it. This is the assertion that catches an over-eager prune.
check( 'mpdf data dir intact', is_dir( $root . '/vendor/mpdf/mpdf/data' ) );

// 4. pdfparser reads back what mPDF produced.
$file = $tmp . '/smoke.pdf';
file_put_contents( $file, $pdf );
$parser = new \Smalot\PdfParser\Parser();
$text   = $parser->parseFile( $file )->getText();
check( 'pdfparser reads it back', false !== stripos( $text, 'Proposal' ), strlen( $text ) . ' chars' );
check( 'pdfparser sees the table', false !== stripos( $text, 'Concept' ) );

// 5. FPDI, which is here only as mPDF's transitive dependency and is reachable
// only through mPDF's import trait. The FPDF-based \setasign\Fpdi\Fpdi class
// cannot be constructed at all, pruned or not, because FPDF is not a dependency
// of this plugin — confirmed identical on an unpruned zip, so do not "fix" that
// by adding fpdf.
$importer = new \Mpdf\Mpdf( array( 'tempDir' => $tmp ) );
$pages    = $importer->setSourceFile( $file );
$importer->AddPage();
$importer->useTemplate( $importer->importPage( 1 ) );
$imported = $importer->Output( '', \Mpdf\Output\Destination::STRING_RETURN );
check(
	'mPDF+FPDI imports a page',
	$pages >= 1 && '%PDF-' === substr( $imported, 0, 5 ),
	$pages . ' page(s), ' . strlen( $imported ) . ' bytes out'
);

echo $failures ? "\n{$failures} check(s) FAILED\n" : "\nall checks passed\n";
exit( $failures ? 1 : 0 );
