// Polls each pay-per-use provider's balance / usage endpoint, writes a
// snapshot row per provider per run, and exposes an aggregator for the
// Settings UI. Daily cron + manual "Refresh now" both call runAllPollers().
//
// Adding a new provider means appending one entry to POLLERS — each
// poller resolves to { cost_this_period?, balance_remaining?, currency?,
// units_used?, units_limit?, unit_label?, raw }. Returning a thrown
// error or null marks the snapshot as `no_credentials` / `error` so the
// UI can flag it rather than silently miss spend.

const axios = require('axios');
const pool = require('../db');
const { getSetting } = require('../utils/settings');
const { resolveCreds } = require('../connectors/dataforseo');
const { balanceFromUser } = require('./heygen');

// Monthly period helpers — most providers think in calendar months.
function monthBounds(date = new Date()) {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { period_start: start.toISOString().slice(0, 10), period_end: end.toISOString().slice(0, 10) };
}

// Manual credit checkpoint for providers with no balance API: the AM types
// their current dashboard balance (<KEY>, auto-stamped with <KEY>_AS_OF) and we
// subtract the calls Corbel has logged for that provider since — an estimate,
// exact only if Corbel is the sole consumer of the key. Same idea as Serper.
async function manualCheckpoint({ provider, creditsKey, unitLabel, setLabel }) {
  const checkpoint = parseFloat(await getSetting(creditsKey));
  const asOf = await getSetting(`${creditsKey}_AS_OF`);
  if (!Number.isFinite(checkpoint) || !asOf) {
    return { manual: true, raw: { note: `Set your ${setLabel} balance under Costs & usage to track it here.` } };
  }
  const { rows } = await pool.query(
    'SELECT count(*)::int AS used FROM api_cost_events WHERE provider = $1 AND ts >= $2', [provider, asOf]
  );
  const used = rows[0]?.used || 0;
  const remaining = Math.max(0, checkpoint - used);
  return { manual: true, units_used: remaining, units_limit: checkpoint, unit_label: unitLabel, raw: { checkpoint, used, set_at: asOf } };
}

const POLLERS = [
  {
    name: 'dataforseo',
    label: 'DataForSEO',
    async poll() {
      const login = await getSetting('DATAFORSEO_LOGIN');
      const password = await getSetting('DATAFORSEO_PASSWORD');
      if (!login || !password) return null;
      // Use the same credential resolution as the SEO connector — trims
      // whitespace and unpacks a base64 email:password token if that's how
      // the key was pasted. Without this the poller 401s even when SEO works.
      const { username, password: pass } = resolveCreds(login, password);
      const { data } = await axios.get('https://api.dataforseo.com/v3/appendix/user_data', {
        auth: { username, password: pass },
      });
      const result = data.tasks?.[0]?.result?.[0];
      if (!result) throw new Error('No user_data returned');
      return {
        balance_remaining: result.money?.balance ?? null,
        currency: result.money?.currency || 'USD',
        unit_label: 'credits',
        raw: result,
      };
    },
  },
  {
    name: 'elevenlabs',
    label: 'ElevenLabs',
    async poll() {
      const key = await getSetting('ELEVENLABS_API_KEY');
      if (!key) return null;
      const { data } = await axios.get('https://api.elevenlabs.io/v1/user/subscription', {
        headers: { 'xi-api-key': key },
      });
      return {
        units_used: data.character_count ?? null,
        units_limit: data.character_limit ?? null,
        unit_label: 'characters',
        raw: data,
      };
    },
  },
  {
    name: 'hunter',
    label: 'Hunter',
    async poll() {
      const key = await getSetting('HUNTER_API_KEY');
      if (!key) return null;
      const { data } = await axios.get(`https://api.hunter.io/v2/account?api_key=${encodeURIComponent(key)}`);
      const acct = data.data || {};
      return {
        units_used: acct.requests?.searches?.used ?? null,
        units_limit: acct.requests?.searches?.available ?? null,
        unit_label: 'searches',
        period_start: acct.reset_date,
        raw: acct,
      };
    },
  },
  {
    name: 'serper',
    label: 'Serper',
    manual: true,
    async poll() {
      const key = await getSetting('SERPER_API_KEY');
      if (!key) return null;
      // Serper has no balance endpoint. Estimate from a checkpoint: the AM types
      // their current dashboard credit balance (SERPER_CREDITS) and we subtract
      // the searches Corbel has logged since they set it. Exact if Corbel is the only
      // consumer of the key.
      const checkpoint = parseInt(await getSetting('SERPER_CREDITS'), 10);
      const asOf = await getSetting('SERPER_CREDITS_AS_OF');
      if (!Number.isFinite(checkpoint) || !asOf) {
        return { raw: { note: 'Set your Serper credit balance in Settings to track it here.' } };
      }
      const { rows } = await pool.query(
        "SELECT count(*)::int AS used FROM api_cost_events WHERE provider = 'serper' AND ts >= $1", [asOf]
      );
      const used = rows[0]?.used || 0;
      const remaining = Math.max(0, checkpoint - used);
      // Render via units (not balance_remaining, which the card formats as money)
      // → "2,300 / 2,500 credits left".
      return {
        units_used: remaining, units_limit: checkpoint, unit_label: 'credits left',
        raw: { checkpoint, used, set_at: asOf },
      };
    },
  },
  {
    name: 'replicate',
    label: 'Replicate',
    manual: true,
    async poll() {
      const token = await getSetting('REPLICATE_API_TOKEN');
      if (!token) return null;
      // No usable balance API — estimate from a manual checkpoint minus the
      // images Corbel has generated since.
      return manualCheckpoint({ provider: 'replicate', creditsKey: 'REPLICATE_CREDITS', unitLabel: 'credits (est.)', setLabel: 'Replicate' });
    },
  },
  {
    name: 'anthropic',
    label: 'Anthropic (Claude)',
    async poll() {
      // The admin usage API requires an admin-tier key (separate from the
      // regular CLAUDE_API_KEY). Without it we can't read $ spend — but the
      // chat/report features still work off the regular key, so show
      // "connected, add an admin key to track spend" rather than the
      // misleading "Not configured".
      const adminKey = await getSetting('ANTHROPIC_ADMIN_KEY');
      if (!adminKey) {
        const regularKey = (await getSetting('CLAUDE_API_KEY')) || process.env.CLAUDE_API_KEY;
        if (!regularKey) return null;
        return { unit_label: 'tokens', raw: { note: 'Connected — add an Anthropic Admin key in Settings to track spend here.' } };
      }
      // Switched away from /v1/organizations/cost_report — its rows for this
      // account return everything (model / cost_type / token_type /
      // workspace_id) as null, just a date + a single amount. That looked
      // like consumption data but the amounts include billing transactions
      // (credit grants, auto-recharges, internal adjustments) not pure
      // consumption — one June day reported \$3,325 of "cost" on an account
      // with a \$200 cap. Useless for "what did I spend?".
      //
      // /v1/organizations/usage_report/messages returns the underlying
      // token counts, broken down by model. We compute the dollar amount
      // ourselves from our pricing tables (services/costLog.js) — same
      // tables we use for per-call cost logging, so the dashboard total
      // and the per-call log are denominated identically.
      //
      // The report is organisation-wide by default, and that is not what this
      // card is for. On this account a separate mail app on its own key was
      // $55 of an $89 month, so "Anthropic (Claude)" on Corbel's Costs panel was
      // reporting four times Corbel's own spend and calling it the platform's.
      // The report takes an api_key_ids[] filter; services/anthropicKeyScope.js
      // works out which ids are Corbel's. When it cannot, no figure is shown and
      // the card says why — an org-wide total is not an acceptable fallback.
      const { resolveOmiKeyIds } = require('./anthropicKeyScope');
      const omiKey = (await getSetting('CLAUDE_API_KEY')) || process.env.CLAUDE_API_KEY;
      const scope = await resolveOmiKeyIds({
        adminKey,
        apiKey: omiKey,
        override: await getSetting('ANTHROPIC_OMI_KEY_IDS'),
      });
      if (!scope.ids.length) {
        return {
          unit_label: 'tokens',
          raw: { note: scope.detail, _scope: scope.source },
        };
      }

      const { period_start, period_end } = monthBounds();
      const starting_at = `${period_start}T00:00:00Z`;
      const ending_at = `${period_end}T23:59:59Z`;
      const headers = { 'x-api-key': adminKey, 'anthropic-version': '2023-06-01' };
      const { claudeCostFromUsage, CLAUDE_PRICES } = require('./costLog');

      // Built by hand rather than handed to axios as an object: these are
      // repeated bracket params (api_key_ids[]=a&api_key_ids[]=b), and axios
      // appends its own brackets to an array value, which would send
      // api_key_ids[][]= and filter nothing.
      //
      // group_by[]=model matters more than it looks. Without it the report
      // returns model as null on every row, and the line below that reads
      // `r.model || 'claude-sonnet-4-6'` then priced the entire month at
      // Sonnet rates — under-reporting an Opus-heavy month by about five
      // times, in the one place that exists to tell you what you spent.
      //
      // group_by[]=api_key_id is not for the breakdown. It makes each row
      // say which key it belongs to, so the rows can be filtered here as
      // well as at the API. The documented parameter is an array and this
      // sends it the conventional bracket way, but if that serialisation
      // were ever wrong the API would ignore the filter and answer with the
      // whole organisation — the exact failure this change exists to
      // prevent, and one that looks like a plausible number rather than an
      // error. Checking the rows on the way in costs nothing and cannot be
      // fooled by a query string.
      const baseParams = () => {
        const p = new URLSearchParams({ starting_at, ending_at, bucket_width: '1d', limit: '31' });
        p.append('group_by[]', 'model');
        p.append('group_by[]', 'api_key_id');
        for (const id of scope.ids) p.append('api_key_ids[]', id);
        return p;
      };
      const wanted = new Set(scope.ids);
      // Counted, not just dropped: a non-zero figure here means the API
      // filter did nothing and only the local check kept the total honest.
      let rowsOutsideScope = 0;
      // Rows the report could not attribute to a key. Non-zero means either
      // the api_key_id grouping did not come back, or there is Console usage
      // on this account, and the figure may include spend that is not Corbel's.
      let rowsWithoutKey = 0;

      // Track buckets by (starting_at, ending_at) and pages by cursor so a
      // pagination loop that doesn't advance can't 20x our total. Previous
      // version trusted has_more + next_page blindly — if Anthropic returns
      // the same cursor or repeats buckets, we'd sum the same rows over and
      // over (this is the most plausible cause of the $3,933 reading vs the
      // ~$54 invoice).
      let totalCost = 0;
      let totalInTokens = 0;
      let totalOutTokens = 0;
      const byModel = {};
      const seenBuckets = new Set();
      const seenPages = new Set();
      let page = null;
      let firstPageRaw = null;
      let pageCount = 0;
      let bucketSamples = [];

      while (pageCount < 20) {
        pageCount++;
        const params = baseParams();
        if (page) params.append('page', page);
        const { data } = await axios.get(
          `https://api.anthropic.com/v1/organizations/usage_report/messages?${params.toString()}`,
          { headers }
        );
        if (!firstPageRaw) firstPageRaw = data;

        for (const bucket of (data.data || [])) {
          const bk = `${bucket.starting_at}|${bucket.ending_at}`;
          if (seenBuckets.has(bk)) continue;
          seenBuckets.add(bk);
          if (bucketSamples.length < 2) bucketSamples.push(bucket);

          for (const r of (bucket.results || [])) {
            // Grouped by api_key_id, so every row says whose it is, and a
            // row naming another key is dropped here even if the API's own
            // filter let it through.
            //
            // A row with a null key id is a different matter and must not be
            // dropped. The report returns null when it was not grouped by
            // key, so treating null as "someone else's" would discard every
            // row the moment that grouping went missing and report Corbel's
            // spend as zero — a wrong number that reads like a quiet month.
            // Null rows are counted and tallied separately instead.
            if (r.api_key_id) {
              if (!wanted.has(r.api_key_id)) { rowsOutsideScope++; continue; }
            } else if (r.api_key_id === null) {
              rowsWithoutKey++;
            }
            // usage_report/messages returns token counts per (model,
            // service_tier, token_type, …) breakdown. Compute the dollar
            // value from our pricing tables — same logic the per-call cost
            // log uses, so totals are denominated identically.
            // The report reports cached writes as
            // cache_creation: { ephemeral_5m_input_tokens,
            // ephemeral_1h_input_tokens } and carries no flat
            // cache_creation_input_tokens at all, so the old code read zero
            // for every one of them. On a long cached prompt that is most of
            // the input cost. Passed through whole; costLog prices the two
            // tiers separately.
            const usage = {
              input_tokens: r.uncached_input_tokens ?? r.input_tokens ?? 0,
              output_tokens: r.output_tokens ?? 0,
              cache_creation: r.cache_creation || undefined,
              cache_creation_input_tokens: r.cache_creation_input_tokens ?? 0,
              cache_read_input_tokens: r.cache_read_input_tokens ?? 0,
              server_tool_use: r.server_tool_use || undefined,
            };
            const model = r.model || 'claude-sonnet-4-6';
            const cost = claudeCostFromUsage(model, usage);
            const writes = usage.cache_creation
              ? Number(usage.cache_creation.ephemeral_5m_input_tokens || 0)
                + Number(usage.cache_creation.ephemeral_1h_input_tokens || 0)
              : Number(usage.cache_creation_input_tokens || 0);
            totalCost += cost;
            totalInTokens += Number(usage.input_tokens) + writes + Number(usage.cache_read_input_tokens);
            totalOutTokens += Number(usage.output_tokens);
            byModel[model] = (byModel[model] || 0) + cost;
          }
        }

        const nextPage = data.next_page || data.next_page_token || data.next_cursor || null;
        if (!data.has_more || !nextPage || seenPages.has(nextPage) || nextPage === page) break;
        seenPages.add(nextPage);
        page = nextPage;
      }

      console.log(`[Anthropic] usage_report/messages ${period_start}→${period_end}: $${totalCost.toFixed(2)} (computed from ${totalInTokens.toLocaleString()} in + ${totalOutTokens.toLocaleString()} out tokens across ${seenBuckets.size} bucket(s), ${pageCount} page(s))`);

      return {
        cost_this_period: totalCost,
        currency: 'USD',
        unit_label: 'tokens',
        period_start, period_end,
        raw: {
          // What the card shows under the figure, so a reader knows this is
          // Corbel's spend and not the account's.
          note: scope.detail,
          _source: 'usage_report/messages (token counts × local pricing), scoped to Corbel\'s API key',
          _scope: scope.source,
          _scoped_key_ids: scope.ids,
          _scoped_keys: scope.keys,
          // Rows the API returned that belong to another key. Should be 0:
          // anything else means the api_key_ids[] filter was ignored and the
          // local check is the only thing keeping this figure Corbel's.
          _rows_outside_scope: rowsOutsideScope,
          _rows_without_key: rowsWithoutKey,
          // Models the pricing table does not carry. Empty is the normal
          // case; anything here was priced at the Sonnet 4.6 default and
          // should be added to CLAUDE_PRICES in services/costLog.js.
          _unpriced_models: [...require('./costLog').UNPRICED],
          _first_page: firstPageRaw,
          _bucket_samples: bucketSamples,
          _aggregated_buckets: seenBuckets.size,
          _aggregated_pages: pageCount,
          _total_input_tokens: totalInTokens,
          _total_output_tokens: totalOutTokens,
          _by_model: byModel,
          _pricing_used: CLAUDE_PRICES,
        },
      };
    },
  },
  {
    name: 'ideogram',
    label: 'Ideogram',
    manual: true,
    async poll() {
      const key = await getSetting('IDEOGRAM_API_KEY');
      if (!key) return null;
      return manualCheckpoint({ provider: 'ideogram', creditsKey: 'IDEOGRAM_CREDITS', unitLabel: 'credits (est.)', setLabel: 'Ideogram' });
    },
  },
  {
    name: 'arcads',
    label: 'Arcads',
    manual: true,
    async poll() {
      const key = await getSetting('ARCADS_API_KEY');
      if (!key) return null;
      return manualCheckpoint({ provider: 'arcads', creditsKey: 'ARCADS_CREDITS', unitLabel: 'credits (est.)', setLabel: 'Arcads' });
    },
  },
  {
    name: 'adobe',
    label: 'Adobe Firefly',
    manual: true,
    async poll() {
      const id = await getSetting('ADOBE_CLIENT_ID');
      if (!id) return null;
      return manualCheckpoint({ provider: 'adobe', creditsKey: 'ADOBE_CREDITS', unitLabel: 'credits (est.)', setLabel: 'Adobe Firefly' });
    },
  },
  {
    name: 'heygen',
    label: 'HeyGen',
    async poll() {
      const key = await getSetting('HEYGEN_API_KEY');
      if (!key) return null;
      // v2/user/remaining_quota was retired and answers with its own
      // replacement notice, which is what put this card in the red.
      // v3/users/me reports one of three balances depending on billing_type;
      // balanceFromUser picks whichever the account has and says what unit it
      // is in, because a wallet balance is money and the other two are credits.
      const { data } = await axios.get('https://api.heygen.com/v3/users/me', { headers: { 'x-api-key': key } });
      const balance = balanceFromUser(data);
      if (!balance) return { raw: { note: 'Connected — the account reports no balance figure.' } };
      // Money renders as money: balance_remaining is the field the card
      // formats with a currency symbol, units_used the one it counts.
      if (balance.kind === 'wallet') {
        return {
          balance_remaining: balance.value,
          currency: balance.currency,
          unit_label: 'balance',
          raw: { kind: balance.kind, billing_type: data?.data?.billing_type ?? null, details: data?.data ?? data },
        };
      }
      return {
        units_used: balance.value,
        unit_label: balance.unit_label,
        raw: { kind: balance.kind, billing_type: data?.data?.billing_type ?? null, details: data?.data ?? data },
      };
    },
  },
  {
    name: 'apify',
    label: 'Apify',
    async poll() {
      const token = await getSetting('APIFY_API_TOKEN');
      if (!token) return null;
      // Apify exposes the current billing cycle's spend + monthly limit.
      const { data } = await axios.get('https://api.apify.com/v2/users/me/limits', { params: { token } });
      const cur = data.data?.current || {};
      const lim = data.data?.limits || {};
      const used = cur.monthlyUsageUsd ?? cur.monthlyUsageCycleUsd ?? null;
      const cap = lim.maxMonthlyUsageUsd ?? null;
      if (used == null) return { raw: { note: 'Connected — no usage figure returned.', _raw: data.data } };
      return { cost_this_period: Number(used), currency: 'USD', unit_label: 'usage', raw: { monthlyUsageUsd: used, maxMonthlyUsageUsd: cap } };
    },
  },
  {
    name: 'deepseek',
    label: 'DeepSeek',
    async poll() {
      const key = await getSetting('DEEPSEEK_API_KEY');
      if (!key) return null;
      const { data } = await axios.get('https://api.deepseek.com/user/balance', {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      const infos = data.balance_infos || [];
      const info = infos.find(i => i.currency === 'USD') || infos[0] || {};
      return {
        balance_remaining: info.total_balance != null ? Number(info.total_balance) : null,
        currency: info.currency || 'USD',
        unit_label: 'credits',
        raw: data,
      };
    },
  },
  {
    name: 'openai',
    label: 'OpenAI (Whisper)',
    async poll() {
      const key = await getSetting('OPENAI_API_KEY');
      if (!key) return null;
      // OpenAI retired its balance API — show metered month-to-date spend that
      // Corbel logged instead (Whisper transcription for the swipe file + captions).
      const pool = require('../db');
      const { rows } = await pool.query(
        "SELECT COALESCE(SUM(cost_usd), 0)::float AS spent FROM api_cost_events WHERE provider = 'openai' AND ts >= date_trunc('month', now())"
      );
      return {
        cost_this_period: rows[0]?.spent || 0,
        currency: 'USD',
        unit_label: 'spent',
        raw: { note: 'No balance API — metered spend Corbel logged this month.' },
      };
    },
  },
];

async function pollOne(spec) {
  const { period_start, period_end } = monthBounds();
  try {
    const result = await spec.poll();
    if (result === null) {
      return await write({
        provider: spec.name, status: 'no_credentials', period_start, period_end,
      });
    }
    return await write({
      provider: spec.name, status: 'ok', period_start, period_end, ...result,
    });
  } catch (err) {
    return await write({
      provider: spec.name, status: 'error', period_start, period_end,
      error_message: err.response?.data?.error?.message || err.message,
    });
  }
}

async function write(row) {
  const cols = [
    'provider', 'period_start', 'period_end', 'cost_this_period', 'balance_remaining',
    'currency', 'units_used', 'units_limit', 'unit_label', 'status', 'error_message', 'raw',
  ];
  const values = cols.map(c => c === 'raw' ? JSON.stringify(row[c] || null) : row[c] ?? null);
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await pool.query(
    `INSERT INTO usage_snapshots (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`,
    values
  );
  return rows[0];
}

async function runAllPollers() {
  const results = [];
  for (const spec of POLLERS) {
    const row = await pollOne(spec);
    results.push({ provider: spec.name, label: spec.label, row });
  }
  return results;
}

// Aggregator for the Settings panel — returns one row per provider
// with the latest snapshot, plus a manual provider entry for ones the
// platform can't auto-poll.
async function currentSnapshots() {
  const bounds = monthBounds();
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (provider) provider, snapshot_at, period_start, period_end,
       cost_this_period, balance_remaining, currency, units_used, units_limit,
       unit_label, status, error_message, raw
     FROM usage_snapshots
     WHERE period_start IS NULL OR period_start >= $1::date
     ORDER BY provider, snapshot_at DESC`,
    [bounds.period_start]
  );
  const byProvider = Object.fromEntries(rows.map(r => [r.provider, r]));
  // Compute inferred MTD spend per provider from snapshot diffs so the cards
  // can show "$X spent this month" alongside the balance reading. Without
  // this the panel only shows the raw balance (e.g. DataForSEO "US$8.83
  // remaining"), and the dashboard banner total looks like it disagrees with
  // the panel — when in fact the banner is summing the *spend* and the panel
  // is showing the *balance*.
  const diffs = await pool.query(
    `SELECT provider,
            (array_agg(balance_remaining::float ORDER BY snapshot_at ASC) FILTER (WHERE balance_remaining IS NOT NULL))[1] AS first_balance,
            (array_agg(balance_remaining::float ORDER BY snapshot_at DESC) FILTER (WHERE balance_remaining IS NOT NULL))[1] AS last_balance
       FROM usage_snapshots
      WHERE snapshot_at >= $1::date
      GROUP BY provider`,
    [bounds.period_start]
  );
  const inferredByProvider = Object.fromEntries(
    diffs.rows
      .map(r => [r.provider, r.first_balance != null && r.last_balance != null && r.first_balance > r.last_balance ? r.first_balance - r.last_balance : 0])
  );
  return POLLERS.map(p => ({
    name: p.name,
    label: p.label,
    manual: !!p.manual,
    snapshot: byProvider[p.name] || null,
    spend_this_month: inferredByProvider[p.name] || null,
  }));
}

// Combined spend for the current calendar month — sums each provider's
// latest cost_this_period, grouped by currency (no FX guessing). Used by
// the Dashboard banner so the admin can see total API cost at a glance.
async function monthlySpend() {
  const bounds = monthBounds();
  const snaps = await currentSnapshots();
  const totals = {};
  const byProvider = [];
  const balances = [];
  // For each balance-only provider (DataForSEO / Hunter / etc.) work out
  // month-to-date spend from the snapshot history: oldest balance recorded
  // since the 1st of the month minus the latest balance. Quota providers
  // get the same treatment from units_used. Without this the banner only
  // showed Anthropic — every other API was invisible to the cost rollup.
  const pool = require('../db');
  async function inferMtdSpend(provider, kind, currency) {
    try {
      const { rows } = await pool.query(
        `SELECT balance_remaining::float AS balance, units_used::float AS units, snapshot_at
           FROM usage_snapshots
          WHERE provider = $1 AND snapshot_at >= $2::date
          ORDER BY snapshot_at ASC`,
        [provider, bounds.period_start]
      );
      if (rows.length < 2) return null;
      if (kind === 'balance') {
        const first = rows.find(r => r.balance != null)?.balance;
        const last = [...rows].reverse().find(r => r.balance != null)?.balance;
        if (first == null || last == null || first <= last) return null;
        return { amount: first - last, currency: currency || 'USD' };
      }
      if (kind === 'quota') {
        const first = rows.find(r => r.units != null)?.units;
        const last = [...rows].reverse().find(r => r.units != null)?.units;
        if (first == null || last == null || last <= first) return null;
        // No way to price quota-unit consumption without a known per-unit
        // rate (Hunter: 50 free + $0.50 / extra; Serper / etc. vary), so
        // we just record the units burned and let the banner show the
        // count rather than make up a price.
        return { units: last - first };
      }
    } catch { /* table may not exist yet */ }
    return null;
  }

  for (const s of snaps) {
    const snap = s.snapshot;
    if (!snap) continue;
    if (snap.cost_this_period != null) {
      const currency = snap.currency || 'USD';
      const amount = Number(snap.cost_this_period) || 0;
      totals[currency] = (totals[currency] || 0) + amount;
      byProvider.push({ name: s.name, label: s.label, cost: amount, currency });
    } else if (snap.balance_remaining != null) {
      balances.push({ name: s.name, label: s.label, kind: 'balance', value: Number(snap.balance_remaining), currency: snap.currency || 'USD' });
      // Derived MTD spend from the balance-burn since the 1st.
      const inferred = await inferMtdSpend(s.name, 'balance', snap.currency || 'USD');
      if (inferred?.amount > 0) {
        totals[inferred.currency] = (totals[inferred.currency] || 0) + inferred.amount;
        byProvider.push({ name: s.name, label: s.label, cost: inferred.amount, currency: inferred.currency, inferred: true });
      }
    } else if (snap.units_used != null) {
      balances.push({ name: s.name, label: s.label, kind: 'quota', value: Number(snap.units_used), limit: snap.units_limit != null ? Number(snap.units_limit) : null, unit: snap.unit_label || '' });
    }
  }
  // Burn-rate flag for the dashboard banner. Pulls the last 7 days of
  // per-call cost events (instrumented in costLog.js) — independent of the
  // monthly poller, so it works even when Anthropic / DataForSEO snapshots
  // are stale. Thresholds: <$5/day green, $5–15 amber, >$15 red.
  let burn = null;
  try {
    const pool = require('../db');
    const { rows } = await pool.query(
      `SELECT date_trunc('day', ts) AS day, SUM(cost_usd)::float AS cost
         FROM api_cost_events
        WHERE ts >= NOW() - INTERVAL '7 days'
        GROUP BY day`
    );
    const total = rows.reduce((s, r) => s + (r.cost || 0), 0);
    const daily_avg = rows.length ? total / Math.min(7, rows.length) : 0;
    const flag = daily_avg > 15 ? 'red' : daily_avg > 5 ? 'amber' : 'green';
    burn = { daily_avg_usd: daily_avg, last_7_total_usd: total, flag };
  } catch { /* table may not exist on a freshly-deployed instance */ }
  return { totals, by_provider: byProvider, balances, burn, ...bounds };
}

module.exports = { runAllPollers, pollOne, currentSnapshots, monthlySpend, POLLERS };
