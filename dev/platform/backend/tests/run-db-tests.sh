#!/usr/bin/env bash
# Every .db test, each against its own copy of the real schema.
#
#   bash tests/run-db-tests.sh
#
# This is the whole list. The loop globs tests/*.db.test.js, so a new suite is
# picked up by existing here rather than by somebody remembering to add it to
# a second list in the workflow. That is the point: the fifteen suites this
# job was written for had rotted precisely because the only list that named
# them was the one nobody maintained.
#
# WHAT CHANGED ON 14 DECEMBER, and why it matters more than it looks.
#
# This used to run every suite against whichever database the developer had,
# usually the shared `omi` one with its seed data. Fifteen of the seventeen
# suites were in no CI job at all, so that was the only place they ever ran,
# and three had quietly rotted into needing rows nobody had put in a fixture:
#
#   - social-captions read a `clients` row and a `social_posts` row it never
#     created, so against an empty schema the asset insert hit a foreign key,
#     the post came back undefined, and the first assertion threw;
#   - composition-render-e2e still looked for the library row under
#     `source='scene_render'` after migration 251 split it to `composition`,
#     and reported zero rows from a renderer that was recording it correctly;
#   - reel-outcomes found a real one: reelOutcomes.record() read
#     `FROM assets`, a table that has never existed, so every judgement
#     carrying an asset id was thrown away in production and the outcomes loop
#     learned from the assetless path alone.
#
# So the schema is now built once from the migrations into a template, and
# each suite gets its own clone of it. A clone is about 80ms, which is cheaper
# than the bug. A suite that needs a row now has to create it, and nothing one
# suite truncates or drops can decide whether the next one passes.
#
# Needs: a Postgres this user can CREATE DATABASE on, and ffmpeg for the
# composition and caption suites. Set DB_HOST / DB_PORT / DB_USER /
# DB_PASSWORD as usual; DB_NAME is ignored, because each suite is given one.
# No psql: the CREATE/DROP go through tests/db-admin.js and the `pg` package
# the backend already depends on, so this runs on a CI image that ships no
# Postgres client at all.
#
# Worth knowing: composition-batches runs twenty-six real renders through
# ffmpeg and takes minutes rather than seconds. Measured at 447s on a four-core
# dev container and 423s on a GitHub runner. The other sixteen come to thirteen
# seconds between them. It is not stuck.
set -u
cd "$(dirname "$0")/.."

TEMPLATE=${OMI_DB_TEMPLATE:-omi_dbtest_template}

admin() { node tests/db-admin.js "$1"; }

echo "Building the schema into $TEMPLATE…"
admin "DROP DATABASE IF EXISTS $TEMPLATE" >/dev/null 2>&1
if ! admin "CREATE DATABASE $TEMPLATE" >/dev/null; then
  echo "Could not create $TEMPLATE on ${DB_HOST:-localhost}:${DB_PORT:-5432} as ${DB_USER:-postgres} — is Postgres running?"
  exit 1
fi
if ! DB_NAME="$TEMPLATE" node migrations/run.js >/tmp/omi-dbtest-migrate.log 2>&1; then
  echo "The migrations did not run. Last lines:"
  tail -5 /tmp/omi-dbtest-migrate.log
  exit 1
fi

pass=0; fail=0; failed=()
for f in tests/*.db.test.js; do
  name=$(basename "$f" .db.test.js)
  db="dbtest_${name//-/_}_$$"
  printf '%-26s ' "$name"
  # Its own copy of the schema. design-routes and time-tracking build their
  # own cut-down `clients` table, so they get an EMPTY database instead: the
  # product's table has NOT NULL columns their fixtures have no business
  # knowing about, and time-tracking DROPs the real ones on its way in, which
  # would take the schema out from under whatever ran next.
  case "$name" in
    design-routes|time-tracking) src="" ;;
    *) src=" TEMPLATE $TEMPLATE" ;;
  esac
  # A database that cannot be created is a failure, not a skip. A skip that
  # exits zero is how a job goes green having run nothing, which is the bug
  # this whole script exists to stop happening again.
  if ! admin "CREATE DATABASE $db$src" >/tmp/omi-dbtest-create.log 2>&1; then
    echo "FAIL (could not create $db)"
    sed 's/^/    /' /tmp/omi-dbtest-create.log | head -2
    fail=$((fail + 1)); failed+=("$name"); continue
  fi
  start=$SECONDS
  out=$(DB_NAME="$db" node "$f" 2>&1); rc=$?
  admin "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1
  if [ "$rc" -eq 0 ]; then
    echo "ok ($((SECONDS-start))s)"; pass=$((pass + 1))
  else
    echo "FAIL ($((SECONDS-start))s)"
    echo "$out" | grep -E 'FAIL|Error|error:|THREW|needs a database' | head -4 | sed 's/^/    /'
    fail=$((fail + 1)); failed+=("$name")
  fi
done

admin "DROP DATABASE IF EXISTS $TEMPLATE" >/dev/null 2>&1
echo
echo "$pass passed, $fail failed"
[ "$fail" -gt 0 ] && echo "failed: ${failed[*]}"
exit "$fail"
