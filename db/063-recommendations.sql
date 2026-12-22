-- Titles that a member's own AI agent recommends to them through the member
-- API (docs/for-you.md, issue #935). Only the member and their API key read
-- them. A row stays for good once it leaves the waiting list, since it holds
-- the member's note. Deleting the member's profile or the title deletes it,
-- so the previous release's account deletion and catalog cleanup, which
-- don't know this table, still work.
CREATE TABLE recommendation (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL REFERENCES profile(user_id) ON DELETE CASCADE,
  title_id text NOT NULL REFERENCES title(id) ON DELETE CASCADE,
  -- What made it. A later migration adds any other source.
  source text NOT NULL CHECK (source IN ('agent')),
  reason text CHECK (char_length(reason) BETWEEN 1 AND 280),
  note text CHECK (char_length(note) BETWEEN 1 AND 500),
  -- Waiting until the member dismisses it or the agent withdraws it, at
  -- ended_at. Nothing else ends it.
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','dismissed','withdrawn')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CONSTRAINT recommendation_ended CHECK ((state='waiting')=(ended_at IS NULL))
);
-- One waiting recommendation per title.
CREATE UNIQUE INDEX recommendation_waiting ON recommendation(user_id,title_id) WHERE state='waiting';
CREATE INDEX recommendation_member ON recommendation(user_id,created_at);
CREATE INDEX recommendation_title ON recommendation(title_id);
-- A change to the reason, the note, or the state is an edit, which the
-- member API's `since` finds.
CREATE TRIGGER recommendation_touch BEFORE UPDATE ON recommendation
FOR EACH ROW WHEN ((OLD.reason,OLD.note,OLD.state) IS DISTINCT FROM (NEW.reason,NEW.note,NEW.state))
EXECUTE FUNCTION screenr_touch();

-- When each member last opened the For you tab, which tells its new
-- recommendations. It stays out of profile, whose writes advance the change
-- mark that every feed's refresh reads (db/040-screen-changes.sql).
CREATE TABLE recommendations_opened (
  user_id text PRIMARY KEY REFERENCES profile(user_id) ON DELETE CASCADE,
  opened_at timestamptz NOT NULL
);
