#!/usr/bin/env bash
# Every .db test, each against its own copy of the real schema.
#
#   bash tests/run-db-tests.sh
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
#
# Worth knowing: composition-batches runs twenty-six real renders through
# ffmpeg and takes minutes rather than seconds. It is not stuck.
set -u
cd "$(dirname "$0")/.."

HOST=${DB_HOST:-localhost}
PORT=${DB_PORT:-5432}
USER=${DB_USER:-postgres}
export PGPASSWORD=${DB_PASSWORD:-}
TEMPLATE=${OMI_DB_TEMPLATE:-omi_dbtest_template}

psql_admin() { psql -h "$HOST" -p "$PORT" -U "$USER" -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

echo "Building the schema into $TEMPLATE…"
psql_admin -c "DROP DATABASE IF EXISTS $TEMPLATE" >/dev/null 2>&1
if ! psql_admin -c "CREATE DATABASE $TEMPLATE" >/dev/null 2>&1; then
  echo "Could not create $TEMPLATE on $HOST:$PORT as $USER — is Postgres running?"
  exit 1
fi
if ! DB_HOST="$HOST" DB_PORT="$PORT" DB_USER="$USER" DB_NAME="$TEMPLATE" node migrations/run.js >/tmp/omi-dbtest-migrate.log 2>&1; then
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
  if ! psql_admin -c "CREATE DATABASE $db$src" >/dev/null 2>&1; then
    echo "SKIP (could not create $db)"; continue
  fi
  start=$SECONDS
  out=$(DB_HOST="$HOST" DB_PORT="$PORT" DB_USER="$USER" DB_NAME="$db" node "$f" 2>&1); rc=$?
  psql_admin -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1
  if [ "$rc" -eq 0 ]; then
    echo "ok ($((SECONDS-start))s)"; pass=$((pass + 1))
  else
    echo "FAIL ($((SECONDS-start))s)"
    echo "$out" | grep -E 'FAIL|Error|error:|THREW|needs a database' | head -4 | sed 's/^/    /'
    fail=$((fail + 1)); failed+=("$name")
  fi
done

psql_admin -c "DROP DATABASE IF EXISTS $TEMPLATE" >/dev/null 2>&1
echo
echo "$pass passed, $fail failed"
[ "$fail" -gt 0 ] && echo "failed: ${failed[*]}"
exit "$fail"
