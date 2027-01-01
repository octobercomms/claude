// The remotion API the platform actually calls has to keep existing.
//
// Three functions carry the whole A/C/G render path — bundle() from
// @remotion/bundler, selectComposition() and renderMedia() from
// @remotion/renderer — and they are called from exactly one file,
// src/services/remotionRender.js. The declared range is `^4.0.0`, so npm is
// free to move remotion by seventy patch releases on any `npm install`, and
// 4.0.481 -> 4.0.551 did exactly that.
//
// What makes that worth a guard is the shape of the failure. An option that
// gets renamed out from under us (the real worry here was `imageFormat`
// splitting into `videoImageFormat`/`stillImageFormat`) does not throw: the
// unknown key is ignored and the render silently uses a default. So rather
// than hardcode the option list, this reads the keys the service actually
// passes out of its own source and asserts the installed renderer still
// destructures each one. Add an option to the service and it gets checked
// here for free.
//
// What this does NOT cover: an actual render. That needs a browser and about
// fifty seconds, and it is a manual step — docs/corbel/dependency-audit.md has
// the probe and the measured before/after. This file is the cheap half that
// runs on every PR.
//
//   node tests/remotion-contract.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const BACKEND = path.join(__dirname, '..');
const SERVICE = path.join(BACKEND, 'src/services/remotionRender.js');
const ENTRY = path.join(BACKEND, 'remotion/index.jsx');

let failed = 0;
let note = '';
function check(name, fn) {
  note = '';
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
  if (note) console.log(`       ${note}`);
}

const serviceSrc = fs.readFileSync(SERVICE, 'utf8');

// Pull the object literal passed to a call in the service, and return its
// top-level keys. Good enough for the three flat option objects here.
function optionsPassedTo(fnName) {
  const at = serviceSrc.indexOf(`${fnName}({`);
  assert.notStrictEqual(at, -1, `the service no longer calls ${fnName}({...}) — this test is reading the wrong file`);
  const open = serviceSrc.indexOf('{', at);
  let depth = 0, end = -1;
  for (let i = open; i < serviceSrc.length; i++) {
    if (serviceSrc[i] === '{') depth++;
    else if (serviceSrc[i] === '}' && --depth === 0) { end = i; break; }
  }
  assert.ok(end > open, `could not find the end of the ${fnName} options object`);
  const body = serviceSrc.slice(open + 1, end);
  // Split on the commas that separate properties — the ones at depth zero,
  // not those inside a nested value — then take the key off each piece.
  // Two earlier versions of this got miscounted: one regex over the whole
  // body consumes the comma the next key needs as its delimiter and finds
  // every other key, and a per-line parse misses `{ a, b, c }` on one line.
  // Hence the length assertions at each call site: a parser that silently
  // finds fewer keys than the code passes would make this whole file pass
  // while checking nothing.
  const parts = [];
  let nest = 0, start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if ('{[('.includes(c)) nest++;
    else if ('}])'.includes(c)) nest--;
    else if (c === ',' && nest === 0) { parts.push(body.slice(start, i)); start = i + 1; }
  }
  parts.push(body.slice(start));
  return parts
    .map(p => /^\s*([a-zA-Z_$][\w$]*)\s*[:,]?\s*$|^\s*([a-zA-Z_$][\w$]*)\s*:/.exec(p.replace(/\/\/[^\n]*/g, '')))
    .filter(Boolean).map(m => m[1] || m[2]);
}

// A key counts as declared if any of the renderer's published type files
// declares it: the option types are assembled from several files, and
// selectComposition reaches inputProps through RequiredInputPropsInV5.
function declaredAnywhere(distDir, key) {
  const re = new RegExp(`\\b${key}\\??\\s*:`);
  for (const f of fs.readdirSync(distDir)) {
    if (!f.endsWith('.d.ts')) continue;
    if (re.test(fs.readFileSync(path.join(distDir, f), 'utf8'))) return true;
  }
  return false;
}

check('the three functions the service calls still exist', () => {
  const { bundle } = require('@remotion/bundler');
  const { selectComposition, renderMedia } = require('@remotion/renderer');
  assert.strictEqual(typeof bundle, 'function', 'bundle is gone from @remotion/bundler');
  assert.strictEqual(typeof selectComposition, 'function', 'selectComposition is gone from @remotion/renderer');
  assert.strictEqual(typeof renderMedia, 'function', 'renderMedia is gone from @remotion/renderer');
});

check('bundler and renderer are on the same version', () => {
  // Remotion requires its packages to match exactly; a mismatch produces
  // errors a long way from the cause.
  const v = p => JSON.parse(fs.readFileSync(path.join(BACKEND, 'node_modules', p, 'package.json'), 'utf8')).version;
  const versions = { remotion: v('remotion'), bundler: v('@remotion/bundler'), renderer: v('@remotion/renderer') };
  const distinct = [...new Set(Object.values(versions))];
  assert.strictEqual(distinct.length, 1, `remotion packages disagree: ${JSON.stringify(versions)}`);
  note = `all three on ${distinct[0]}`;
});

check('every option the service passes to renderMedia is still accepted', () => {
  const { renderMedia } = require('@remotion/renderer');
  // The compiled function destructures its options in the signature, so the
  // accepted names are readable without calling it.
  const src = renderMedia.toString();
  const passed = optionsPassedTo('renderMedia');
  assert.ok(passed.length >= 7, `only found ${passed.length} options in the service call: ${passed}`);
  for (const key of passed) {
    assert.ok(new RegExp(`[{,]\\s*${key}\\s*[,:}=]`).test(src),
      `the service passes ${key} to renderMedia, but the installed renderer no longer destructures it — `
      + 'it will be ignored and the render will quietly use a default');
  }
  note = `checked: ${passed.join(', ')}`;
});

check('imageFormat has not been split into videoImageFormat/stillImageFormat', () => {
  // The specific rename that would silently change every render. If remotion
  // ever does this, the check above catches the loss of imageFormat and this
  // one says what replaced it.
  const { renderMedia } = require('@remotion/renderer');
  const src = renderMedia.toString();
  assert.ok(/[{,]\s*imageFormat\s*[,:}=]/.test(src), 'imageFormat is no longer a renderMedia option');
  assert.ok(!/[{,]\s*videoImageFormat\s*[,:}=]/.test(src),
    'renderMedia now takes videoImageFormat — imageFormat may be deprecated, check which one wins before trusting output');
});

check('bundle still takes webpackOverride and still resolves to a serve URL string', () => {
  const dts = fs.readFileSync(path.join(BACKEND, 'node_modules/@remotion/bundler/dist/bundle.d.ts'), 'utf8');
  const passed = optionsPassedTo('bundle');
  for (const key of passed) {
    assert.ok(new RegExp(`\\b${key}\\??:`).test(dts),
      `the service passes ${key} to bundle(), which is not in its published options`);
  }
  assert.ok(/export declare function bundle\(\.\.\.args: BundleArguments\): Promise<string>/.test(dts)
    || /bundle[^\n]*Promise<string>/.test(dts),
    'bundle() no longer resolves to a string; ensureBundle() passes the result straight to selectComposition as serveUrl');
  note = `checked: ${passed.join(', ')}`;
});

check('selectComposition still accepts what the service gives it', () => {
  const dist = path.join(BACKEND, 'node_modules/@remotion/renderer/dist');
  const dts = fs.readFileSync(path.join(dist, 'select-composition.d.ts'), 'utf8');
  const passed = optionsPassedTo('selectComposition');
  assert.ok(passed.length >= 3, `expected serveUrl, id and inputProps, found ${passed}`);
  for (const key of passed) {
    assert.ok(declaredAnywhere(dist, key), `selectComposition no longer declares ${key}`);
  }
  note = `checked: ${passed.join(', ')}`;
  // The service does `{...composition, durationInFrames: n}` and then reads
  // fps/width/height back off it, so the result has to stay a plain object.
  assert.ok(/Promise<VideoConfig>/.test(dts), 'selectComposition no longer resolves to a VideoConfig');
  for (const field of ['durationInFrames', 'fps', 'width', 'height']) {
    const used = new RegExp(`\\b${field}\\b`).test(serviceSrc);
    assert.ok(used, `the service stopped using ${field}; update this check`);
  }
});

check('every composition the service names is registered in the remotion entry', () => {
  const entry = fs.readFileSync(ENTRY, 'utf8');
  const registered = [...entry.matchAll(/id=["']([^"']+)["']/g)].map(m => m[1]);
  const named = [...serviceSrc.matchAll(/compositionId = '([^']+)'/g)].map(m => m[1]);
  const reel = /compositionId: '([^']+)'/.exec(serviceSrc);
  if (reel) named.push(reel[1]);
  assert.ok(named.length >= 4, `expected the four A/C/G/reel ids, found ${named}`);
  for (const id of named) {
    assert.ok(registered.includes(id),
      `the service renders "${id}" but remotion/index.jsx registers only ${registered.join(', ')}`);
  }
  note = `${named.join(', ')} all registered`;
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed — the remotion API the service calls is intact');
