// Transactional email. One provider behind one function, so swapping Brevo for
// something else is a change in this file and nowhere else.
//
// Required Pages secrets:
//   BREVO_API_KEY     the transactional key
//   MAIL_FROM         the sender address, verified with the provider
//   MAIL_FROM_NAME    optional display name
//
// Campaign email (brief delivery, weekly digest, annual reconfirmation) is
// Mailchimp's job and does not come through here.

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

export function mailConfigured(env) {
  return Boolean(env.BREVO_API_KEY && env.MAIL_FROM);
}

export async function sendMail(env, { to, toName, subject, text, replyTo }) {
  if (!mailConfigured(env)) {
    return { ok: false, reason: 'not_configured' };
  }
  const body = {
    sender: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME || 'The Davidson Prize' },
    to: [{ email: to, ...(toName ? { name: toName } : {}) }],
    subject,
    textContent: text,
  };
  if (replyTo) body.replyTo = { email: replyTo };

  let response;
  try {
    response = await fetch(BREVO_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(body),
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
  return { ok: true };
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
