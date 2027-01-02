// Open calls (Opportunity Radar), driven.
//
// This module exists because an open call reached a membership inbox nobody was
// reading, so a screen that renders nothing is the same failure in a new place.
// Every static check can pass on a page that throws on mount: the section is in
// nav/sections.js, the route is in App.jsx, the rail links to it, and the page
// is blank.
//
// Beyond "it rendered", four things are asserted because each is the kind of
// wrong that looks fine in a screenshot:
//
//   the stored match reason is on the screen, not just the score — the reason
//   is the part that makes matching worth building rather than buying, and a
//   score on its own invites deciding by colour;
//
//   an item with no readable deadline sorts to the TOP and is marked, because
//   those are the ones the engine cannot chase and burying them repeats the
//   original failure;
//
//   a client with no owner cannot be marked entering, since a commitment with
//   nobody to chase sends no reminders at all;
//
//   declining actually sends a PATCH and the row changes — a fixture read back
//   from a frozen stub would pass against a screen that sent nothing.
import pw, { artifact } from './pw.mjs';

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const B = 'http://127.0.0.1:4599';
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  ' + x : ''}`); };
const errs = [];

// This drive declines a match, so the stub does not end where it began.
await fetch(`${B}/__opp/reset`).catch(() => {});

const main = () => 'div.app-main, .app-main';

// ── Every row opens a screen ────────────────────────────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('rows: ' + e.message));

  for (const [slug, heading] of [
    ['radar', 'Radar'],
    ['this-week', 'This week'],
    ['clients', 'Clients & owners'],
    ['sources', 'Sources'],
  ]) {
    await page.goto(`${B}/open-calls/${slug}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    const seen = await page.evaluate(() => {
      const m = document.querySelector('.app-main') || document.body;
      return { h1: m.querySelector('h1')?.textContent?.trim() || '', text: (m.innerText || '').trim().length };
    });
    ok(seen.h1 === heading, `/open-calls/${slug} opens and names itself`, seen.h1 || '(no h1)');
    ok(seen.text > 150, `/open-calls/${slug} has a body`, `${seen.text} chars`);
  }

  await page.goto(`${B}/open-calls`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const dflt = await page.evaluate(() => document.querySelector('.app-main h1')?.textContent?.trim() || '');
  ok(dflt === 'Radar', '/open-calls defaults to the radar, not the digest', dflt);
  await page.close();
}

// ── The radar shows the reasoning, not only the score ───────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('radar: ' + e.message));
  await page.goto(`${B}/open-calls/radar`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  const text = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);

  ok(/Architecture in India showcase/.test(text), 'the India showcase is on the screen');
  ok(/Oculi Mundi/.test(text), 'the eligible client is named on the row');
  ok(/Built work in Rajasthan/.test(text), 'the stored reason is on the screen, not only the score');
  ok(/0\.88/.test(text), 'the score is printed as a number');
  ok(/RIBA/.test(text), 'the issuing body is named');

  // The standing line is the only thing on the page that can say whether the
  // radar is actually running. A screen full of stale rows looks identical to
  // a screen full of fresh ones.
  ok(/sources/.test(text) && /last read/.test(text), 'the standing line reports when the sources were last read');
  ok(/1 under-reporting/.test(text), 'a source that is not reporting cleanly is counted');
  ok(/1 client not covered/.test(text), 'a client the radar cannot match is counted');

  // Atlas is below the 0.6 threshold, so it must not be in the decision queue.
  ok(!/Interiors only and no India work/.test(text),
    'a client below the threshold is not in the decision queue');
  ok(/1 other client scored against this/.test(text),
    'the client below the line is counted on the row rather than hidden outright');

  // ── a count and the rows under it are in the same unit ───────────────────
  //
  // The defect this pins: "Closing soon" was counted per match and filtered per
  // call, so one call closing in ten days with four clients scored showed one
  // row under a chip reading (4). The empty state printed the server's own
  // opportunity-level count beside it, so "Closing soon (0)" and "1 closing
  // within a fortnight" were on screen together, both true, computed
  // differently.
  const chipText = () => page.evaluate(() => [...document.querySelectorAll('.app-main .filter-tab')]
    .map(b => b.textContent.replace(/\s+/g, ' ').trim()));
  const chips = await chipText();
  ok(chips.some(c => /^Needs a decision\s*\d+ client/.test(c)),
    'the decision count is on the filter, and says it counts clients', chips.join(' | '));
  ok(chips.some(c => /^Needs a person\s*\d+ call/.test(c)),
    'and the per-call filter says it counts calls', chips.join(' | '));

  const rowsFor = async (label) => {
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
    await page.waitForTimeout(500);
    return page.evaluate(() => {
      const main = document.querySelector('.app-main');
      // A band is a direct child of the list card.
      const card = [...main.querySelectorAll('.card')].find(c => c.querySelector('.row-trigger'));
      return card ? card.children.length : 0;
    });
  };
  for (const [label, key] of [['Needs a person', 'person'], ['Closing soon', 'soon']]) {
    const n = await rowsFor(label);
    const chip = (await chipText()).find(c => c.startsWith(label)) || '';
    const claimed = Number((chip.match(/(\d+) calls?/) || [])[1]);
    ok(n === claimed, `${key}: the chip's count equals the rows it filters`, `chip ${claimed}, rows ${n}`);
  }

  await page.getByRole('button', { name: /^Needs a decision/ }).click();
  await page.waitForTimeout(400);

  const pressed = await page.evaluate(() => [...document.querySelectorAll('.app-main .filter-tab')]
    .map(b => b.getAttribute('aria-pressed')));
  ok(pressed.filter(v => v === 'true').length === 1 && pressed.every(v => v !== null),
    'the selected filter is announced, not carried by colour alone', pressed.join(','));

  await page.close();
}

// ── The threshold shows what is stored, and only writes when asked ─────────
//
// Measured defects this pins: the control was an uncontrolled defaultValue, so
// it rendered its own 0.6 fallback and never updated when the real value
// arrived; and it wrote on blur, so focusing it and pressing Tab, touching
// nothing, changed what the whole agency gets alerted about.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('threshold: ' + e.message));
  await page.goto(`${B}/open-calls/radar`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  const standing = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/matching at 0\.55/.test(standing), 'the standing line reports the stored threshold', standing.slice(0, 120));

  await page.getByRole('button', { name: 'Near misses' }).click();
  await page.waitForTimeout(600);

  const box = page.locator('.app-main input[type="number"]');
  ok(await box.inputValue() === '0.55',
    'the threshold box shows the stored value, not the page\'s own fallback', await box.inputValue());

  // Focus it, change nothing, tab away. Nothing may be sent.
  const writes = [];
  page.on('request', r => { if (r.method() === 'PATCH' && /settings/.test(r.url())) writes.push(r.url()); });
  await box.focus();
  await page.keyboard.press('Tab');
  await page.waitForTimeout(800);
  ok(writes.length === 0, 'tabbing out of it writes nothing', `${writes.length} writes`);

  // And an explicit save does write, and says what it changed.
  await box.fill('0.7');
  await page.getByRole('button', { name: 'Save the threshold' }).click();
  await page.waitForTimeout(900);
  ok(writes.length === 1, 'pressing Save does write, once', `${writes.length} writes`);
  const after = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/matching at 0\.7/.test(after), 'and the standing line follows it');
  await page.close();
  await fetch(`${B}/__opp/reset`).catch(() => {});
}

// ── A dead link says so rather than reading for ever ───────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('deadlink: ' + e.message));
  await page.goto(`${B}/open-calls/radar?call=o999`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const t = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/no longer here/i.test(t), 'an alert about a call since deleted says so', t.slice(0, 160));
  ok(!/Reading…/.test(t), 'and does not sit on a permanent fake loading state');
  await page.close();
}

// ── A selection the filter excludes has a route out ────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('orphan: ' + e.message));
  // o2's only match is `entering`, so the default "Needs a decision" excludes it.
  await page.goto(`${B}/open-calls/radar?call=o2`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const t = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/not in this filter/.test(t), 'the list says the open call is not in this filter', t.slice(0, 200));
  await page.getByRole('button', { name: 'Close the pane' }).click();
  await page.waitForTimeout(500);
  ok(!/call=o2/.test(page.url()), 'and closing the pane clears the selection', page.url());
  await page.close();
}

// ── Switching a source off has to say why ──────────────────────────────────
//
// digest.sourceTrouble() only reports an inactive source when a reason is
// stored, so a one-click switch-off created exactly the silence this module
// exists to remove.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('switchoff: ' + e.message));
  await page.goto(`${B}/open-calls/sources`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  const sent = [];
  page.on('request', r => { if (r.method() === 'PATCH') sent.push(r.url()); });
  await page.getByRole('button', { name: 'Switch off' }).first().click();
  await page.waitForTimeout(400);
  const asked = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/digest reports switched-off sources/.test(asked), 'it asks why, and says why it is asking');
  ok(sent.length === 0, 'and sends nothing until a reason is given', sent.join(' | '));

  await page.getByRole('button', { name: 'Switch it off' }).click();
  await page.waitForTimeout(600);
  ok(sent.length === 0, 'an empty reason is refused on the screen, not at the server', sent.join(' | '));

  await page.locator('.app-main input[placeholder^="Why"]').fill('paywalled since December');
  await page.getByRole('button', { name: 'Switch it off' }).click();
  await page.waitForTimeout(900);
  ok(sent.length === 1, 'with a reason it is sent', sent.join(' | '));
  const done = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/paywalled since December/.test(done), 'and the reason is on the row where the digest will read it');
  await page.close();
  await fetch(`${B}/__opp/reset`).catch(() => {});
}

// ── An item with no readable deadline is not buried ─────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('nulls: ' + e.message));
  await page.goto(`${B}/open-calls/radar`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  // "Everything", so both the dated and the undated item are in one list.
  await page.getByRole('button', { name: 'Everything' }).click();
  await page.waitForTimeout(500);

  const order = await page.evaluate(() => {
    const t = (document.querySelector('.app-main') || document.body).innerText;
    return { civic: t.indexOf('Civic Trust Awards'), india: t.indexOf('Architecture in India') };
  });
  ok(order.civic >= 0 && order.india >= 0 && order.civic < order.india,
    'the item with no readable deadline sorts above the dated one', JSON.stringify(order));

  const flags = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/No deadline stated/.test(flags), 'a missing deadline says so rather than showing blank');
  ok(/Deadline unread/.test(flags), 'the flagged item is marked for a person to read');
  ok(/Not read yet/.test(flags), 'an unextracted item is marked, so its listing title is not trusted');

  await page.close();
}

// ── Entering needs an owner; declining is one click ─────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('decide: ' + e.message));
  await page.goto(`${B}/open-calls/radar?call=o1`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const detail = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  // The label is set in small caps, so innerText comes back uppercased.
  ok(/Corbel.S READ/i.test(detail), 'the detail pane labels the match reasoning as the model\'s read');
  ok(/Open to RIBA chartered practices/.test(detail), 'the published eligibility is quoted beside it');
  ok(/Owner: Carolyn/.test(detail), 'the account lead is named');

  const buttons = await page.evaluate(() => [...document.querySelectorAll('.app-main button')]
    .map(b => ({ t: b.textContent.trim(), off: b.disabled })));
  const entering = buttons.find(b => b.t === 'Entering');
  ok(!!entering && !entering.off, 'a client with an owner can be marked entering');

  // Declining from the row, which is the cheap decision.
  const sent = [];
  page.on('request', r => { if (r.method() === 'PATCH') sent.push(r.url()); });
  await page.getByRole('button', { name: 'Not for them' }).first().click();
  await page.waitForTimeout(1200);
  ok(sent.some(u => /\/api\/opportunities\/matches\/m\d+$/.test(u)), 'declining sends a PATCH', sent.join(' | '));

  const after = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/declined/i.test(after), 'the decision is on the screen afterwards');
  ok(/Undo/.test(after), 'and it can be taken back, because a one-click decline needs one');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForTimeout(1000);
  const undone = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/Not for them/.test(undone), 'undoing puts the decision back to undecided');

  // Not for anybody: PATCH /:id/status, which existed and nothing called.
  const whole = [];
  page.on('request', r => { if (r.method() === 'PATCH' && /\/status$/.test(r.url())) whole.push(r.url()); });
  await page.getByRole('button', { name: 'Not for anybody' }).first().click();
  await page.waitForTimeout(1000);
  ok(whole.length === 1, 'a call that suits no client can be declined once, not once per client', whole.join(' | '));
  await fetch(`${B}/__opp/reset`).catch(() => {});

  await page.close();
}

// ── A client with no owner cannot be entered ─────────────────────────────
//
// Marking a pair "entering" starts the 30/14/3 chase, and the chase emails the
// account lead. With no owner on the profile there is nobody to email, so the
// commitment gets made and then chased at no one. The same client sits below
// the line on o1 and above it here, which is what makes the state reachable.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('noowner: ' + e.message));
  await page.goto(`${B}/open-calls/radar?call=o4`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const buttons = await page.evaluate(() => [...document.querySelectorAll('.app-main button')]
    .map(b => ({ t: b.textContent.trim(), off: b.disabled, why: b.title || '' })));
  const entering = buttons.find(b => b.t === 'Entering');
  ok(!!entering && entering.off, 'a client with no owner cannot be marked entering',
    JSON.stringify(entering || null));
  ok(!!entering && /owner/i.test(entering.why), 'and the control says why on hover', (entering || {}).why || '');

  const t = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/No owner set, so no alerts are sent/.test(t),
    'and in prose, because a title attribute is not a message');
  const fix = await page.evaluate(() => [...document.querySelectorAll('.app-main a')]
    .some(a => /^Set one$/.test(a.textContent.trim())
      && /\/open-calls\/clients/.test(a.getAttribute('href') || '')));
  ok(fix, 'with a route to the screen that closes the gap');
  await page.close();
}

// ── This week carries the question the engine cannot answer ─────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('week: ' + e.message));
  await page.goto(`${B}/open-calls/this-week`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const t = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/Open, by deadline/.test(t), 'the open table is the first thing on the digest screen');
  ok(/Missed in the last seven days/.test(t), 'what was missed is reported, not hidden');
  ok(/Architecture Today reader awards/.test(t), 'the missed item is named');
  ok(/Falcon Interiors/.test(t), 'a client the radar is not covering is named');
  ok(/RIBA Journal/.test(t), 'a source that is not reporting is named');
  ok(/no profile/.test(t), 'the gap says what is actually missing');
  ok(/every monday/.test(t), 'the screen says when the email goes out');
  ok(/Week of /.test(t), 'and which week it is reporting, because the digest is a Monday artefact');
  ok(/sources read/.test(t), 'it proves the radar ran, so a quiet week does not read as a broken page');
  ok(/entry fees committed/.test(t), 'and totals the fees per currency, which is the question a client asks');
  await page.close();
}

// ── This week, filtered to one client, leaks nothing about the others ──────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('weekclient: ' + e.message));
  await page.goto(`${B}/open-calls/this-week?client=c1`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  // The client picker lists every client by name, which is the point of a
  // picker. What must not appear is another client's record, so the picker is
  // taken out of the reading.
  const t = await page.evaluate(() => {
    document.querySelectorAll('.app-main select').forEach((el) => { el.style.display = 'none'; });
    return (document.querySelector('.app-main') || document.body).innerText;
  });
  ok(/Oculi Mundi/.test(t), 'the chosen client is on the page');
  ok(!/Hillcroft Gardens/.test(t), 'another client\'s record is not', t.slice(0, 300));
  ok(!/Falcon Interiors/.test(t), 'nor is a third client\'s missing profile');
  ok(!/RIBA Journal/.test(t), 'nor is the agency\'s crawler trouble, which is nobody\'s business but ours');
  await page.close();
}

// ── Clients and owners pins the uncovered ones first ────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('clients: ' + e.message));
  await page.goto(`${B}/open-calls/clients`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const rows = await page.evaluate(() => [...document.querySelectorAll('.app-main tbody tr')]
    .map(r => r.querySelector('td')?.textContent?.trim() || ''));
  ok(rows.length === 3, 'every active client is listed, profile or not', rows.join(' | '));

  // Measured defect: the rows were <tr onClick>, so the only route into the
  // form that closes the "no owner" gap was a mouse click, on the screen whose
  // whole purpose is closing that gap.
  const reachable = await page.evaluate(() => [...document.querySelectorAll('.app-main tbody tr')]
    .map(r => !!r.querySelector('button, a, [tabindex]')));
  ok(reachable.length === 3 && reachable.every(Boolean),
    'and every row is reachable with the keyboard', JSON.stringify(reachable));
  ok(rows[0] === 'Falcon Interiors' || rows[1] === 'Falcon Interiors',
    'a client with no profile is pinned above the alphabetical list', rows.join(' | '));
  ok(rows.indexOf('Oculi Mundi') > rows.indexOf('Hillcroft Gardens'),
    'the covered clients follow, in order', rows.join(' | '));

  const t = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/No profile/.test(t), 'the missing profile is named as such');
  ok(/No owner/.test(t), 'a profile with no owner is named as such');
  ok(/last 3 months/.test(t), 'and the figures say what period they cover, so a column of numbers is a figure');
  ok(/Below the line/i.test(t), 'with below-the-line counted apart from missed, which is what makes the missed column trustworthy');

  // Clicking a row opens the form that fixes the gap, which is the only reason
  // to look at this table.
  await page.getByRole('button', { name: 'Falcon Interiors' }).click();
  await page.waitForTimeout(600);
  const form = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/Account lead/.test(form) && /Save profile/.test(form), 'the row opens the profile form');
  await page.close();
}

// ── Sources says what each one last did ─────────────────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('sources: ' + e.message));
  await page.goto(`${B}/open-calls/sources`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  const t = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/RIBA — awards/.test(t), 'the sources are listed');
  ok(/ok: 14 items/.test(t), 'the last status is shown verbatim, not reduced to a tick');
  ok(/blocks our user agent/.test(t), 'a source switched off says why, where a person can read it');
  ok(/Add a source/.test(t), 'a new body can be added as config');

  await page.getByRole('button', { name: 'Add a source' }).click();
  await page.waitForTimeout(400);
  const fields = await page.evaluate(() => [...document.querySelectorAll('.app-main input, .app-main textarea, .app-main select')]
    .map(e => e.placeholder || e.tagName).join(' | '));
  ok(/https/.test(fields) && /selector/.test(fields),
    'adding one asks for a URL and a parsing rule', fields);
  await page.close();
}

// ── The other doors into Open Calls ─────────────────────────────────────────
//
// The section had exactly one way in: the rail link. Everything static passed
// on that, because one door is a door. What it cost was that the module needing
// daily attention was the one you had to remember to visit.
//
// Three doors now, and all three have to be real: a read-out that renders but
// links nowhere, or links to an unfiltered list, is a worse door than none.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('doors: ' + e.message));

  // 1. The rail heading. Open calls was a rail row floating between Biz dev
  //    and Time with nothing saying what kind of thing it is.
  await page.goto(`${B}/clients`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const heading = await page.evaluate(() => {
    const h = document.querySelector('.app-nav-heading');
    if (!h) return null;
    // What sits under it, in order, until the next heading.
    const rows = [];
    for (let el = h.nextElementSibling; el; el = el.nextElementSibling) {
      if (el.classList.contains('app-nav-heading')) break;
      const t = (el.innerText || '').trim().split('\n')[0];
      if (t) rows.push(t);
    }
    return { word: h.innerText.trim(), rows };
  });
  ok(heading && /agency/i.test(heading.word), 'the rail names the agency block',
    heading ? heading.word : '(no heading)');
  ok(heading && heading.rows.includes('Open calls'),
    'and Open calls sits inside it rather than floating',
    heading ? heading.rows.join(' | ') : '');
  // The heading must not be a link or a toggle: one that can hide four rows is
  // a way to lose them, and losing one of these was the complaint.
  ok(await page.evaluate(() => {
    const h = document.querySelector('.app-nav-heading');
    return !!h && !h.querySelector('a, button') && h.tagName !== 'A' && h.tagName !== 'BUTTON';
  }), 'and it is a label, not a collapsible group');

  // 2. The client card read-out.
  const card = await page.evaluate(() => {
    const el = [...document.querySelectorAll('a[href*="/open-calls?client="]')]
      .find(a => a.closest('.grid, [class*="grid"]') || true);
    return el ? { text: el.innerText.replace(/\s+/g, ' ').trim(), href: el.getAttribute('href') } : null;
  });
  ok(card && /waiting/.test(card.text), 'a client card says how many calls are waiting',
    card ? card.text : '(no read-out on any card)');
  ok(card && /\/open-calls\?client=/.test(card.href),
    'and the row is a link into that client, not into the unfiltered list',
    card ? card.href : '');

  // The arithmetic the reader would otherwise do. A bare date makes them work
  // out whether it matters; the count only matters next to how long is left.
  ok(card && /(today|tomorrow|\d+ days left|closed)/.test(card.text),
    'and says how long is left rather than printing a date', card ? card.text : '');

  // Clicking it has to land on the filtered view, not just the section.
  await page.click('a[href*="/open-calls?client="]');
  await page.waitForTimeout(1200);
  const landed = await page.evaluate(() => ({
    url: location.pathname + location.search,
    h1: document.querySelector('.app-main h1')?.textContent?.trim() || '',
  }));
  ok(/\/open-calls/.test(landed.url) && /client=/.test(landed.url),
    'the card opens Open calls filtered to that client', landed.url);
  ok(landed.h1.length > 0, 'and the screen renders rather than throwing', landed.h1);

  // 3. The band on the client's own Earned screen, which is where somebody sits
  //    when they are thinking about that client's profile.
  await page.goto(`${B}/clients/c1/pr?tab=coverage`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const band = await page.evaluate(() => {
    const el = document.querySelector('.opencalls-readout');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      text: el.innerText.replace(/\s+/g, ' ').trim(),
      href: el.getAttribute('href'),
      tight: el.classList.contains('is-tight'),
      edge: cs.borderLeftColor,
      // The band must not look like an error. A whole panel in --negative reads
      // as something broken, and a deadline approaching is not a fault.
      bg: cs.backgroundColor,
    };
  });
  ok(band && /open calls? waiting on a decision/i.test(band.text),
    "the client's Earned screen carries the read-out", band ? band.text : '(no band)');
  ok(band && /\/open-calls\?client=c1/.test(band.href),
    'and it links to that client, not the section root', band ? band.href : '');
  ok(band && /Nearest closes/.test(band.text),
    'and names when the nearest one closes', band ? band.text : '');
  // The fixture's nearest deadline is days away, so this should be the urgent
  // treatment. If it is not, the threshold or the data moved.
  ok(band && band.tight, 'a deadline inside the week reads as tight', band ? String(band.tight) : '');
  ok(band && band.edge !== band.bg,
    'the urgency is on the edge, so the band does not read as an error',
    band ? `edge ${band.edge} on ${band.bg}` : '');

  // A client with nothing waiting gets nothing, not a "0 waiting" line: a row
  // that is always there is a row that stops being read.
  await page.goto(`${B}/clients/c3/pr?tab=coverage`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  ok(await page.evaluate(() => !document.querySelector('.opencalls-readout')),
    'a client with nothing waiting is given no read-out at all');

  await page.screenshot({ path: artifact('opencalls-doors.png'), fullPage: false });
  await page.close();
}

ok(errs.length === 0, 'no page errors', errs.join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
