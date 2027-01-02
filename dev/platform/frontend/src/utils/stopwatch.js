// The running timer's clock face.
//
// Its own module, with no imports, because hooks/useTimer.js pulls in the api
// layer and so cannot be loaded by a unit test. These two are pure and are the
// part worth pinning: an off-by-one in the padding is the difference between
// "7:12" reading as seven minutes and as seven hours.

// Seconds a timer has been running.
//
// Derived from started_at on every tick rather than counted up, so a throttled
// background tab and a sleeping laptop both recover exactly instead of drifting
// by however long they were asleep. Clamped at zero for a browser clock running
// ahead of the server's, which is the same guard elapsedMinutes already uses.
export function elapsedSeconds(live, now = Date.now()) {
  if (!live || !live.started_at) return 0;
  return Math.max(0, Math.floor((now - new Date(live.started_at).getTime()) / 1000));
}

// `4327` -> `1:12:07`, `727` -> `12:07`.
//
// A stopwatch, deliberately a different vocabulary from formatMinutes in
// useTimer, which is a ledger (`1h 42m`). A clock answers "is it going, and how
// long so far"; a ledger answers "how much". Harmonising one into the other
// breaks the other, so they stay apart.
//
// Minutes are zero padded under an hour because `7:12` reads as seven hours.
// Hours are not padded, because `01:12:07` reads as a video duration.
export function formatStopwatch(totalSeconds) {
  const t = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

// How alarming the pill should look. timeTracking.js already knows a long timer
// is probably a mistake: it flags one past 12 hours as needs_review and caps one
// past 24. Today you only find that out when you stop. These thresholds put the
// warning where it will be seen instead.
export const WARN_AFTER_SECONDS = 6 * 3600;
export const ALARM_AFTER_SECONDS = 12 * 3600;

export function timerTone(totalSeconds) {
  const t = Number(totalSeconds) || 0;
  if (t >= ALARM_AFTER_SECONDS) return 'alarm';
  if (t >= WARN_AFTER_SECONDS) return 'warn';
  return 'normal';
}
