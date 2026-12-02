import React, { useEffect, useState } from 'react';
import { useTimer, elapsedMinutes, formatMinutes, stopMessage } from '../hooks/useTimer';
import { useToast } from '../context/ToastContext';

// Start a timer on the client whose page you are already on.
//
// The Time page has a client picker because it is a page about time. Here the
// client is the page, so picking one again is a step that exists only because
// the control was written somewhere else first.
//
// Three states, and the third is the reason this is not just a button:
//
//   nothing running            -> Start
//   running on THIS client     -> the elapsed figure, and Stop
//   running on ANOTHER client  -> says which, and offers to move it here
//
// That third one is the common case for anyone who works across clients. The
// server refuses a second concurrent timer, so without this the control would
// show Start, throw a 409, and leave you to go and find the other one.
export default function ClientTimer({ clientId, clientName }) {
  const toast = useToast();
  const { live, busy, loaded, start, stop, switchTo } = useTimer({
    onStopped: (r) => { const m = stopMessage(r); toast(m.text, m.tone); },
  });
  // Redraws the elapsed figure. The stored duration comes from the server, so
  // this clock is cosmetic and a wrong one cannot invent hours.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => setTick(n => n + 1), 30000);
    return () => clearInterval(t);
  }, [live]);

  if (!loaded) return null;

  const mine = live && live.client_id === clientId;
  const elsewhere = live && live.client_id !== clientId;

  async function onStart() {
    const r = await start({ client_id: clientId });
    if (!r.ok) toast(r.error, 'error');
  }
  async function onStop() {
    const r = await stop();
    if (!r.ok) toast(r.error, 'error');
  }
  async function onSwitch() {
    const r = await switchTo({ client_id: clientId });
    if (!r.ok) toast(r.error, 'error');
    else toast(`Timer moved to ${clientName || 'this client'}.`, 'success');
  }

  if (mine) {
    return (
      <div className="row" style={{ gap: 'var(--s2)', alignItems: 'center' }} data-testid="client-timer">
        {/* chip-success, not nav-chip. nav-chip is built for the dark rail —
            a 22% white border and inherited light text — so on the cream hero
            it rendered as grey on cream and could not be read. The drive did
            not catch that: it asserts the text is there, and it was. */}
        <span className="chip chip-success" title="Running on this client">
          ● {formatMinutes(elapsedMinutes(live))}
        </span>
        <button className="btn btn-primary" onClick={onStop} disabled={busy}>
          {busy ? 'Stopping…' : 'Stop'}
        </button>
      </div>
    );
  }

  if (elsewhere) {
    return (
      <div className="row" style={{ gap: 'var(--s2)', alignItems: 'center' }} data-testid="client-timer">
        <span className="body-xs text-muted" title={`Running on ${live.client_name}`}>
          Timer on {live.client_name}
        </span>
        <button className="btn btn-secondary" onClick={onSwitch} disabled={busy}
          title={`Stop the timer on ${live.client_name} and start one here`}>
          {busy ? 'Moving…' : 'Move here'}
        </button>
      </div>
    );
  }

  return (
    <div data-testid="client-timer">
      <button className="btn btn-secondary" onClick={onStart} disabled={busy}>
        {busy ? 'Starting…' : 'Start timer'}
      </button>
    </div>
  );
}
