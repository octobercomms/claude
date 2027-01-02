// What a captured piece of coverage looks like on screen, in the three places
// it is shown: the "from a link" modal, the entry modal in the editorial log,
// and the capture screen the browser extension opens.
//
// One file for all three because the alternative is three cards that drift,
// and the thing most likely to drift is the sentence that says where a field
// came from. That sentence is the whole point of storing the capture: it tells
// an AM whether to trust a row or check it.
//
// What is deliberately not here: the article text. A capture holds the
// publisher's own standfirst, which is written to be reproduced, and nothing
// more. Reading the piece is what the link is for.

import React, { useState } from 'react';

/**
 * One English sentence saying what the row rests on.
 *
 * Reading `via` out of the stored capture rather than inferring from which
 * fields are filled, so a row captured a year ago still says what produced it
 * even after the publisher has redesigned.
 */
export function provenanceLine(capture) {
  const c = capture || {};
  const via = String(c.via || '');
  const fromExtension = via.startsWith('extension');
  const model = c.usedModel;
  const fields = Array.isArray(c.modelFields) ? c.modelFields : [];

  let base;
  let tone = 'good';
  if (via === 'json-ld' || via === 'extension-json-ld') {
    base = "Read from the publication's own article data.";
  } else if (via === 'wp-json') {
    base = "Read from the publication's own CMS.";
  } else if (via === 'meta-tags' || via === 'extension-meta-tags') {
    base = "Only the page's social-card tags were readable.";
    tone = 'weak';
  } else {
    base = 'Entered by hand.';
    tone = 'neutral';
  }

  let suffix = '';
  if (model) {
    tone = 'weak';
    const named = fields.map(fieldName).filter(Boolean);
    suffix = named.length
      ? ` The ${joinWords(named)} came from AI, not the publisher.`
      : ' Some fields came from AI, not the publisher.';
  } else if (tone === 'good') {
    suffix = ' Nothing was guessed.';
  }

  const where = fromExtension ? ' Captured in your browser.' : '';
  return { text: `${base}${suffix}${where}`, tone };
}

function fieldName(k) {
  return { publication: 'outlet', journalist: 'byline', title: 'headline', date: 'date' }[k] || k;
}

function joinWords(list) {
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/**
 * What a client is told about access, where they are told anything at all.
 *
 * Mirrors CLIENT_VISIBLE_ACCESS on the backend. "Paywalled" reads as an
 * asterisk on a win, and in design PR the walled titles are the ones worth
 * having, so the label describes what happens when you click instead.
 * Nothing at all for a free piece, or one the publisher made no declaration
 * about: a label that fires on the common case stops carrying information.
 */
export function accessLabel(access) {
  return access === 'paywalled' ? 'Subscribers only' : '';
}

/** The provenance sentence with a dot, sized as a caption. */
export function ProvenanceLine({ capture, at }) {
  const { text, tone } = provenanceLine(capture);
  const colour = tone === 'weak' ? 'var(--warning)' : tone === 'good' ? 'var(--positive)' : 'var(--text-subtle)';
  return (
    <p className="capture-provenance">
      <span className="capture-dot" style={{ background: colour }} aria-hidden="true" />
      {text}
      {at ? <span className="text-subtle"> Captured {fmtWhen(at)}.</span> : null}
    </p>
  );
}

/** A date a person reads, from the ISO form every source here stores. */
function readableDate(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * The piece as the publisher describes it: lead image, headline, one meta
 * line, standfirst.
 *
 * The hero is proof you have the right article, not decoration, so it is a
 * wide band rather than a thumbnail. It is hot-linked from the publisher,
 * which is fine on an internal screen and is why it does not appear on the
 * client's own coverage report.
 *
 * An absent hero renders no frame. A grey placeholder where a picture should
 * be reads as a bug, and the card is legible without one.
 */
export function CaptureCard({ fields, children, hideHeadline }) {
  const f = fields || {};
  const meta = [f.publication, f.journalist, readableDate(f.date)].filter(Boolean).join(' · ');
  const access = accessLabel(f.access);

  return (
    <div className="capture-card">
      {f.heroImage ? (
        <div className="capture-hero">
          {/* A publisher's CDN can be slow or gone; a broken image icon in the
              middle of the card is worse than no band, so the band removes
              itself rather than showing one. */}
          <img src={f.heroImage} alt="" loading="lazy"
            onError={(e) => { const b = e.target.closest('.capture-hero'); if (b) b.remove(); }} />
        </div>
      ) : null}
      <div className="capture-body">
        {/* Where the headline is already the heading above this card, it is
            not repeated here: one piece described twice, thirty pixels apart,
            is what the old review step looked like. The access caption still
            needs a home, so it joins the meta line instead. */}
        {hideHeadline ? null : (
          <div className="capture-headline">
            {f.title || <span className="text-subtle">No headline on the page</span>}
            {access ? <span className="capture-access"> · {access}</span> : null}
          </div>
        )}
        {meta || (hideHeadline && access) ? (
          <div className="capture-meta">
            {meta}
            {hideHeadline && access ? <span className="capture-access">{meta ? ' · ' : ''}{access}</span> : null}
          </div>
        ) : null}
        {f.standfirst ? <p className="capture-standfirst">{f.standfirst}</p> : null}
        {children}
      </div>
    </div>
  );
}

/**
 * The raw capture, behind a disclosure.
 *
 * Daniel asked to see exactly what Corbel holds, and this is it. It sits under
 * the provenance sentence rather than beside the row, because the sentence is
 * what changes a decision and the JSON is what settles an argument about a
 * particular field. A button marked with braces in a table row is the clearest
 * possible tell that a developer built a screen for themselves, and clients
 * see this product.
 */
export function RawCaptureDisclosure({ capture, at, url, onLoad }) {
  const [open, setOpen] = useState(false);
  const [fetched, setFetched] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // The prop, not a copy of it. A capture usually arrives after this has
  // mounted, because the entry modal fetches it when it opens, and seeding
  // state from the prop froze the first value: the panel said "nothing was
  // captured" directly under a line saying where the capture came from.
  const shown = capture || fetched;

  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (shown || !onLoad) return;
    setLoading(true);
    setError('');
    try {
      setFetched(await onLoad());
    } catch (e) {
      setError(e.message || 'Could not load the capture.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="capture-raw">
      <button type="button" className="btn-link" aria-expanded={open} onClick={toggle}>
        {open ? 'Hide raw capture' : 'Show raw capture'}
      </button>
      {open && (
        <>
          {url ? <p className="capture-raw-url">{url}</p> : null}
          {at ? <p className="capture-raw-url text-subtle">Captured {fmtWhen(at)}</p> : null}
          {loading ? <p className="text-subtle body-sm">Loading…</p> : null}
          {error ? <p className="body-sm" style={{ color: 'var(--negative)' }}>{error}</p> : null}
          {!loading && !error && (
            <pre className="capture-pre">{shown ? JSON.stringify(shown, null, 2) : 'Nothing was captured for this entry.'}</pre>
          )}
        </>
      )}
    </div>
  );
}

/**
 * A capture's thumbnail for a table row, or nothing.
 *
 * Small, fixed, and it takes itself out of the row if the publisher's image
 * fails, so a dead CDN costs a picture rather than leaving a grey hole down
 * one column.
 */
export function CaptureThumb({ src, alt }) {
  if (!src) return null;
  return (
    <img className="capture-thumb" src={src} alt={alt || ''} loading="lazy"
      onError={(e) => { e.target.style.display = 'none'; }} />
  );
}
