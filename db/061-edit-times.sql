-- Creation and edit times for the member API's `since` and `until` filters
-- (docs/member-api.md#pagination-and-dates, issue #901), which count each
-- item by its last edit, or by its creation when it can't be edited.
--
-- Each kind that a member edits in place records its last change in
-- updated_at: a watch status with its finished date, a review, a top 10
-- place's rank, and a reaction's kind. A trigger moves it on every change,
-- so every write path keeps it, the previous release's too while it runs
-- beside this one. Recommend, Want to watch, and top 10 feed entries keep
-- using activity_at, which moves each time they turn on or change.
CREATE FUNCTION screenr_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- A status's or review's last action is its last change, except a finished
-- date set on its own, which earlier releases didn't record.
ALTER TABLE watch_progress ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
UPDATE watch_progress SET updated_at=activity_at;
CREATE TRIGGER watch_progress_touch BEFORE UPDATE ON watch_progress
FOR EACH ROW WHEN ((OLD.status,OLD.finished_on,OLD.active) IS DISTINCT FROM (NEW.status,NEW.finished_on,NEW.active))
EXECUTE FUNCTION screenr_touch();

ALTER TABLE review ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
UPDATE review SET updated_at=activity_at;
CREATE TRIGGER review_touch BEFORE UPDATE ON review
FOR EACH ROW WHEN ((OLD.rating,OLD.body,OLD.spoiler,OLD.active) IS DISTINCT FROM (NEW.rating,NEW.body,NEW.spoiler,NEW.active))
EXECUTE FUNCTION screenr_touch();

-- A top 10 place starts when its title joins the list, and changes with its
-- rank, including when a removal or move above shifts it. Places from before
-- this migration take their feed entry's times.
ALTER TABLE top_ten
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
UPDATE top_ten t SET created_at=coalesce(e.added_at,e.created_at),
  updated_at=greatest(coalesce(e.added_at,e.created_at),e.activity_at)
FROM top_ten_entry e WHERE e.owner_id=t.owner_id AND e.title_id=t.title_id;
CREATE TRIGGER top_ten_touch BEFORE UPDATE ON top_ten
FOR EACH ROW WHEN (OLD.rank IS DISTINCT FROM NEW.rank)
EXECUTE FUNCTION screenr_touch();

-- Reactions and blocks had no times; those from before this migration take
-- its time. A script reads a member's reactions by member.
ALTER TABLE reaction
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE TRIGGER reaction_touch BEFORE UPDATE ON reaction
FOR EACH ROW WHEN (OLD.kind IS DISTINCT FROM NEW.kind)
EXECUTE FUNCTION screenr_touch();
CREATE INDEX reaction_user ON reaction(user_id);

ALTER TABLE block ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
