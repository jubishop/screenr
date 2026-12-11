-- Title mentions with # in replies, title comments, posts, and reviews, and
-- the mentioned-in cards on the mentioned title's page
-- (docs/product-brief.md#mentions--2026-11-12, issue #667). A row names a
-- friend in member_id or a title in title_id. The stored body holds the
-- title's name as of the save, so the previous release, which joins only
-- members' rows, shows it as plain text.
ALTER TABLE mention ADD COLUMN title_id text REFERENCES title(id) ON DELETE CASCADE;
ALTER TABLE mention DROP CONSTRAINT mention_target;
ALTER TABLE mention ADD CONSTRAINT mention_target CHECK (num_nonnulls(member_id,title_id)=1);
-- A title page reads the cards of the items that mention its title.
CREATE INDEX mention_title ON mention(title_id) WHERE title_id IS NOT NULL;
-- When the item first mentioned the target: a save keeps the time of a title
-- the item already mentioned, and a card shows at it. Existing rows, all of
-- friends, take the migration's time.
ALTER TABLE mention ADD COLUMN mentioned_at timestamptz NOT NULL DEFAULT now();

-- The previous release's account erasure stores an item's mentions again
-- after taking an erased member's name out of its text, and would store a
-- title's row it doesn't know with neither target. Skip such a row, so that
-- erasure still works after a rollback and the title's name stays as plain
-- text. A later migration drops this trigger once every retained release
-- includes this one.
CREATE FUNCTION screenr_skip_untargeted_mention() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RETURN NULL;
END
$$;
CREATE TRIGGER mention_skip_untargeted BEFORE INSERT ON mention
FOR EACH ROW WHEN (NEW.member_id IS NULL AND NEW.title_id IS NULL)
EXECUTE FUNCTION screenr_skip_untargeted_mention();

-- A title the member marked Not interested counts among the titles they
-- interacted with, by when they marked it. Existing rows take the
-- migration's time; the previous release's inserts take the default.
ALTER TABLE not_interested ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
