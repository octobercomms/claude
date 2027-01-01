-- Opportunity Radar: not_pursued, and the status words recorded on the columns
-- themselves rather than only in a comment in 270.
--
-- 270 shipped, so its text can no longer be corrected in place: the file has to
-- stay what actually ran. This carries the current list instead, and puts it
-- where psql \d+ and any future reader will find it without going back through
-- the history.
--
-- The new word exists because of what the missed sweep was doing. match.js
-- stores every scored pair, below-threshold ones included, on purpose: the
-- model call has already happened, the row is nearly free, and keeping it means
-- lowering the threshold later surfaces near-misses that were already judged.
-- But the sweep then marked all of them 'missed' when a deadline passed, with
-- no score condition. One RIBA deadline with fifteen clients on the books
-- manufactured fourteen failures nobody had ever been shown.
--
-- That number is printed in red on Clients & owners, listed under "Missed last
-- week" in the Monday digest, put in that email's subject line, and totalled in
-- the quarterly review. So below the line gets its own word: Corbel scored it,
-- judged it was not for this client, and said nothing to anybody. Not a miss,
-- not a decision. Hard rule 8 in the brief is why this distinction exists at
-- all; this is its third case, after closed_before_seen and awaiting_outcome.
--
-- No data change. The status columns are free text with no CHECK constraint, by
-- design in 270, so adding a word is a code change and a comment, never a
-- migration that has to be timed against a deploy. Rows written before this
-- landed keep whatever they say; the sweep writes the new word from its next
-- run, and the quarterly review counts it apart from that moment.

COMMENT ON COLUMN opportunities.status IS
  'new | reviewed | entering | entered | declined | missed, plus three words that exist so the missed count stays honest: '
  'closed_before_seen (the deadline had already passed when we first found it, so not a miss by the agency); '
  'awaiting_outcome (closed while marked entering, so somebody committed and the result is a question for a person); '
  'not_pursued (the deadline passed with no client scored at or above the threshold, so it was never a candidate). '
  'Free text, not an enum: adding a word is a code change, not a migration timed against a deploy.';

COMMENT ON COLUMN opp_matches.status IS
  'new | reviewed | entering | entered | declined | missed, plus awaiting_outcome (committed to, deadline passed, result not recorded) '
  'and not_pursued (scored below the threshold in force, never surfaced, never alerted on). '
  'A decision a person recorded outranks a fresh model opinion: the matching upsert carries WHERE status = ''new''.';

COMMENT ON COLUMN opp_matches.match_score IS
  'The model''s 0 to 1 score. Null means the scoring call failed, which the sweep treats as below the line rather than as a miss: '
  'nobody saw that pair either. Stored for every pair, including below-threshold ones, so lowering the threshold later surfaces '
  'near-misses that were already judged instead of needing the back catalogue re-scored.';
