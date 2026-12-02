-- Sending a Growth Snapshot to the prospect who asked for it.
--
-- Until now the snapshot had no send path at all. The thirteen routes under
-- /api/leads cover gather, refine, images and PDF, and none of them emails
-- anything — so the only way to get a snapshot to the person who requested it
-- was to press the PDF button and write the email by hand. The first real
-- public submission arrived on 2 Dec 2026 and that is what it took.
--
-- The snapshot is not shareable as a link, which is why this attaches the PDF
-- rather than sending a URL. /api/leads/:id/preview.html is behind
-- authenticate + requireAdmin, and the public widget route exposes a snapshot
-- only in the response to its own POST: there is no GET by public_token, so
-- that token identifies a widget session and attributes a booking, and is not
-- a share link. Sending either URL would show the prospect a login wall.
--
-- status and sent_at already exist and already mean this — the documented flow
-- is new -> gathered/drafted -> sent -> booked -> archived — so this adds only
-- what they cannot carry: the draft being reviewed, and who it went out as.

-- The reviewed draft: { subject, body, drafted_at, model }. Kept so a draft
-- survives a page reload and an edited one is not silently replaced by a
-- regenerated one.
ALTER TABLE snapshot_leads ADD COLUMN IF NOT EXISTS email_draft JSONB;

-- The display name and reply-to the send actually went out as, recorded at
-- send time rather than looked up later: the sender list is a setting and can
-- change, and "who sent this" has to stay answerable after it does.
ALTER TABLE snapshot_leads ADD COLUMN IF NOT EXISTS email_sent_as TEXT;
