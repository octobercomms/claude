#!/usr/bin/env bash
# Build an installable plugin zip from this folder.
#
# Produces: <out>/oc-proposals-<version>.zip
#
# The repo app folder and the WP plugin slug are both `oc-proposals`. The zip's
# top-level folder is the slug, which is what WordPress installs and what the
# self-updater expects.
#
# Usage: bin/build-zip.sh [output_dir]
set -euo pipefail

PLUGIN_SLUG="oc-proposals"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-$SRC_DIR/../../releases}"

VERSION="$(grep -m1 -E '^\s*\*\s*Version:' "$SRC_DIR/$PLUGIN_SLUG.php" | sed -E 's/.*Version:\s*//' | tr -d '[:space:]')"
if [[ -z "$VERSION" ]]; then
	echo "Could not read Version from plugin header" >&2
	exit 1
fi

# Install runtime composer deps (e.g. mPDF) if a composer.json exists.
if [[ -f "$SRC_DIR/composer.json" ]]; then
	( cd "$SRC_DIR" && composer install --no-dev --optimize-autoloader )
fi

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
ZIP_PATH="$OUT_DIR/$PLUGIN_SLUG-$VERSION.zip"
rm -f "$ZIP_PATH"

STAGE="$(mktemp -d)"
DEST="$STAGE/$PLUGIN_SLUG"
mkdir -p "$DEST"
cp -R "$SRC_DIR/." "$DEST/"
rm -rf "$DEST/bin" "$DEST/tests" "$DEST/node_modules"

# Prune mPDF's bundled font set (~87MB) down to the three families a proposal
# render can actually reach. Brand fonts (assets/fonts) stay.
#
# This used to keep all of DejaVu plus Free*, on the stated grounds that Free*
# is "what we fall back to". It is not, here. `backupSubsFont` does list
# freesans, but that chain only runs when `useSubstitutions` is on and mPDF
# defaults it to false, which class-ocp-pdf.php does not change. Rendering a
# proposal with Japanese, Kannada and Khmer pasted into a section embedded
# exactly the same fonts as without them: the glyphs are simply dropped. So the
# Free* families were 10.3MB that no document could use.
#
# What a render reaches, measured with pdffonts rather than reasoned about:
#
#   font-family: sans-serif   the template's only family  -> DejaVuSansCondensed
#   <pre>, monospace                                      -> DejaVuSansMono
#   Georgia, Times, Cambria   pasted from Word            -> DejaVuSerifCondensed
#   Arial, Helvetica, Verdana, Calibri                    -> DejaVuSansCondensed
#
# All four style variants of each, because section bodies are user-authored
# rich text and <strong>, <em> and both together are one editor click away.
# 19.1MB -> 4.8MB.
#
# The licence files stay. They are 4KB each and the alternative is a question
# about font licensing nobody wants to answer later.
#
# class-ocp-pdf.php prunes mPDF's `fontdata` table to match this list, which is
# what keeps the trim safe: mPDF throws "Cannot find TTF TrueType font file"
# the moment content names a family whose file is absent, and the pruned table
# turns that into the group fallback it uses for any unknown family.
TTF="$DEST/vendor/mpdf/mpdf/ttfonts"
if [ -d "$TTF" ]; then
	KEEP='^(DejaVuSansCondensed|DejaVuSerifCondensed|DejaVuSansMono)[-.]'
	find "$TTF" -maxdepth 1 \( -name '*.ttf' -o -name '*.otf' \) | while read -r f; do
		base="$(basename "$f")"
		echo "$base" | grep -qE "$KEEP" || rm -f "$f"
	done
	# The three families above, four styles each. A miscounted glob here is a
	# missing italic in a client's PDF, so assert rather than hope.
	kept="$(find "$TTF" -maxdepth 1 -name '*.ttf' | wc -l | tr -d ' ')"
	if [ "$kept" -ne 12 ]; then
		echo "Expected 12 font files after the prune, found $kept:" >&2
		find "$TTF" -maxdepth 1 -name '*.ttf' -exec basename {} \; | sort >&2
		exit 1
	fi
fi
# Prune the dependencies' own test suites and sample files.
#
# `composer install --no-dev` above excludes dev *packages*. It does nothing
# about the fixtures shipped inside packages the plugin genuinely requires, and
# for a PDF library those fixtures are PDFs. Before this, vendor was 96.6MB of
# the 102MB unpacked zip, and 70MB of that was material no code path touches:
#
#   smalot/pdfparser/samples   36.0MB   sample + bug-report PDFs
#   setasign/fpdi/tests        29.8MB   test PDFs, one of them 15MB
#   mpdf/mpdf/tests             4.4MB
#   smalot/pdfparser/tests      0.2MB
#
# A 50MB zip is slow for the self-updater to fetch and unpack, and shared hosts
# hit memory or time limits doing it, so the update silently does not land.
#
# Only at a package's own root (vendor/<vendor>/<package>/<dir>), never deeper:
# a directory called `test` nested inside src/ can be real code, and the
# convention is that these sit at the top. Autoload sections cover src/, so the
# optimised classmap does not point into any of this — the build asserts that
# below rather than trusting it.
if [ -d "$DEST/vendor" ]; then
	for d in tests test Tests Test samples sample examples example doc docs benchmarks .github; do
		find "$DEST/vendor" -mindepth 3 -maxdepth 3 -type d -name "$d" -prune -exec rm -rf {} + 2>/dev/null || true
	done
	# Harness and CI config that ships with the same packages.
	find "$DEST/vendor" -mindepth 3 -maxdepth 3 \( \
		-name 'phpunit.xml*' -o -name '.travis.yml' -o -name 'composer.lock' \
		-o -name 'Makefile' -o -name '*.dist' -o -name '.php_cs*' \
		\) -delete 2>/dev/null || true
fi

find "$DEST" -name '.git*' -prune -exec rm -rf {} + 2>/dev/null || true
find "$DEST" -name '*.zip' -delete 2>/dev/null || true
find "$DEST" -name '.DS_Store' -delete 2>/dev/null || true

# Assert the optimised classmap still resolves. If a prune above ever removes a
# file composer mapped, autoloading breaks at runtime on a path nobody exercises
# until a client generates a proposal — so fail the build here instead.
#
# The classmap is a plain `return array(...)` built from $vendorDir and
# $baseDir, so let PHP resolve it rather than reconstructing those prefixes in
# shell and getting the two mixed up.
CLASSMAP="$DEST/vendor/composer/autoload_classmap.php"
if [ -f "$CLASSMAP" ] && command -v php >/dev/null 2>&1; then
	php -r '
		$map = require $argv[1];
		$missing = array_filter($map, function ($p) { return ! file_exists($p); });
		if ($missing) {
			fwrite(STDERR, "Classmap points at " . count($missing) . " file(s) the prune removed:\n");
			foreach (array_slice($missing, 0, 10, true) as $class => $path) {
				fwrite(STDERR, "  $class => $path\n");
			}
			exit(1);
		}
		fwrite(STDOUT, "Classmap OK: " . count($map) . " classes all resolve.\n");
	' "$CLASSMAP"
fi

( cd "$STAGE" && zip -rq "$ZIP_PATH" "$PLUGIN_SLUG" )
rm -rf "$STAGE"

echo "Built: $ZIP_PATH"
