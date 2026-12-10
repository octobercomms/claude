# Privacy notice: the Collaborators Board

This file is the source of truth for the notice published at `#/privacy` on the
board. Edit it here, then mirror the change into `viewPrivacy()` in
`dev/davidson-collaborators/public/index.html`. A test fails if the two drift on
the headings.

Everything below was written against the code, not from a template. Where the
notice makes a factual claim, the claim is checkable:

| Claim | Where it comes from |
|---|---|
| Fields collected | `schema/0001_init.sql`, `lib/validate.js` |
| What the public sees | `publicPerson()` and `publicTeam()` in `lib/db.js` |
| Email never shown | `publicPerson()` omits it; introductions are relayed server side |
| Link and cookie lifetimes | `LOGIN_LINK_MINUTES`, `CLAIM_LINK_DAYS`, `SESSION_DAYS`, `ADMIN_HOURS` in `lib/auth.js` |
| What erasure leaves | `erasePerson()` in `lib/db.js` |
| No analytics | no third-party script tags in `public/index.html`, fonts self-hosted |

Five things are marked **[CONFIRM]**. They are facts about the Foundation and
its contracts that are not mine to invent. Three things are marked **[BUILD]**:
the notice commits to them and the code does not do them yet.

---

## Privacy notice

**The Davidson Prize Collaborators Board**

Last updated: [CONFIRM: date this is approved]

### Who is responsible for your information

The Alan Davidson Foundation is the data controller for the Collaborators
Board. It decides what the board is for and what happens to the information on
it.

Alan Davidson Foundation
C/o HaysMac LLP
10 Queen Street Place
London EC4R 1AG
United Kingdom

Registered charity number 1160259.

Caro Communications runs the Prize's communications and administers the board
on the Foundation's instructions.

To ask us anything about your information, or to use any of the rights below,
email hello@thedavidsonprize.com.

[CONFIRM: whether a named data protection contact should appear here instead.]

### What the board is

The Collaborators Board is a public list of people who want to be part of a
team for The Davidson Prize. You write your own entry, we publish it, and other
entrants can find you. You are in control of it: you can hide it or delete it
yourself at any time.

### What we collect, and why

**When you add yourself to the board**

Your name, your email address, your discipline, your role in your own words,
the region you work in, roughly how many hours a week you have, a short
description of yourself, up to three tags and up to three links. There is no
photo upload.

We use this to publish your entry and to email you the brief.

**When you register a team**

The team name, the angle you are taking, the lead practice name and its ARB or
RIAI number as you give it to us, and the roles you are still looking for. We
do not check registration numbers. We publish them as given.

If you add people to your team, we collect their name and email address so we
can email them a link to confirm or remove themselves.

**When someone else adds you to a team**

We email you once, to tell you who has listed you and to give you a link to
confirm your place or remove yourself. Until you confirm, your name appears on
that team's page as an unconfirmed member. Your email address does not. The
link works for 60 days.

**When you ask for an introduction, or apply to a team**

Your name, your email address and your message. We send the message on by
email. The person receiving it sees your name, your message and your email
address, so they can reply to you directly. You never see theirs. We keep a
record of who contacted whom, when, and what was said, so we can deal with
complaints about misuse of the board.

**When you sign in**

There are no passwords. We email you a single-use link that works for 30
minutes. We store only a one-way hash of it, so a copy of our database does not
contain a working link to anybody's account. When you use it, we set a cookie
that keeps you signed in for 30 days.

**The spam check**

Forms on the board are protected by Cloudflare Turnstile. Your IP address is
sent to Cloudflare to run that check. The board does not store it.

**Our records**

We keep a log of what happened to your entry: created, edited, published,
hidden, deleted, consent given, consent withdrawn. We keep it so we can show
what you agreed to and when, and so we can answer you accurately if you ask us
what we hold. The log records the action and the date against your entry's
reference. Where it needs to count things against an email address or an IP
address, for example to stop somebody firing sign-in emails at an address they
do not own, it stores a one-way hash of that address rather than the address
itself.

**Marketing**

If you tick the separate box, we will email you about the Prize, its deadlines
and future editions. That box is never ticked for you, and ticking it is not a
condition of being on the board or of getting the brief.

### What is public, and what is not

Public, to anyone who visits the board:

- Your name, discipline, role, region, hours, description, tags and links
- Your status: available, on a team, or dormant
- The teams you have confirmed you are part of

Never public:

- Your email address
- Anything you write in an introduction, other than to the person you sent it to
- Your hours, if you leave them blank, and any field you leave blank

When the board opens, it is open to the public and search engines can index it.
Write your entry on the basis that anybody can read it and that it may appear
in search results. If you would rather not be listed yet, switch off "show my
card on the board" and your entry stays private until you turn it on.

Administrators at the Foundation and at Caro Communications can see your email
address, can hide or block an entry that breaks the code of conduct, and can
export the board, including email addresses, as a spreadsheet.

### Our lawful bases

| What we do | Basis |
|---|---|
| Publish the entry you wrote and let others find you | Your consent |
| Email you the brief | Your consent |
| Pass on an introduction you asked us to send | Your consent, and our legitimate interest in running a board that works |
| Email you once because somebody listed you on their team | Our legitimate interest in telling you that your name has been used, and giving you a way to remove it |
| Email you about the Prize | Your consent, which you can withdraw at any time |
| Spam checks, moderation, our records | Our legitimate interest in keeping the board usable and in being able to account for what we did |

Where we rely on consent, you can withdraw it at any time, and withdrawing it
does not affect anything we did before you withdrew it. Where we rely on
legitimate interests, you can object, and we will stop unless we have a reason
we can show you.

### Who else handles it

- **Cloudflare:** hosts the board, holds the database and runs the spam check.
- **Brevo:** sends our emails.

Both act on our instructions under contract. We do not sell your information
and we do not share it with anyone else, except where the law requires it.

### Where your information is held

Your entry is held in Cloudflare's database, in its Western Europe region,
which covers the UK and countries in the European Economic Area. Cloudflare is
a United States company, so some of its processing happens outside the UK. Its
contract with us applies the clauses UK law provides for that: the European
Commission's standard contractual clauses as amended by the Information
Commissioner's International Data Transfer Addendum.

[CONFIRM: the same sentence for whoever sends the email, once the sender is
settled. Mailchimp is a United States company and the transfer relies on the UK
extension to the EU-US Data Privacy Framework, or on the same clauses as a
fallback. Brevo holds data in the EU and the transfer relies on UK adequacy.]

### How long we keep it

- **Your entry**: until you delete it. We will ask you once a cycle whether you
  still want to be listed. If you do not confirm for three cycles in a row, we
  delete it. **[BUILD]** the reconfirmation email and the cycle-end deletion job.
- **After you delete it**: a reference, the discipline, the cycle and the fact
  that a deletion happened on that date. Nothing that names you, nothing you
  wrote, no address. Your sign-in links and sessions are destroyed in the same
  moment, your name comes off any team roster, and the introductions you sent
  stop carrying your name or your words.
- **Introductions**: the record is kept for the cycle it was sent in and for
  twelve months afterwards, then deleted. **[BUILD]** the deletion job.
- **Unconfirmed team invitations**: the link stops working after 60 days. If you
  never respond, the lead can remove you, and the invitation is deleted at the
  end of the cycle. **[BUILD]** the cycle-end deletion job.
- **Our log of what happened**: for as long as the board runs. It holds
  references, dates and hashes, not addresses.
- **The marketing list**: until you unsubscribe.

### Your rights

You can ask us to:

- give you a copy of what we hold about you
- correct anything that is wrong
- delete your entry
- stop using your information, or restrict how we use it
- hand over what you gave us in a portable form
- stop relying on your consent

You can do most of this yourself, straight away, from the link in your sign-in
email: edit any field, hide your entry, or delete it outright. For anything
else, email hello@thedavidsonprize.com and we will reply within one month.

If you are not happy with how we have handled your information, you can
complain to the Information Commissioner's Office at ico.org.uk, or on
0303 123 1113. We would rather you came to us first so we can put it right.

### Cookies

The board sets two cookies, and only when they are needed:

| Cookie | What it does | How long |
|---|---|---|
| `dpc_session` | Keeps you signed in after you use an email link | 30 days |
| `dpc_admin` | Keeps an administrator signed in | 12 hours |

Both are HttpOnly, so no script on the page can read them, and neither can be
sent from another site. Cloudflare's spam check may set a short-lived cookie of
its own to remember that you have already passed it.

There are no analytics, no advertising and no third-party tracking on the board.
Nothing loads from another company's servers, the fonts included. That is why
you are not being asked to accept cookies: the two we set are the ones needed
to let you sign in, which the rules exempt.

### Age

You need to be 18 or over to add yourself to the board.

### Changes

If we change how the board handles your information, we will update this notice
and change the date at the top. If the change is significant and you are on the
board, we will email you.

---

## Outstanding before launch

Settled on 10 December 2026: the registered address and charity number
(1160259), and the database region, which the Cloudflare dashboard shows as
Western Europe with no jurisdiction set.

**[CONFIRM] with the Foundation and Caro, in writing:**

1. Who sends the email. The code calls Brevo. Daniel says the Prize uses
   Mailchimp. The two have different answers on where data sits, so the notice
   cannot be finished until this is settled, and if it is Mailchimp then
   `lib/email.js` has to change.
2. Whether a named data protection contact replaces hello@thedavidsonprize.com.
3. The approval date for the notice, which is the date the Foundation signs it
   off and not the date it was drafted.
4. Whether the Foundation or Caro is the one that answers rights requests in
   practice, and who checks the inbox.
5. Cloudflare's DPA is at version 6.4 (April 2026). The transfer wording above
   was checked against the text of 6.2 and a third-party reproduction of the
   same clauses. Read 6.4 before the notice is approved.

**The database's jurisdiction, while it is still cheap to change.** D1 has two
separate settings. The region, here Western Europe, is a placement hint that
covers the UK and several EU countries. The jurisdiction is the hard
constraint, and `davidson-collaborators` was created with none, so nothing
guarantees where the data sits. Jurisdiction cannot be added to a database that
already exists: it would mean creating a new one, repointing the binding and
migrating again. The database currently holds the schema and no real records,
so the cost of doing it is close to zero today and rises the moment the board
opens. Cloudflare offers an `eu` jurisdiction, not a UK one, so this buys an EU
guarantee rather than a UK one. Worth a decision now rather than in February.

**[BUILD] before the board opens, or the notice is not true:**

1. The reconfirmation email at the start of each cycle, and the deletion of
   entries that have not been reconfirmed for three cycles. The
   `dormant_cycles` column exists and nothing increments it.
2. A cycle-end job that deletes introduction records older than the cycle plus
   twelve months, and unconfirmed team invitations from closed cycles.
3. A one-click unsubscribe in the marketing emails, and a path from it back to
   `consent_marketing = 0`.

**Related documents still to write:**

- Code of conduct, which this notice refers to and the footer links to
- DPIA, which the public directory plus the third-party-naming route needs
- ROPA entry for the Foundation
- The wording of the confirm-or-remove email

**One decision worth taking deliberately.** A team lead can type somebody's
name into their roster, and that name is shown publicly as an unconfirmed
member before that person has agreed to anything. The notice above discloses it
honestly. The alternative is to show the role and leave the name out until they
confirm, which removes the disclosure entirely and costs the lead nothing.
Recommend the second.
