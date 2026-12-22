The live site's content, extracted.

Produced by tools/discover.py (urls.json) and tools/extract.py (content.json)
and tools/extract-years.py (years.json), read by tools/import.php,
tools/import-images.php and tools/import-years.php.

Committed because the importers cannot run without it and the scrapers are
Python, which a shared host may not have. Without these files a fresh install
on another host has no content and no way to produce any.

Re-run the scrapers before a cutover: this is a snapshot of the live Craft
site as it stood when it was taken, and the Prize keeps publishing.

Not prose, so it lives with the code rather than in docs/: the toolchain reads it.
