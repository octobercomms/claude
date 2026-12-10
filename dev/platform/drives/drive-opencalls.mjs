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
import pw from './pw.mjs';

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
  ok(/Studio Saar/.test(text), 'the eligible client is named on the row');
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

  const chips = await page.evaluate(() => [...document.querySelectorAll('.app-main button')]
    .map(b => b.textContent.trim()).filter(t => /^(Needs a decision|Entering|Closing soon|Check the page)/.test(t)));
  ok(chips.some(c => /^Needs a decision \(1\)/.test(c)), 'the decision count is on the filter', chips.join(' | '));
  ok(chips.some(c => /^Check the page \(1\)/.test(c)), 'the unreadable-deadline count is on the filter', chips.join(' | '));

  await page.close();
}

// ── An item with no readable deadline is not buried ─────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('nulls: ' + e.message));
  await page.goto(`${B}/open-calls/radar`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  // "Everything", so both the dated and the undated item are in one list.
  await page.selectOption('.app-main select', 'all');
  await page.waitForTimeout(500);

  const order = await page.evaluate(() => {
    const t = (document.querySelector('.app-main') || document.body).innerText;
    return { civic: t.indexOf('Civic Trust Awards'), india: t.indexOf('Architecture in India') };
  });
  ok(order.civic >= 0 && order.india >= 0 && order.civic < order.india,
    'the item with no readable deadline sorts above the dated one', JSON.stringify(order));

  const flags = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/No deadline stated/.test(flags), 'a missing deadline says so rather than showing blank');
  ok(/Check the page/.test(flags), 'the flagged item is marked for a person to read');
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
  ok(/OMI.S READ/i.test(detail), 'the detail pane labels the match reasoning as the model\'s read');
  ok(/Open to RIBA chartered practices/.test(detail), 'the published eligibility is quoted beside it');
  ok(/Owner: Carolyn/.test(detail), 'the account lead is named');

  const buttons = await page.evaluate(() => [...document.querySelectorAll('.app-main button')]
    .map(b => ({ t: b.textContent.trim(), off: b.disabled })));
  const entering = buttons.find(b => b.t === 'Entering');
  const noOwner = buttons.find(b => b.t === 'No owner set');
  ok(!!entering && !entering.off, 'a client with an owner can be marked entering');
  ok(!!noOwner && noOwner.off, 'a client with no owner cannot be, and the button says why');

  // Declining from the row, which is the cheap decision.
  const sent = [];
  page.on('request', r => { if (r.method() === 'PATCH') sent.push(r.url()); });
  await page.getByRole('button', { name: 'Not for them' }).first().click();
  await page.waitForTimeout(1200);
  ok(sent.some(u => /\/api\/opportunities\/matches\/m\d+$/.test(u)), 'declining sends a PATCH', sent.join(' | '));

  const after = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/declined/i.test(after), 'the decision is on the screen afterwards');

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
  ok(/Missed last week/.test(t), 'what was missed is reported, not hidden');
  ok(/Architecture Today reader awards/.test(t), 'the missed item is named');
  ok(/Falcon Lighting/.test(t), 'a client the radar is not covering is named');
  ok(/RIBA Journal/.test(t), 'a source that is not reporting is named');
  ok(/no profile/.test(t), 'the gap says what is actually missing');
  ok(/Sent every monday/.test(t), 'the screen says when the email goes out');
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
  ok(rows[0] === 'Falcon Lighting' || rows[1] === 'Falcon Lighting',
    'a client with no profile is pinned above the alphabetical list', rows.join(' | '));
  ok(rows.indexOf('Studio Saar') > rows.indexOf('Atlas Interiors'),
    'the covered clients follow, in order', rows.join(' | '));

  const t = await page.evaluate(() => (document.querySelector('.app-main') || document.body).innerText);
  ok(/No profile/.test(t), 'the missing profile is named as such');
  ok(/No owner/.test(t), 'a profile with no owner is named as such');

  // Clicking a row opens the form that fixes the gap, which is the only reason
  // to look at this table.
  await page.getByText('Falcon Lighting', { exact: true }).first().click();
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

ok(errs.length === 0, 'no page errors', errs.join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
