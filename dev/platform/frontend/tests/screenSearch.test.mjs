// What the search box offers before it has asked the server anything.
//
// Screens are matched in the browser, which makes the ranking the one part of
// search that runs on every keystroke and the one part worth pinning down. The
// records half is tested server-side, against a real database.
//
//   node tests/screenSearch.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS, allScreens, navCtx } from '../src/nav/sections.js';
import { matchScreens, screenPathLabel, screenWhere } from '../src/nav/screenSearch.js';

// Every feature switched on, so the count below measures the product rather
// than one tenant's subscription. A section gated on a feature contributes no
// searchable screens without it, which is the point of the gate: see the
// separate test at the foot of this file.
const EVERY_FEATURE = Object.values(SECTIONS).map(s => s.feature).filter(Boolean);
// An admin with every feature: the widest context the product offers, so the
// count below measures the product and not one person's view of it.
const ALL = allScreens({ admin: true, features: EVERY_FEATURE });

test('every screen in the product is reachable by search', () => {
  // The count is the point: if a section stops contributing rows, search
  // quietly stops finding them and nothing else fails.
  const sections = new Set(ALL.map(s => s.sectionKey));
  assert.equal(sections.size, Object.keys(SECTIONS).length,
    `only ${sections.size} of ${Object.keys(SECTIONS).length} sections contribute screens`);
  assert.ok(ALL.length >= 80, `only ${ALL.length} screens — the panel holds more than that`);
  for (const s of ALL) {
    assert.ok(s.label && s.slug && s.section && s.scope, `incomplete screen: ${JSON.stringify(s)}`);
  }
});

test('typing a screen name puts that screen first', () => {
  for (const name of ['Coverage', 'Reports', 'Contacts', 'Connectors']) {
    const hits = matchScreens(name, ALL);
    assert.ok(hits.length, `"${name}" matched nothing`);
    assert.equal(hits[0].label, name,
      `"${name}" put ${hits[0].label} first (${screenPathLabel(hits[0])})`);
  }
});

// Produce → Studio was labelled "Video" until 9 November. The rename is right
// — the row is a studio, and a list of five rows all implying "video" is what
// made the agreed consolidation unreadable — but "video" is still the word an
// operator types. So it is a keyword on the row.
//
// The test measures the hazard rather than remembering it: it asserts the
// label really has no "video" in it, so the assertion below is proving the
// keyword works and not merely that the word is in the label.
test('a renamed screen is still found by the word people type for it', () => {
  const studio = ALL.find(s => s.tab === 'compose');
  assert.ok(studio, 'the composition editor has no screen entry');
  assert.equal(studio.label, 'Studio');
  assert.ok(!screenPathLabel(studio).toLowerCase().includes('video'),
    `the path already contains "video" (${screenPathLabel(studio)}), so this proves nothing`);

  for (const term of ['video', 'timeline', 'edit']) {
    const hits = matchScreens(term, ALL);
    assert.ok(hits.some(h => h.tab === 'compose'),
      `"${term}" did not find the Studio (got ${hits.map(h => h.label).join(', ') || 'nothing'})`);
  }

  // And keywords must not leak into what the palette prints beside a result.
  assert.equal(screenWhere(studio), 'Produce · Make');
});

test('a prefix beats a word that merely contains it', () => {
  // Both pairs are ones where the screen that merely CONTAINS the term is
  // declared earlier than the one that starts with it, so declaration order
  // and the ranking disagree. An earlier version of this test used 'rep' ->
  // Reports, where they happened to agree: dropping the sort entirely, and
  // flattening the prefix tier into the contains tier, both still passed.
  //
  //   're'  Measure contains it (first row in the product), Reports starts with it
  //   'boo' Facebook contains it, Booking starts with it
  //
  // 'ta' -> Tags was the second pair until 1 November, when the new Email
  // section gained a Tasks row. Tasks and Tags both START with 'ta', so the
  // case became prefix-versus-prefix decided by declaration order, which is
  // not the property this test exists for. Replaced rather than deleted: the
  // test needs two pairs where the contains-match is declared first, or
  // dropping the sort entirely still passes.
  //
  // The Tasks/Tags collision itself is a naming question, flagged for Daniel
  // rather than settled here.
  for (const [term, want] of [['re', 'Reports'], ['boo', 'Booking']]) {
    const hits = matchScreens(term, ALL);
    assert.ok(hits.length, `"${term}" matched nothing`);
    assert.equal(hits[0].label, want,
      `"${term}" put ${hits[0].label} first; ${want} starts with it and should lead`);
  }
});

test('a section name finds that section\'s screens', () => {
  const hits = matchScreens('earned', ALL, 20);
  assert.ok(hits.length >= 5, `"earned" found ${hits.length} screens`);
  assert.ok(hits.every(h => h.sectionKey === 'earned'),
    'a section term returned screens from another section');
});

test('two words are read as section plus screen', () => {
  // The way a screen is named out loud. Neither word is the whole phrase, so
  // without the all-words tier this matches nothing at all.
  const hits = matchScreens('earned coverage', ALL);
  assert.ok(hits.length, '"earned coverage" matched nothing');
  assert.equal(hits[0].label, 'Coverage');
  assert.equal(hits[0].sectionKey, 'earned');
});

test('one character runs nothing', () => {
  // A single letter matches most of the product; the palette would fill with
  // noise before anything has been said.
  assert.deepEqual(matchScreens('r', ALL), []);
  assert.deepEqual(matchScreens('', ALL), []);
  assert.deepEqual(matchScreens('   ', ALL), []);
});

test('the list is capped', () => {
  // "e" would match almost everything if it ran; "re" matches plenty.
  assert.ok(matchScreens('re', ALL, 8).length <= 8);
  assert.ok(matchScreens('re', ALL, 3).length <= 3);
});

test('a read-only login cannot find a screen its nav would hide', () => {
  // The agency-only rows are gated with `when` in sections.js. Search gates on
  // the same ctx, or it becomes a way around the panel.
  const agencyScreens = allScreens({ readOnly: false });
  const clientScreens = allScreens({ readOnly: true });
  assert.ok(clientScreens.length < agencyScreens.length,
    'a read-only login sees the same screens as the agency — the ctx is not being applied');
  // Compared on section AND slug, because a slug is only unique within its
  // section: 'forms' is a screen of both Dashboard/Setup (agency-only) and
  // Convert (everyone). Matching on the slug alone reads the surviving Convert
  // row as the hidden Dashboard one and reports a leak that is not there.
  // Which is also why the palette prints the path beside every title.
  const visible = new Set(clientScreens.map(s => `${s.sectionKey}:${s.slug}`));
  const gated = agencyScreens.filter(a => !visible.has(`${a.sectionKey}:${a.slug}`));
  assert.ok(gated.length, 'no screen is agency-only — the `when` gates have gone');
  for (const s of gated) {
    const reached = matchScreens(s.label, clientScreens, 50)
      .filter(h => h.sectionKey === s.sectionKey && h.slug === s.slug);
    assert.deepEqual(reached, [], `a read-only login can search its way to ${screenPathLabel(s)}`);
  }
});

test('every match carries a path that can be built', () => {
  // The palette navigates to `section.base(clientId)` plus the slug. A match
  // with no base, or a client section whose base ignores the id, navigates
  // nowhere.
  for (const h of matchScreens('re', ALL, 50)) {
    assert.equal(typeof h.section.base, 'function', `${h.label} has no base()`);
    const href = h.scope === 'client' ? h.section.base('abc') : h.section.base();
    assert.ok(href.startsWith('/'), `${h.label} built a relative path: ${href}`);
    if (h.scope === 'client') {
      assert.ok(href.includes('abc'), `${h.label} is client-scoped but its base drops the id`);
    }
  }
});

// ── Credentials ───────────────────────────────────────────────────────────
// Search covered the record tables and the 91 screens. A credential is in
// neither, so "n8n" found nothing although the field is on Settings →
// Connections → Other. The account lead: "So i don't think it's searching
// enough."

import { matchSettings } from '../src/nav/screenSearch.js';
import { settingsEntries, KEY_GROUPS, SUBTAB_CATS } from '../src/settings/catalogue.js';

test('the reported query finds the field', () => {
  const hits = matchSettings('n8n', settingsEntries());
  assert.ok(hits.length, 'n8n found nothing');
  assert.equal(hits[0].key, 'N8N_WEBHOOK_BASE_URL');
  // 'other' until the 31 Oct restructure dissolved that screen; n8n is on
  // Integrations now. The assertion is unchanged in substance: the row has to
  // point at the screen that actually renders the field.
  assert.equal(hits[0].slug, 'integrations');
});

test('a credential is findable by its label, its variable name and its group', () => {
  const all = settingsEntries();
  // What it is called on screen.
  assert.ok(matchSettings('moz', all).some(e => e.key === 'MOZ_API_TOKEN'));
  // What somebody pasting a key has in their clipboard.
  assert.ok(matchSettings('MOZ_API_TOKEN', all).some(e => e.key === 'MOZ_API_TOKEN'));
  // How you look for a thing whose name you have forgotten.
  assert.ok(matchSettings('ecommerce', all).length, 'the category is not searchable');
});

test('an exact label beats a partial one', () => {
  const all = settingsEntries();
  const hits = matchSettings('claude api key', all);
  assert.equal(hits[0].key, 'CLAUDE_API_KEY');
});

test('two words both have to appear', () => {
  const all = settingsEntries();
  assert.ok(matchSettings('anthropic admin', all).some(e => e.key === 'ANTHROPIC_ADMIN_KEY'));
  assert.deepEqual(matchSettings('anthropic bicycle', all), []);
});

test('one character matches nothing, as with screens', () => {
  assert.deepEqual(matchSettings('a', settingsEntries()), []);
  assert.deepEqual(matchSettings('', settingsEntries()), []);
});

test('every credential offered has a screen that renders it', () => {
  // A row that goes nowhere is worse than no row. Each entry's slug has to be
  // a real sub-tab, and that sub-tab has to show the entry's category.
  for (const e of settingsEntries()) {
    assert.ok(SUBTAB_CATS[e.slug], `${e.key} points at sub-tab '${e.slug}', which does not exist`);
    assert.ok(SUBTAB_CATS[e.slug].includes(e.category),
      `${e.key} points at '${e.slug}', which does not show the ${e.category} category`);
  }
});

test('every key in the catalogue is offered, or deliberately not', () => {
  // A group whose category belongs to no sub-tab renders nowhere, so it is
  // skipped on purpose. Anything else missing is a gap.
  const offered = new Set(settingsEntries().map(e => e.key));
  const renderable = KEY_GROUPS.filter(g =>
    Object.values(SUBTAB_CATS).some(cats => cats.includes(g.category)));
  for (const g of renderable) {
    for (const k of g.keys || []) {
      assert.ok(offered.has(k.key), `${k.key} renders on a settings screen but search cannot find it`);
    }
  }
});

test('no credential value is ever in what search matches on', () => {
  // The catalogue holds labels and placeholders, never values — values live
  // encrypted in platform_settings and arrive masked. If a placeholder ever
  // carried a real key, this is where it would leak into a search index.
  for (const e of settingsEntries()) {
    assert.doesNotMatch(e.terms, /sk-ant-api|sk-ant-admin|rk_live_|sk_live_/,
      `${e.key}'s searchable text looks like it contains a real credential`);
  }
});

test('a credential whose category renders nowhere is not offered', () => {
  // Every group in the real catalogue belongs to a sub-tab, so this is the
  // only way to reach the guard. Without it, a group added without a sub-tab
  // would be findable and then open a screen that does not show it.
  const orphan = [{
    title: 'Nowhere', category: 'Not A Category',
    keys: [{ key: 'ORPHAN_KEY', label: 'Orphan key' }],
  }];
  assert.deepEqual(settingsEntries(orphan), []);
  // And a group that does belong is still offered, so the guard is not
  // rejecting everything.
  const real = [{
    title: 'AI models', category: 'AI',
    keys: [{ key: 'REAL_KEY', label: 'Real key' }],
  }];
  assert.equal(settingsEntries(real).length, 1);
});

test('an exact match outranks a longer label that merely starts with it', () => {
  // Without the exact tier this ordering falls to the alphabetical tie-break,
  // which put the wrong row first for any label that is the prefix of
  // another. Synthetic, because the real catalogue happens not to contain
  // such a pair today and a test that depends on that is a test that breaks
  // when somebody adds a key.
  const groups = [{
    title: 'AI models', category: 'AI',
    keys: [
      { key: 'A_LONGER', label: 'Moz API token for agencies' },
      { key: 'B_EXACT', label: 'Moz' },
    ],
  }];
  const hits = matchSettings('moz', settingsEntries(groups));
  assert.equal(hits[0].key, 'B_EXACT', hits.map(h => h.label).join(' | '));
});

test('credentials rank prefix, then contains, then group', () => {
  // The ranking is the part worth testing, and the earlier assertions only
  // checked that a match was found at all: three mutations of the tiers and
  // one that reversed the sort all passed unnoticed.
  //
  // The labels are chosen so alphabetical order *opposes* tier order. The
  // first attempt used 'Fax API key', 'Outbound fax token' and 'Transport
  // endpoint', where A-to-Z happens to produce the same sequence as the
  // tiers — so deleting either tier changed nothing and the test passed on
  // code that no longer ranked at all.
  const groups = [
    { title: 'Fax tooling', category: 'AI', keys: [
      // tier 3: the term is only in the group title. Sorts first of the three.
      { key: 'GROUP_ONLY', label: 'Abacus endpoint' },
    ] },
    { title: 'AI models', category: 'AI', keys: [
      // tier 1: the label starts with it. Sorts last of the three.
      { key: 'PREFIX', label: 'Fax API key' },
      // tier 2: the label contains it, not at the start.
      { key: 'CONTAINS', label: 'Admin fax token' },
    ] },
  ];
  const hits = matchSettings('fax', settingsEntries(groups));
  assert.deepEqual(hits.map(h => h.key), ['PREFIX', 'CONTAINS', 'GROUP_ONLY'],
    hits.map(h => `${h.key}:${h.label}`).join(' | '));
});

test('the limit keeps the palette short', () => {
  const keys = Array.from({ length: 12 }, (_, i) => ({ key: `K${i}`, label: `Fax key ${i}` }));
  const groups = [{ title: 'AI models', category: 'AI', keys }];
  assert.equal(matchSettings('fax', settingsEntries(groups)).length, 5);
  assert.equal(matchSettings('fax', settingsEntries(groups), 2).length, 2);
});

test('a credential row says which provider it belongs to', () => {
  const by = Object.fromEntries(settingsEntries().map(e => [e.key, e]));
  // "API token" on its own is three identical rows once Moz, SAM.gov and
  // PageSpeed are configured.
  assert.equal(by.MOZ_API_TOKEN.title, 'Moz · API token');
  // And a label that already names the provider is not made to say it twice.
  assert.equal(by.CLAUDE_API_KEY.title, 'Claude API Key');
  assert.equal(by.OPENAI_API_KEY.title, 'OpenAI API Key');
});

test('the provider is matched on whole words, not substrings', () => {
  // 'Moz' inside 'Amazon' is the trap: a substring test calls every Amazon
  // key a Moz key and then hides the provider from the row.
  const groups = [{
    title: 'Moz', category: 'SEO',
    keys: [{ key: 'AMZ', label: 'Amazon SES region' }],
  }];
  assert.equal(settingsEntries(groups)[0].title, 'Moz · Amazon SES region');
});

test('a group whose name is only generic words does not prefix the row', () => {
  // "API keys" identifies nothing, so prefixing with it adds length and no
  // information.
  const groups = [{
    title: 'API keys', category: 'AI',
    keys: [{ key: 'X', label: 'Secret' }],
  }];
  assert.equal(settingsEntries(groups)[0].title, 'Secret');
});


// The other half of the gate, and the reason the constant above exists. A
// section switched off for this tenant must contribute nothing to search, or
// the menu is gone and the screens are still findable by typing their name,
// which is the trace that gets missed. Accounts is the live case: switched off
// for every tenant on 1 Jan 2027, so with no features it is absent, and with
// its own feature it returns.
test('a section switched off for the tenant is not searchable', () => {
  const gated = Object.values(SECTIONS).filter(s => s.feature);
  assert.ok(gated.length, 'no gated sections, so this test is asserting nothing');

  for (const section of gated) {
    const without = allScreens({ features: [] });
    assert.ok(!without.some(s => s.sectionKey === section.key),
      `${section.key} is searchable with its feature off`);

    const with_ = allScreens({ features: [section.feature] });
    assert.ok(with_.some(s => s.sectionKey === section.key),
      `${section.key} is NOT searchable with its feature on, so the gate is stuck shut`);
  }
});

// An absent features list is the state while /api/auth/me is in flight. It must
// read as "no features", not "all of them", or a gated section flashes into the
// results on load.
test('an absent features list hides gated sections rather than showing them', () => {
  const gated = Object.values(SECTIONS).filter(s => s.feature).map(s => s.key);
  for (const ctx of [{}, { features: undefined }, { features: null }]) {
    const keys = new Set(allScreens(ctx).map(s => s.sectionKey));
    for (const k of gated) {
      assert.ok(!keys.has(k), `${k} is searchable with ctx ${JSON.stringify(ctx)}`);
    }
  }
});


// The rail, the section panel and search must agree about who gets into Open
// calls. They did not: the rail checked role === 'admin' and the rows checked
// agencyOnly (which only excludes the `client` role), so a VIEWER was offered
// all four screens in the panel and in search with no rail entry to return by.
// An account lead could follow an alert email in, work the screen, and never
// find it again. Pinned here because it is a disagreement between files, which
// is the one thing this nav cannot see in itself.
test('a viewer is not offered Open calls, matching the rail', () => {
  const searchable = (user) => new Set(allScreens(navCtx(user)).map(s => s.sectionKey));

  assert.ok(!searchable({ role: 'viewer' }).has('opencalls'),
    'a viewer is offered Open calls in search but gets no rail entry for it');
  assert.ok(!searchable({ role: 'client' }).has('opencalls'),
    'a client login is offered Open calls');
  assert.ok(searchable({ role: 'admin' }).has('opencalls'),
    'an admin is NOT offered Open calls, so the gate is stuck shut');
});

// navCtx is the single answer to "who is this and what do they have". Any nav
// surface computing either fact for itself is how the rail and the rows drifted
// apart in the first place.
test('navCtx reports role and features, not just readOnly', () => {
  const ctx = navCtx({ role: 'admin', features: ['accounts'] });
  assert.equal(ctx.admin, true);
  assert.deepEqual(ctx.features, ['accounts']);
  assert.equal(navCtx({ role: 'viewer' }).admin, false);
  assert.equal(navCtx({ role: 'client' }).readOnly, true);
  // No user at all, which is the signed-out and still-loading case.
  assert.equal(navCtx(undefined).admin, false);
  assert.deepEqual(navCtx(undefined).features, []);
});
