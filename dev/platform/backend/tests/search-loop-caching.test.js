/**
 * Every Claude call that declares a server-side tool, checked for a cache
 * breakpoint.
 *
 * A web_search / web_fetch call looks like one request and bills like many.
 * The tool runs at Anthropic's end, so the model searches, reads, thinks and
 * searches again inside a single `messages.create`, and every one of those
 * internal turns re-reads the whole transcript so far. That is why one market
 * call in tender/sources/webSearch.js billed ~250k input tokens and one
 * journalistScout call ~164k, against prompts of about 1k.
 *
 * Anthropic's fix for it is automatic but opt-in: "When your request has
 * prompt caching enabled and Claude uses a server tool such as web search,
 * web fetch, or code execution, the API automatically places a cache
 * breakpoint on the server tool result before running the next iteration of
 * the agentic loop... This behavior only applies when your request already
 * has at least one cache_control marker. Requests without prompt caching do
 * not receive the automatic breakpoint."
 * (docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching)
 *
 * So a single marker anywhere in the request turns the expensive part of the
 * loop into cache reads at a tenth of the price, and no marker leaves every
 * turn at full price. It is one line, it is invisible when missing, and
 * nothing else in the codebase would catch its removal — hence this test.
 *
 * It also fails when a NEW server-tool call site appears that is neither
 * marked nor listed below, so the next agent to add a search loop has to make
 * that choice on purpose.
 *
 *   node tests/search-loop-caching.test.js
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const SERVER_TOOL = /'(web_search|web_fetch|code_execution)_\d{8}'/;

// Call sites that must carry a breakpoint. The marker may be on the prompt
// block or on a cached system block (claude.js cacheableSystem) — either one
// counts as "caching enabled" for the automatic server-tool breakpoints.
const MUST_CACHE = [
  'services/tender/sources/webSearch.js',
  'services/journalistScout.js',
  'services/pressMediaResearch.js',
  'services/claude.js',
  'services/mediaAssistant.js',
];

// Call sites deliberately left without one, and why. A reason here is a
// decision on the record, not an exemption to copy.
const KNOWN_UNCACHED = {
  // Haiku 4.5 only caches a prefix of 4096 tokens or more; this prompt is a
  // few hundred, so a marker could never create an entry. The spend on this
  // feature is the per-search charge and 2 searches a call, not the prefix.
  'services/outletResolve.js':
    'Haiku 4.5 minimum cacheable prefix (4096) exceeds the whole prompt',
  // Same shape as journalistScout and the same fix would apply; it has not
  // run inside the cost window, so it is named rather than changed.
  'services/prospecting/research.js':
    'same shape as journalistScout — not yet changed, no spend in the window',
  // One web_fetch of one URL on demand. There is no second iteration to read
  // a cached prefix.
  'services/tender/addByUrl.js':
    'single fetch of one URL — no loop to cache across',
};

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** Files under src/ that declare a server-side tool, by path relative to src/. */
function serverToolFiles() {
  return walk(SRC)
    .filter(f => SERVER_TOOL.test(fs.readFileSync(f, 'utf8')))
    .map(f => path.relative(SRC, f).split(path.sep).join('/'))
    .sort();
}

/**
 * True when the file carries a cache breakpoint at all.
 *
 * Deliberately file-level rather than per-call: mediaAssistant.js declares its
 * tools as a module-level const 150 lines above the request that sends them,
 * so proximity to the tool declaration proves nothing. What this has to catch
 * is the marker being deleted or refactored away, and at file level it does.
 * A marker on a cached system block (claude.js cacheableSystem) counts the
 * same as one on the prompt — either enables caching for the request.
 */
function marked(rel) {
  const src = fs.readFileSync(path.join(SRC, rel), 'utf8');
  return /cache_control:\s*\{\s*type:\s*'ephemeral'\s*\}/.test(src)
    || /cacheableSystem\(/.test(src);
}

describe('server-tool calls and prompt caching', () => {
  it('every call site is either marked or listed with a reason', () => {
    const unaccounted = serverToolFiles()
      .filter(f => !MUST_CACHE.includes(f) && !(f in KNOWN_UNCACHED));
    assert.deepEqual(
      unaccounted, [],
      'a new web_search / web_fetch call site appeared. Without a cache_control '
      + 'marker every internal turn of its loop bills at full input price. Add '
      + 'one, or add the file to KNOWN_UNCACHED with the reason it cannot help:\n  '
      + unaccounted.join('\n  ')
    );
  });

  for (const rel of MUST_CACHE) {
    it(`${rel} keeps a cache breakpoint on its server-tool request`, () => {
      assert.ok(
        fs.existsSync(path.join(SRC, rel)),
        `${rel} has moved — update MUST_CACHE rather than deleting the check`
      );
      assert.ok(
        marked(rel),
        `${rel} declares a server tool with no cache_control in the same request. `
        + 'The API only inserts its own breakpoints between the loop\'s turns when '
        + 'the request already carries one, so removing the marker silently '
        + 'multiplies what this call costs.'
      );
    });
  }

  it('the listed exemptions still exist and still state a reason', () => {
    for (const [rel, reason] of Object.entries(KNOWN_UNCACHED)) {
      assert.ok(fs.existsSync(path.join(SRC, rel)), `${rel} no longer exists`);
      assert.ok(reason && reason.length > 20, `${rel} needs a real reason`);
    }
  });
});

describe('cacheNote', () => {
  const { cacheNote } = require('../src/services/costLog');

  it('says nothing when nothing was cached', () => {
    assert.equal(cacheNote({ input_tokens: 900 }), '');
    assert.equal(cacheNote(null), '');
  });

  it('reads the split cache_creation shape the server-tool writes use', () => {
    // The automatic breakpoints always write at the 5-minute TTL and report
    // under cache_creation.ephemeral_5m_input_tokens, so a reader that only
    // knows the flat field would show every one of them as zero.
    const note = cacheNote({
      cache_read_input_tokens: 182000,
      cache_creation: { ephemeral_5m_input_tokens: 14000, ephemeral_1h_input_tokens: 0 },
    });
    assert.equal(note, 'cache 182k read / 14k write');
  });

  it('reads the flat shape too', () => {
    assert.equal(
      cacheNote({ cache_read_input_tokens: 0, cache_creation_input_tokens: 2500 }),
      'cache 0 read / 3k write'
    );
  });
});
