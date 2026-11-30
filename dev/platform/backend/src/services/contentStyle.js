// Art direction for auto-drafted articles.
//
// Daniel: "i'd love to define a style — perhaps a moodboard of images, so it
// stays within a style? like i would on weavy? that way they are really good
// quality images and not just tacky AI graphs".
//
// The moodboard is not pasted into each prompt. Claude reads the board once and
// writes a style brief — palette, line, texture, composition, what to avoid —
// which is then locked into every image prompt for this client, and one
// reference travels to Firefly as its styleReference. Deriving once and reusing
// is what holds the look together across posts: the same sentences condition
// every generation, so the drift between two articles is the model's sampling
// rather than a fresh reading of the board each time.
//
// Editorial illustration rather than photography, chosen deliberately. A
// photoreal image of a building that does not exist, published under an
// architecture client's byline, is a credibility problem that no amount of
// image quality fixes. An illustration is honestly an illustration.

const pool = require('../db');
const fs = require('fs/promises');
const path = require('path');
const claude = require('./claude');
const generatedMedia = require('./generatedMedia');

// The floor under every prompt, whatever the board says.
//
// This is in code rather than in the derived brief on purpose. "Not tacky AI
// graphs" is a property the client is paying for, and leaving it to a model to
// re-infer from a moodboard each time means it holds until the day it doesn't.
// Every item here is a thing that has to be absent for the image to be usable
// on a design client's blog.
const NEGATIVE_FLOOR = [
  'No text, letters, numbers, captions or watermarks anywhere in the image.',
  'No charts, graphs, infographics, data visualisation, dashboards or UI.',
  'No logos or brand marks.',
  'No stock-photo cliches: handshakes, lightbulbs, gears, jigsaw pieces, '
    + 'upward arrows, rocket ships, people pointing at screens, glowing networks.',
  'No photorealistic rendering of real buildings, products or identifiable people.',
].join(' ');

// What the illustration should be of, as opposed to how it should look. Kept
// apart from the style brief so a client can change their look without
// changing what their articles are illustrated with.
const CONCEPT_RULES = [
  'The image illustrates the idea of the article, not its title.',
  'One clear subject. No collage, no split panels, no sequence of vignettes.',
  'It should read at thumbnail size in a blog index.',
].join(' ');

async function getStyle(clientId) {
  const { rows } = await pool.query('SELECT * FROM content_image_styles WHERE client_id = $1', [clientId]);
  return rows[0] || null;
}

async function listReferences(clientId) {
  const { rows } = await pool.query(
    'SELECT * FROM content_style_references WHERE client_id = $1 ORDER BY position, created_at',
    [clientId]
  );
  return rows;
}

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };

// Read a stored reference as a Claude image block. Returns null rather than
// throwing: a board with one unreadable file should still derive a brief from
// the rest, because the alternative is a moodboard that silently stops working
// when someone clears out an upload folder.
async function asImageBlock(ref) {
  try {
    const abs = generatedMedia.localPathFor(ref.file_path) || ref.file_path;
    const media_type = MIME[path.extname(abs).toLowerCase()];
    if (!media_type) return null;
    const buf = await fs.readFile(abs);
    // Claude's per-image ceiling. A phone photo dropped straight onto the board
    // can exceed it, and the call fails for the whole board rather than for the
    // one file.
    if (buf.length > 4.5 * 1024 * 1024) return null;
    return { type: 'image', source: { type: 'base64', media_type, data: buf.toString('base64') } };
  } catch {
    return null;
  }
}

/**
 * Read the moodboard and write the style brief.
 *
 * @returns {Promise<{style_brief: string, used: number, skipped: number}>}
 */
async function deriveBrief(clientId) {
  const [style, refs] = await Promise.all([getStyle(clientId), listReferences(clientId)]);
  if (!refs.length) {
    const e = new Error('Add at least one reference image before deriving a style.');
    e.status = 400;
    throw e;
  }
  const blocks = [];
  let skipped = 0;
  for (const r of refs.slice(0, 8)) {
    const b = await asImageBlock(r);
    if (b) blocks.push(b); else skipped += 1;
  }
  if (!blocks.length) {
    const e = new Error('None of the reference images could be read.');
    e.status = 400;
    throw e;
  }

  const notes = String(style?.notes || '').trim();
  const brief = await claude.callClaude({
    feature: 'content_image_style',
    clientId,
    max_tokens: 900,
    system: 'You are an art director writing a style brief for an illustrator. British English. '
      + 'You describe how work should look, in concrete visual terms a person could follow. '
      + 'You never describe subject matter — only treatment.',
    user: [
      ...blocks,
      { type: 'text', text:
`These images are a moodboard for the illustrations on one client's blog.

Write a style brief an illustrator could work from, covering only what is common to the board:
- palette, including how saturated and how many colours
- line and edge quality
- texture and surface
- how forms are simplified or abstracted
- composition, negative space, and typical crop
- light, if the board has a consistent treatment of it

Then a short "Avoid" line naming what would break the look — the nearest wrong
turn, not a generic list.

${notes ? `The client's own direction, which outranks anything you infer from the board:\n${notes}\n` : ''}
Rules:
- 150-250 words, prose, no headings, no bullet characters.
- Describe treatment only. Never name a subject, object or scene.
- If the board is not consistent, say so in one sentence and describe the
  dominant thread rather than averaging everything together.` },
    ],
  });

  const { rows } = await pool.query(
    `INSERT INTO content_image_styles (client_id, style_brief, derived_at, updated_at)
     VALUES ($1, $2, NOW(), NOW())
     ON CONFLICT (client_id) DO UPDATE
       SET style_brief = $2, derived_at = NOW(), updated_at = NOW()
     RETURNING *`,
    [clientId, brief.trim()]
  );
  return { ...rows[0], used: blocks.length, skipped };
}

/**
 * The concept for one article's illustration, as a prompt.
 *
 * Two calls rather than one: the style brief is fixed and the concept is not,
 * so asking a model to do both at once lets it quietly renegotiate the style to
 * suit the subject — which is the drift the moodboard exists to prevent.
 */
async function buildImagePrompt({ clientId, title, targetKeyword, coreQuestion, styleBrief }) {
  const concept = (await claude.callClaude({
    feature: 'content_image_style',
    clientId,
    max_tokens: 300,
    system: 'You brief illustrations for editorial articles. British English. Return one sentence.',
    user: `Article: "${title}"${targetKeyword ? `\nTopic: ${targetKeyword}` : ''}${coreQuestion ? `\nThe question it answers: ${coreQuestion}` : ''}

Describe, in ONE sentence, what a single editorial illustration for this article should show.

${CONCEPT_RULES}
Describe only the subject and composition. Say nothing about style, colour,
medium or rendering — those are fixed separately.`,
  })).trim().replace(/^["']|["']$/g, '');

  const prompt = [
    `Editorial illustration. ${concept}`,
    styleBrief ? `\nStyle: ${styleBrief}` : '',
    `\n${NEGATIVE_FLOOR}`,
  ].join('');

  return { prompt, concept };
}

// Alt text, because the whole point of these articles is search and an image
// with no alt text is a wasted slot on a page built to be found.
async function altTextFor({ clientId, concept, title }) {
  try {
    return (await claude.callClaude({
      feature: 'content_image_style',
      clientId,
      max_tokens: 120,
      system: 'You write alt text. British English. One sentence, under 125 characters, describing what is in the image. No "image of".',
      user: `Illustration for the article "${title}". It shows: ${concept}`,
    })).trim().slice(0, 160);
  } catch {
    return title ? `Illustration for ${title}` : null;
  }
}

/**
 * Generate the hero image for a draft and store it locally.
 *
 * Returns null rather than throwing when there is no style set up or the
 * generator fails: an article with no picture is worth having, and an autopilot
 * run that produces nothing because an image API was down is not.
 */
async function generateHero({ clientId, draft, cluster = null }) {
  const style = await getStyle(clientId);
  const styleBrief = [style?.style_brief, style?.notes].filter(Boolean).join('\n\n');
  if (!styleBrief) return null;

  let anchorUrl = null;
  if (style.anchor_id) {
    const { rows } = await pool.query('SELECT file_path FROM content_style_references WHERE id = $1', [style.anchor_id]);
    if (rows[0]) anchorUrl = publicUrlFor(rows[0].file_path);
  }
  // Nothing marked as the anchor: use the first reference on the board, so a
  // style set up by uploading images and not clicking anything still passes a
  // visual reference to the generator.
  if (!anchorUrl) {
    const refs = await listReferences(clientId);
    if (refs[0]) anchorUrl = publicUrlFor(refs[0].file_path);
  }

  const { prompt, concept } = await buildImagePrompt({
    clientId,
    title: draft.title,
    targetKeyword: draft.target_keyword,
    coreQuestion: cluster?.core_question || null,
    styleBrief,
  });

  const adobe = require('../connectors/adobe');
  const out = await adobe.generate({
    prompt,
    aspect_ratio: '16:9',
    ...(anchorUrl ? { reference_image: anchorUrl } : {}),
  });

  // Off the provider's CDN immediately. Firefly's URLs expire, and a draft
  // whose picture 404s a week later is worse than one with no picture.
  // storeOrKeep rather than store: a download that fails must not lose a
  // render that has already been paid for, so it falls back to the provider
  // URL and says so.
  const stored = await generatedMedia.storeOrKeep({ clientId, url: out.url, stem: 'hero' });
  const alt = await altTextFor({ clientId, concept, title: draft.title });

  return { path: stored.url, stored: !!stored.stored, prompt, alt, concept };
}

// Firefly fetches the styleReference over HTTP, so a local path is no use to
// it. Only a publicly reachable base makes the anchor work; without one the
// generation still runs on the style brief alone.
function publicUrlFor(filePath) {
  const base = (process.env.PUBLIC_BASE_URL || 'https://platform.octobercomms.com').replace(/\/$/, '');
  if (!filePath) return null;
  return `${base}/${String(filePath).replace(/^\/+/, '')}`;
}

module.exports = {
  getStyle, listReferences, deriveBrief, buildImagePrompt, generateHero, altTextFor,
  _internals: { NEGATIVE_FLOOR, CONCEPT_RULES, publicUrlFor, asImageBlock },
};
