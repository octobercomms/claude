import { json, badRequest, forbidden, readJson, guard } from '../../../lib/http.js';
import { adminOk } from '../../../lib/auth.js';
import { getSetting, setSetting, logEvent } from '../../../lib/db.js';
import { emailKey } from '../../../lib/validate.js';

// The handful of settings that are worth changing without a deploy. A Pages
// secret only reaches a deployment made after it was saved, so anything that
// might need changing in a hurry does not belong there.
//
// Only the alert inbox lives here so far. The cycle and board_open are in the
// same table but are not exposed yet, because changing either mid-cycle has
// consequences that want thinking about rather than a text box.

export const onRequestGet = guard(async ({ request, env }) => {
  if (!(await adminOk(request, env))) return forbidden();
  const stored = (await getSetting(env.DB, 'alert_email', '')) || '';
  return json({
    ok: true,
    alert_email: {
      value: stored || env.ALERT_EMAIL || '',
      // Which of the two is in force, so the screen can say whether editing
      // here will actually change anything.
      source: stored ? 'setting' : env.ALERT_EMAIL ? 'environment' : 'none',
      fallback: env.ALERT_EMAIL || '',
    },
  });
});

export const onRequestPut = guard(async ({ request, env }) => {
  if (!(await adminOk(request, env))) return forbidden();
  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const raw = String(body.alert_email == null ? '' : body.alert_email).trim();

  // An empty value is a deliberate clear, not a mistake: it hands the job back
  // to ALERT_EMAIL, or switches the alerts off if there is no fallback either.
  if (!raw) {
    await setSetting(env.DB, 'alert_email', '');
    await logEvent(env.DB, 'setting_changed', 'alert_email', { action: 'cleared' });
    return json({
      ok: true,
      alert_email: {
        value: env.ALERT_EMAIL || '',
        source: env.ALERT_EMAIL ? 'environment' : 'none',
        fallback: env.ALERT_EMAIL || '',
      },
    });
  }

  const address = emailKey(raw);
  if (!address) {
    return badRequest('That email address does not look right.', { errors: { alert_email: 'Check this.' } });
  }

  await setSetting(env.DB, 'alert_email', address);
  // The address itself stays out of the log: events are append-only and
  // erasure does not reach them. That it changed, and when, is the useful part.
  await logEvent(env.DB, 'setting_changed', 'alert_email', { action: 'set' });

  return json({
    ok: true,
    alert_email: { value: address, source: 'setting', fallback: env.ALERT_EMAIL || '' },
  });
});
