/**
 * The act-as band.
 *
 * A 36px strip at the very top of the window, present for a platform admin and
 * for nobody else. At home it is #fafafa with dark text and says so quietly.
 * While a tenant is borrowed it flips to #1a1a1a with white text, measured at
 * 16.52:1 against the page: a 16.67:1 luminance flip, not a tint.
 *
 * Why so loud. The cost of not noticing which tenant you are in is writing into
 * someone else's data, and the writing happens on screens that look identical
 * either way. A tinted strip measures 1.51:1, below the 3:1 WCAG asks of a
 * meaningful non-text boundary, so it would read as decoration.
 *
 * Why a band and not a row in the nav. The nav scrolls, collapses to icons, and
 * is hidden entirely on the focus screens. A state this consequential cannot
 * live somewhere it can be scrolled away or collapsed.
 *
 * Three hazards this deals with, all of them found by reading the code rather
 * than by using the screen:
 *
 *  1. The claim rides an httpOnly cookie on path '/', so switching tenant in
 *     one tab switches EVERY open tab, while those tabs keep showing their old
 *     band. The switch writes to localStorage and every other tab reloads on
 *     the storage event, because a stale band is worse than a reload.
 *  2. `lastClientPath` was one global key, so after acting as a licensee the
 *     Workspace link and global search pointed at their client id. It is keyed
 *     per tenant now; see Layout.jsx.
 *  3. The claim lapses after two hours while the session keeps its 24. The band
 *     counts down and reloads when it passes, so a lapsed session lands at home
 *     rather than on a screen whose data it can no longer read.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../utils/api';

const BAND_HEIGHT = '36px';
const SWITCH_KEY = 'actAsTenant';

function minutesLeft(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  return ms > 0 ? Math.ceil(ms / 60000) : 0;
}

export default function ActAsBand() {
  const { user } = useAuth();
  const [orgs, setOrgs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(() => minutesLeft(user?.act_as_expires_at));

  const isAdmin = !!user?.is_platform_admin;
  const actingAs = user?.acting_as || null;

  // Reserve the room the band takes, on the document element, so the six rules
  // that need it see it wherever they sit in the DOM. Cleared on unmount, so
  // signing out or losing platform admin returns the layout to normal.
  useEffect(() => {
    const root = document.documentElement;
    if (isAdmin) root.style.setProperty('--act-as-h', BAND_HEIGHT);
    return () => root.style.removeProperty('--act-as-h');
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    api.get('/platform/organisations')
      .then((rows) => { if (live) setOrgs(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (live) setOrgs([]); });
    return () => { live = false; };
  }, [isAdmin]);

  // Another tab switched tenant. The cookie is already shared, so this tab is
  // showing a band that is no longer true: reload rather than patch state.
  useEffect(() => {
    if (!isAdmin) return undefined;
    const onStorage = (e) => {
      if (e.key === SWITCH_KEY && e.newValue !== String(actingAs || '')) window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [isAdmin, actingAs]);

  // The countdown. Once a minute is enough for a two-hour window, and when it
  // reaches zero the claim has lapsed server-side, so a reload lands at home.
  useEffect(() => {
    if (!actingAs || !user?.act_as_expires_at) return undefined;
    const tick = () => {
      const m = minutesLeft(user.act_as_expires_at);
      setLeft(m);
      if (m === 0) window.location.reload();
    };
    tick();
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, [actingAs, user?.act_as_expires_at]);

  const switchTo = useCallback(async (organisationId) => {
    setBusy(true);
    try {
      if (organisationId) await api.post('/platform/act-as', { organisationId });
      else await api.post('/platform/act-as/stop', {});
      // Tell the other tabs before reloading this one. They share the cookie,
      // so they are already switched whether they know it or not.
      try { localStorage.setItem(SWITCH_KEY, String(organisationId || '')); } catch { /* ignore */ }
      // A full reload, not a state update: every screen's data belongs to the
      // old tenant, and re-fetching them piecemeal would show a mix of both.
      window.location.assign('/');
    } catch {
      setBusy(false);
    }
  }, []);

  const current = useMemo(
    () => orgs.find((o) => o.id === actingAs) || null,
    [orgs, actingAs],
  );

  if (!isAdmin) return null;

  const name = current?.name || user?.organisation?.name || 'another tenant';

  return (
    <div className={'act-as-band' + (actingAs ? '' : ' is-home')} role="status">
      {actingAs ? (
        <>
          <span className="act-as-band-who">Acting as {name}</span>
          {left != null && (
            <span className="act-as-band-left">
              {left > 0 ? `${left} min left` : 'expiring'}
            </span>
          )}
          <span className="act-as-band-spacer" />
          <button type="button" disabled={busy} onClick={() => switchTo(null)}>
            Back to my own
          </button>
        </>
      ) : (
        <>
          <span>Platform admin</span>
          <span className="act-as-band-spacer" />
          {/* aria-label rather than a visually-hidden <label>: this codebase
              has no sr-only class, and inventing one for a single control is
              how two half-built conventions start. */}
          <select
            aria-label="Act as a tenant"
            value=""
            disabled={busy || orgs.length === 0}
            onChange={(e) => { if (e.target.value) switchTo(e.target.value); }}
          >
            <option value="">Act as…</option>
            {orgs
              .filter((o) => o.id !== user?.home_organisation_id)
              .map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </>
      )}
    </div>
  );
}
