// Filling a client's WordPress Drafts queue on a schedule.
//
// Daniel, 30 November: "do the cron to auto draft to wordpress".
//
// The run takes the next planned topics off the client's topic map, writes each
// one, illustrates it, and pushes it to WordPress as a DRAFT. A person still
// opens wp-admin and presses Publish. That is not a limitation to be removed
// later: a generator posting straight to a client's live site is the scaled
// content abuse Google penalises, and it is also how a client finds out their
// blog has been writing itself.
//
// Which channel, and why it is the only one: the plugin's /draft route
// hard-codes post_status = 'draft' in PHP, so even a leaked pairing secret
// cannot publish. The WooCommerce REST path in contentPublish cannot create
// posts at all — WooCommerce only authenticates requests to its own wc/
// namespaces, so a POST to wp/v2/posts with those keys runs as an anonymous
// user and is refused. The autopilot therefore never touches it.

const pool = require('../db');
const contentDraft = require('./contentDraft');
const contentStyle = require('./contentStyle');
const budget = require('./budget');
const yoastScore = require('./yoastScore');
const citationStructure = require('./citationStructure');
const pageTypes = require('./pageTypes');
const contentLinking = require('./contentLinking');

const BUDGET_TASK = 'content_autopilot';
// 'daily' is 0 rather than 1: the elapsed-days check below uses >=, so 0 lets
// a daily client run on consecutive days while still blocking two runs in one
// day, which is what the check exists for.
const CADENCE_DAYS = { daily: 0, weekly: 6, fortnightly: 13, monthly: 27 };

// How many articles one run may write. 5 was a guess made when this only fed a
// client blog. October's own engine wants 30 to 50 a week, and the thing that
// actually has to hold is spend, which the per-article budget check inside the
// loop already enforces — a run of 40 that hits the monthly cap at article 12
// stops at 12 and says so.
const MAX_PER_RUN = 60;

/**
 * Is this client due a run today?
 *
 * Measured from last_run_at rather than from a calendar, so a run missed
 * because the box was down happens the next time the weekday comes round
 * instead of being skipped for a fortnight.
 */
function isDue(cfg, now = new Date()) {
  if (!cfg?.enabled) return false;

  // A daily client runs every day, so there is no weekday to match. Checking
  // one would mean "daily" quietly meant weekly, which is the kind of bug that
  // looks like the cron is broken.
  if (cfg.cadence !== 'daily') {
    const isoDay = now.getDay() === 0 ? 7 : now.getDay();
    if (isoDay !== Number(cfg.day_of_week)) return false;
  }

  if (!cfg.last_run_at) return true;

  // Same calendar day means it has already run today, whatever the cadence.
  // Without this a daily client is written every time the cron fires rather
  // than once a morning.
  const last = new Date(cfg.last_run_at);
  if (last.toDateString() === now.toDateString()) return false;

  const days = (now - last) / 864e5;
  return days >= (CADENCE_DAYS[cfg.cadence] ?? CADENCE_DAYS.weekly);
}

/** How many articles this run may write. */
function runSize(cfg) {
  const wanted = Number(cfg?.daily_cap) > 0 ? Number(cfg.daily_cap) : Number(cfg?.posts_per_run) || 1;
  return Math.max(1, Math.min(MAX_PER_RUN, wanted));
}

async function getConfig(clientId) {
  const { rows } = await pool.query('SELECT * FROM content_autopilot WHERE client_id = $1', [clientId]);
  return rows[0] || null;
}

// The WordPress to push to. Only a paired plugin connector will do.
async function wordpressConnector(clientId, connectorId) {
  const { rows } = await pool.query(
    `SELECT * FROM connectors
      WHERE client_id = $1 AND connector_type = 'wordpress_plugin' AND status = 'active'
        ${connectorId ? 'AND id = $2' : ''}
      ORDER BY created_at LIMIT 1`,
    connectorId ? [clientId, connectorId] : [clientId]
  );
  return rows[0] || null;
}

// The next topics to write, oldest plan first. `planned` is the queue the
// topic map already maintains, so the autopilot adds no second backlog for
// someone to keep in sync.
async function nextTopics(clientId, limit) {
  const { rows } = await pool.query(
    `SELECT * FROM content_topic_clusters
      WHERE client_id = $1 AND status = 'planned'
      ORDER BY position, created_at
      LIMIT $2`,
    [clientId, limit]
  );
  return rows;
}

/**
 * Run the autopilot for one client.
 *
 * Always returns; never throws. A scheduled job that throws takes the rest of
 * the night's clients with it.
 *
 * @returns {Promise<{status, detail, drafted, pushed, draft_ids}>}
 */
async function runForClient(clientId, { force = false } = {}) {
  const cfg = await getConfig(clientId);
  if (!cfg) return { status: 'skipped', detail: 'Autopilot is not set up for this client.', drafted: 0, pushed: 0, draft_ids: [] };
  if (!force && !cfg.enabled) return { status: 'skipped', detail: 'Autopilot is switched off.', drafted: 0, pushed: 0, draft_ids: [] };

  const { rows: [run] } = await pool.query(
    `INSERT INTO content_autopilot_runs (client_id) VALUES ($1) RETURNING *`, [clientId]
  );
  const finish = async (status, detail, drafted, pushed, draftIds, published = 0) => {
    await pool.query(
      `UPDATE content_autopilot_runs
          SET status = $1, detail = $2, drafted = $3, pushed = $4, draft_ids = $5,
              published = $6, finished_at = NOW()
        WHERE id = $7`,
      [status, detail || null, drafted, pushed, JSON.stringify(draftIds), published, run.id]
    );
    await pool.query(
      `UPDATE content_autopilot SET last_run_at = NOW(), last_error = $2, updated_at = NOW() WHERE client_id = $1`,
      [clientId, status === 'failed' ? (detail || 'failed') : null]
    );
    return { status, detail, drafted, pushed, published, draft_ids: draftIds, run_id: run.id };
  };

  try {
    const connector = await wordpressConnector(clientId, cfg.connector_id);
    if (!connector) {
      // Said in words an account manager can act on. "No connector" sends
      // someone looking in the database; this sends them to the right screen.
      return finish('skipped',
        'No paired October MI WordPress plugin on this client, so there is nowhere to put a draft. '
        + 'Connect it under the client\'s Integrations.', 0, 0, []);
    }

    const topics = await nextTopics(clientId, runSize(cfg));
    if (!topics.length) {
      return finish('skipped',
        'No planned topics left on the topic map. Add more in Organic → Topic map and the next run will pick them up.',
        0, 0, []);
    }

    const draftIds = [];
    let pushed = 0;
    let publishedLive = 0;
    let stoppedForBudget = false;

    for (const topic of topics) {
      // Checked per article, not once per run: a run of five articles that
      // starts under the cap can end well over it.
      if (await budget.taskCapReached(BUDGET_TASK)) { stoppedForBudget = true; break; }

      const brief = topic.brief_json || {
        title: topic.label,
        angle: topic.core_question || topic.rationale || '',
        word_count: 900,
      };
      // generateDraft writes the row itself and returns it. An earlier cut of
      // this inserted a second copy from the returned object, so every
      // scheduled article appeared twice in Organic → Draft and the second one
      // had no slug or meta title.
      // Neighbours already written, so the page links into the cluster rather
      // than standing alone. Built per article rather than once per run
      // because each new page becomes a neighbour for the next one, and a set
      // generated from one snapshot would leave the first articles linking
      // nowhere.
      //
      // Never fatal: a page with no internal links is worth less, a run that
      // dies because a link query failed is worth nothing.
      let links = '';
      try {
        links = contentLinking.renderForPrompt(
          await contentLinking.siblingsFor(clientId, topic)
        );
      } catch (err) {
        console.error(`[content-autopilot] sibling lookup failed for ${topic.id}: ${err.message}`);
      }

      let saved = await contentDraft.generateDraft({
        clientId,
        brief,
        targetKeyword: topic.primary_keyword,
        pageType: topic.page_type,
        links,
        // So the page quotes the architect fee band and not the furniture
        // brand's. Mixing them is how a page ends up citing a figure from a
        // market it is not about.
        sector: topic.sector || null,
      });
      await pool.query('UPDATE content_drafts SET autopilot_run_id = $1 WHERE id = $2', [run.id, saved.id]);
      draftIds.push(saved.id);

      // Score it, and give it one chance to fix what failed.
      //
      // One pass, not a loop. Each rewrite costs a model call, and measured
      // against the kinds of failure that survive a first draft — a meta
      // description three characters too long, a missing outbound link — a
      // second pass almost never changes a red to a green that the first did
      // not. A loop here is how an unattended job spends a month's budget on
      // one article.
      //
      // Scores are stored either way. An article that is still short of the
      // mark goes to WordPress regardless, because a draft a person can fix is
      // worth more than no draft, but it goes with its score attached so it is
      // visible in Corbel rather than discovered in wp-admin.
      saved = await scoreAndMend(saved);

      // The picture. Never fatal: an article with no illustration is worth
      // having, and a run that produces nothing because an image API was down
      // is not.
      let hero = null;
      if (cfg.with_image) {
        try {
          hero = await contentStyle.generateHero({ clientId, draft: saved, cluster: topic });
        } catch (err) {
          console.error(`[content-autopilot] image failed for draft ${saved.id}: ${err.message}`);
        }
        if (hero) {
          await pool.query(
            `UPDATE content_drafts SET hero_image_path = $1, hero_image_prompt = $2, hero_image_alt = $3 WHERE id = $4`,
            [hero.path, hero.prompt, hero.alt, saved.id]
          );
          saved.hero_image_path = hero.path;
          saved.hero_image_alt = hero.alt;
        }
      }

      // Push as a draft. The body carries the image at the top, because the
      // plugin route creates a post and does not set a featured image.
      const html = hero?.path
        ? `<figure><img src="${escapeAttr(absoluteFor(hero.path))}" alt="${escapeAttr(hero.alt || '')}" /></figure>\n${saved.body_html || ''}`
        : (saved.body_html || '');

      try {
        const res = await pushDraft({
          connector,
          draft: { ...saved, body_html: html },
          publishMode: cfg.publish_mode,
          postType: cfg.post_type || 'post',
          sector: topic.sector || null,
          kind: topic.page_type || null,
        });
        await pool.query(
          `INSERT INTO content_publications (draft_id, platform, status, external_url, platform_post_id, published_at)
           VALUES ($1, 'wordpress', $2, $3, $4, NOW())`,
          [saved.id, res.status === 'publish' ? 'published' : 'draft', res.external_url, res.platform_post_id]
        );
        pushed += 1;
        if (res.status === 'publish') publishedLive += 1;
      } catch (err) {
        console.error(`[content-autopilot] push failed for draft ${saved.id}: ${err.message}`);
        await pool.query(
          `INSERT INTO content_publications (draft_id, platform, status, error_message)
           VALUES ($1, 'wordpress', 'failed', $2)`,
          [saved.id, err.message]
        );
      }

      await pool.query(
        `UPDATE content_topic_clusters SET status = 'drafted', content_draft_id = $1 WHERE id = $2`,
        [saved.id, topic.id]
      );
    }

    // The case worth naming: the run asked to publish and the site said no.
    // Silence here reads as "it published", and it did not.
    const askedToPublish = cfg.publish_mode === 'auto';
    const detail = stoppedForBudget
      ? `Stopped early: the ${BUDGET_TASK} budget is spent for this month.`
      : (pushed < draftIds.length
        ? `${draftIds.length} written, ${pushed} reached WordPress. The rest are in Organic → Draft.`
        : (askedToPublish && pushed && !publishedLive
          ? 'Published live is switched on here, but the site has not allowed it. '
            + 'They went in as drafts. Turn on "Allow the platform to publish" in the '
            + 'plugin\u2019s Settings on the client\u2019s WordPress.'
          : null));
    return finish(draftIds.length ? 'ok' : 'skipped', detail, draftIds.length, pushed, draftIds, publishedLive);
  } catch (err) {
    console.error(`[content-autopilot] run failed for ${clientId}:`, err);
    return finish('failed', err.message, 0, 0, []);
  }
}

/**
 * Score a draft, rewrite it once against the failures, score it again, store.
 *
 * Runs both checks that matter. Yoast is what the client will see in wp-admin
 * and will judge the work by. citationStructure asks the different question of
 * whether an answer engine can lift a quote out of the page, which is the one
 * that decides whether the article is any use in 2026.
 */
async function scoreAndMend(draft) {
  const measure = (d) => {
    const y = yoastScore.score({
      body_markdown: d.body_markdown,
      title: d.meta_title || d.title,
      meta_description: d.meta_description,
      target_keyword: d.target_keyword,
      slug: d.slug,
      // The hero is added after this, so the image check would fail on every
      // article for a reason that is about to stop being true.
      imageCount: 1,
    });
    const c = citationStructure.scorePage(d.body_html || '');
    return { y, c };
  };

  let { y, c } = measure(draft);
  let current = draft;

  // The citation failures travel into the same rewrite, so one call fixes
  // both. Two separate passes would cost twice and fight each other.
  const citationFixes = (c.checks || [])
    .filter(ch => ch.status === 'fail')
    .map(ch => `- ${ch.label}: ${ch.fix || ch.summary}`);

  if (y.failures.length || citationFixes.length) {
    try {
      current = await contentDraft.reviseDraft(
        draft.id,
        [yoastScore.fixList(y), ...citationFixes].filter(Boolean).join('\n')
      );
      ({ y, c } = measure(current));
    } catch (err) {
      console.error(`[content-autopilot] revision failed for ${draft.id}: ${err.message}`);
    }
  }

  await pool.query(
    `UPDATE content_drafts SET yoast_score = $1, yoast_checks = $2, citation_score = $3 WHERE id = $4`,
    [y.score, JSON.stringify(y.checks), c.score, current.id]
  );
  return { ...current, yoast_score: y.score, citation_score: c.score };
}

// Posting to the plugin's draft-only route. Deliberately a separate, small
// function rather than contentPublish.publish: that one can be asked to publish
// live, and nothing the autopilot calls should be able to.
async function pushDraft({ connector, draft, publishMode = 'draft', postType = 'post', sector = null, kind = null }) {
  const axios = require('axios');
  const { decrypt } = require('../utils/encryption');
  const creds = decrypt(connector.credentials);
  if (!creds.site_url || !creds.refresh_secret) {
    throw new Error('The WordPress plugin connection is not paired.');
  }
  const res = await axios.post(
    creds.site_url.replace(/\/$/, '') + '/wp-json/october-mi/v1/draft',
    {
      title: draft.title,
      content: draft.body_html,
      excerpt: draft.meta_description || undefined,
      // The Answers post type when the site has that module on; a plain post
      // otherwise. The plugin falls back to 'post' when the type does not
      // exist, so sending it to a site without the module is safe.
      type: postType || 'post',
      // These build the internal link graph on the other side. An orphan page
      // does not rank.
      sector: sector || undefined,
      kind: kind || undefined,
      // Asking, not telling. The plugin honours 'publish' only when the site
      // has switched it on itself, and reports back what it actually did.
      status: publishMode === 'auto' ? 'publish' : 'draft',
    },
    {
      headers: { Authorization: `Bearer ${creds.refresh_secret}`, 'Content-Type': 'application/json',
                 'User-Agent': 'OctoberMI-Platform/1.0' },
      timeout: 30000,
      validateStatus: () => true,
    }
  );
  if (res.status >= 400) throw new Error(res.data?.message || `WordPress returned ${res.status}`);
  return {
    platform_post_id: res.data?.post_id != null ? String(res.data.post_id) : null,
    external_url: res.data?.edit_link || null,
    // What the site did, which is not always what was asked. A site that has
    // not opted in returns 'draft' for a run that asked to publish, and
    // recording the request instead of the result is how a report comes to
    // claim articles are live when they are sitting in a queue.
    status: res.data?.status === 'publish' ? 'publish' : 'draft',
  };
}

// The image lives on Corbel, and the post lives on the client's site, so the src
// has to be absolute or every illustration is a broken image in wp-admin.
function absoluteFor(p) {
  // Falls back to the known platform host, the way dmLinks.js does. Without a
  // default this returned the relative path whenever PUBLIC_BASE_URL was
  // unset, which is a broken image in every WordPress draft — and the env var
  // not being set is the normal case rather than the exception, because
  // nothing else in the autopilot path needs it.
  const base = (process.env.PUBLIC_BASE_URL || 'https://platform.octobercomms.com').replace(/\/$/, '');
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p;
  return `${base}/${String(p).replace(/^\/+/, '')}`;
}

function escapeAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Every client due today. Called by the daily cron. */
async function runDue(now = new Date()) {
  const { rows } = await pool.query('SELECT * FROM content_autopilot WHERE enabled = true');
  const results = [];
  for (const cfg of rows) {
    if (!isDue(cfg, now)) continue;
    results.push({ client_id: cfg.client_id, ...(await runForClient(cfg.client_id)) });
  }
  return results;
}

module.exports = {
  runForClient, runDue, isDue, runSize, getConfig, nextTopics, wordpressConnector,
  _internals: { absoluteFor, escapeAttr, pushDraft, CADENCE_DAYS, BUDGET_TASK, MAX_PER_RUN },
};
