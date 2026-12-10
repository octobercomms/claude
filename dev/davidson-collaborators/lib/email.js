// Transactional email: sign-in links, claim links, introductions.
//
// One provider behind one function, so changing provider is a change in this
// file and nowhere else. The key is named MAIL_API_KEY rather than after a
// vendor, so swapping provider does not touch config.js, wrangler.toml or the
// deploy notes.
//
// Required Pages secrets:
//   MAIL_API_KEY      the transactional sending key
//   MAIL_FROM         the sender address, verified with the provider
//   MAIL_FROM_NAME    optional display name
//
// Campaign email (brief delivery, weekly digest, annual reconfirmation) is a
// separate job and does not come through here.
//
// Provider: Mailchimp Transactional (Mandrill). Two things about its API that
// the code below has to respect:
//   - the key goes in the JSON body, not a header
//   - a rejected or invalid recipient still returns HTTP 200, with the reason
//     in a per-recipient status, so the status is what decides, not the code
import { getSetting } from './db.js';

const MAIL_ENDPOINT = 'https://mandrillapp.com/api/1.0/messages/send.json';
const ACCEPTED = new Set(['sent', 'queued', 'scheduled']);

export function mailConfigured(env) {
  return Boolean(env.MAIL_API_KEY && env.MAIL_FROM);
}

export async function sendMail(env, { to, toName, subject, text, replyTo }) {
  if (!mailConfigured(env)) {
    return { ok: false, reason: 'not_configured' };
  }
  const message = {
    from_email: env.MAIL_FROM,
    from_name: env.MAIL_FROM_NAME || 'The Davidson Prize',
    to: [{ email: to, ...(toName ? { name: toName } : {}), type: 'to' }],
    subject,
    text,
  };
  if (replyTo) message.headers = { 'Reply-To': replyTo };

  let response;
  try {
    response = await fetch(MAIL_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: env.MAIL_API_KEY, message }),
    });
  } catch (err) {
    console.error('mail transport failed', String(err));
    return { ok: false, reason: 'transport' };
  }
  if (!response.ok) {
    // The provider's body can carry the recipient address, so log the status
    // and nothing else.
    console.error('mail rejected', response.status);
    return { ok: false, reason: `status_${response.status}` };
  }

  // A 200 is not a send. The body is one entry per recipient and any of them
  // can carry a refusal, so read it rather than trusting the code.
  let results;
  try {
    results = await response.json();
  } catch {
    console.error('mail response unreadable');
    return { ok: false, reason: 'unreadable' };
  }
  if (!Array.isArray(results) || results.length === 0) {
    console.error('mail response not a recipient list');
    return { ok: false, reason: 'unexpected_response' };
  }
  const refused = results.find((r) => !ACCEPTED.has(String(r && r.status)));
  if (refused) {
    // reject_reason is a fixed vocabulary and holds no address.
    console.error('mail not accepted', String(refused.status), String(refused.reject_reason || ''));
    return { ok: false, reason: `rejected_${refused.status}` };
  }
  return { ok: true };
}

// -------------------------------------------------------------------- alerts
// The board publishes a card the moment it is made, so whoever administers it
// has to hear about one without watching the admin screen. ALERT_EMAIL is the
// shared inbox that gets these. It is a plain variable, not a secret.
//
// An alert carries the name and nothing that identifies a person further: no
// address, no bio, no links. The admin screen holds those, behind the token.

// Where the alerts go. The stored setting wins, because it can be changed on
// the admin screen in a few seconds; ALERT_EMAIL on the Pages project is the
// fallback, and changing that one needs a redeploy. Either can be absent.
export async function alertRecipient(db, env) {
  let stored = '';
  try {
    stored = (await getSetting(db, 'alert_email', '')) || '';
  } catch (err) {
    // A database that cannot be read must not take a signup down with it.
    console.error('alert address lookup failed', String(err));
  }
  return String(stored || env.ALERT_EMAIL || '').trim();
}

export async function notifyAdmin(env, db, message) {
  if (!mailConfigured(env)) return { ok: false, reason: 'not_configured' };
  const to = await alertRecipient(db, env);
  if (!to) return { ok: false, reason: 'not_configured' };
  const sent = await sendMail(env, { to, ...message });
  if (!sent.ok) console.error('alert not sent', sent.reason);
  return sent;
}

export function newCardAlert({ name, group, region, origin }) {
  return {
    subject: `New card on the Collaborators Board: ${name}`,
    text: `${name} has put a card on the board.

Discipline: ${group || 'not given'}
Region: ${region || 'not given'}

The card is public now. To read it in full, or to hold it:

${origin}/#/admin

The Davidson Prize
`,
  };
}

export function reportAlert({ name, reason, origin }) {
  return {
    subject: `A card has been reported: ${name}`,
    text: `Somebody has reported ${name}'s card on the Collaborators Board.

What they said:

${reason}

Nothing has happened to the card. Reporting it does not hide it, because that
would let any passer-by take a card down. Read it and decide:

${origin}/#/admin

The Davidson Prize
`,
  };
}

export function newTeamAlert({ teamName, leadName, members, origin }) {
  const invited = Number(members) || 0;
  return {
    subject: `New team on the Collaborators Board: ${teamName}`,
    text: `${leadName} has registered a team.

Team: ${teamName}
People invited besides the lead: ${invited}

The team is public now. To read it in full, or to hold it:

${origin}/#/admin

The Davidson Prize
`,
  };
}

// ------------------------------------------------------------------ messages
// Plain text on purpose. These are short, they must survive every client, and
// a styled HTML template is one more thing to keep in brand.

export function loginEmail({ name, url, isNew }) {
  const greeting = name ? `Hello ${name},` : 'Hello,';
  const opening = isNew
    ? 'Your card is on the Collaborators Board. Use the link below to see it, edit it, or hold it private.'
    : 'Here is your sign-in link for the Collaborators Board.';
  return {
    subject: isNew ? 'Your Collaborators Board card' : 'Sign in to the Collaborators Board',
    text: `${greeting}

${opening}

${url}

The link works once and expires in 30 minutes. If you did not ask for it, ignore this email and nothing happens.

The Davidson Prize
`,
  };
}

export function claimEmail({ name, teamName, url }) {
  const greeting = name ? `Hello ${name},` : 'Hello,';
  return {
    subject: `You have been listed on a Davidson Prize team: ${teamName}`,
    text: `${greeting}

${teamName} has listed you as a member of their team for The Davidson Prize 2027.

Confirm or remove yourself here:

${url}

If you do nothing you stay listed as unconfirmed, and the team sees that. Removing yourself takes one click and tells nobody off.

The Davidson Prize
`,
  };
}

export function introEmail({ toName, fromName, teamName, message, kind }) {
  const greeting = toName ? `Hello ${toName},` : 'Hello,';
  const what =
    kind === 'invite'
      ? `${fromName} would like you to join their Davidson Prize team${teamName ? `, ${teamName}` : ''}.`
      : kind === 'application'
        ? `${fromName} would like to join${teamName ? ` ${teamName}` : ' your team'}.`
        : `${fromName} asked to be introduced to you through the Collaborators Board.`;
  const subject =
    kind === 'invite'
      ? 'An invitation from a Davidson Prize team'
      : kind === 'application'
        ? `Someone would like to join${teamName ? ` ${teamName}` : ' your team'}`
        : 'An introduction request';
  return {
    subject,
    text: `${greeting}

${what}

What they wrote:

${message}

Reply to this email to reach them. Your address stays hidden until you do.

The Davidson Prize
`,
  };
}
