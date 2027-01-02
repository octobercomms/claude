import { useCallback, useEffect, useState } from 'react';
import { api } from '../utils/api';
// Re-exported so a caller needs one import, not two.
export { elapsedSeconds, formatStopwatch, timerTone } from '../utils/stopwatch';

// The running timer, shared by the Time page and the quick control on a
// client's own page.
//
// One hook rather than two copies, because the rules are not obvious and
// drifting on them would be silent:
//
//   there is at most one timer per person, enforced by a partial unique index
//   as well as by the service, so starting a second is a 409 rather than a
//   second row;
//
//   the duration is computed from NOW() in the database when the timer stops,
//   so nothing here needs to be — or should be — authoritative about elapsed
//   time. The ticking figure a screen shows is cosmetic;
//
//   stopping can come back `capped` (a timer left running past 24 hours) or
//   `needs_review` (past 12), and both have to reach the person rather than
//   being filed quietly.
//
// `switchTo` exists because the quick control sits on a client page where a
// timer may already be running on a different client. Starting there would be
// refused, and making somebody go and stop the other one first is the opposite
// of a quick start.
export function useTimer({ onStopped } = {}) {
  const [live, setLive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setLive(await api.get('/time/timer'));
    } catch {
      // A timer that cannot be read is not an error worth interrupting for;
      // the control simply offers to start one.
      setLive(null);
    }
    setLoaded(true);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // The control mounts once per session, so one fetch on mount is not enough:
  // start a timer in a second tab and this one would show nothing for the rest
  // of the day. The backend's own comment anticipates the second tab; nothing
  // in the frontend acted on it until now.
  //
  // Re-read on focus and on becoming visible, which covers the common case
  // cheaply, plus a slow poll for a tab left open and in view.
  useEffect(() => {
    const again = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    const every = setInterval(again, 60000);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
      clearInterval(every);
    };
  }, [refresh]);

  const start = useCallback(async ({ client_id, kind, note } = {}) => {
    setBusy(true);
    try {
      // kind rides along for internal and new-business time, which carry no
      // client. Dropping it here sends a clientless start the server refuses.
      await api.post('/time/timer/start', { client_id, kind, note: note || null });
      await refresh();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const stop = useCallback(async ({ note } = {}) => {
    setBusy(true);
    try {
      const r = await api.post('/time/timer/stop', { note: note || null });
      await refresh();
      if (onStopped) onStopped(r);
      return { ok: true, ...r };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      setBusy(false);
    }
  }, [refresh, onStopped]);

  // Stop whatever is running and start on this client, in one gesture. Two
  // calls because the server refuses a second concurrent timer, which is the
  // behaviour we want: this is the one place a person actually means "move it".
  const switchTo = useCallback(async ({ client_id, kind, note } = {}) => {
    setBusy(true);
    try {
      const current = await api.get('/time/timer');
      if (current) {
        const r = await api.post('/time/timer/stop', {});
        if (onStopped) onStopped(r);
      }
      await api.post('/time/timer/start', { client_id, kind, note: note || null });
      await refresh();
      return { ok: true };
    } catch (e) {
      // The stop may have succeeded and the start failed, so re-read rather
      // than assuming either state.
      await refresh();
      return { ok: false, error: e.message };
    } finally {
      setBusy(false);
    }
  }, [refresh, onStopped]);

  return { live, busy, loaded, refresh, start, stop, switchTo };
}

/** Whole minutes a timer has been running, for display only. */
export function elapsedMinutes(live) {
  if (!live?.started_at) return 0;
  return Math.max(0, Math.round((Date.now() - new Date(live.started_at).getTime()) / 60000));
}

/** `95` -> `1h 35m`. */
export function formatMinutes(mins) {
  const m = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/**
 * The message a stop should show, so the Time page and the client control
 * cannot disagree about what a forgotten timer means.
 *
 * @param {object} r the stop result
 * @returns {{text: string, tone: 'success'|'error'}}
 */
export function stopMessage(r) {
  if (r?.capped) {
    return {
      tone: 'error',
      text: `That timer ran ${(r.elapsed_minutes / 60).toFixed(1)} hours. Recorded 24h — correct it in Time → Log time.`,
    };
  }
  if (r?.needs_review) {
    return {
      tone: 'error',
      text: `Recorded ${(r.entry.minutes / 60).toFixed(1)} hours. Worth checking that is right.`,
    };
  }
  return { tone: 'success', text: `Recorded ${formatMinutes(r?.entry?.minutes)}.` };
}
