-- The private Not interested watch status
-- (docs/product-brief.md#not-interested--2026-12-07, issue #749). Only its
-- owner sees it, so it has no feed entry, conversation, or audience, and it
-- lives apart from feed_item and watch_progress, which feeds read. A row
-- makes Not interested the member's current status for the title. Deleting
-- the member's profile or the title deletes it, so the previous release's
-- account deletion and catalog cleanup, which don't know this table, still
-- work.
CREATE TABLE not_interested (
  user_id text NOT NULL REFERENCES profile(user_id) ON DELETE CASCADE,
  title_id text NOT NULL REFERENCES title(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id,title_id)
);
CREATE INDEX not_interested_title ON not_interested(title_id);

-- Feeds read the reader's own status, Not interested included, so writes
-- advance the screen change mark (db/040-screen-changes.sql).
CREATE TRIGGER not_interested_screen_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON not_interested
FOR EACH STATEMENT EXECUTE FUNCTION screenr_screen_changed();

-- Not interested is exclusive with Want to watch, Recommend, and every
-- progress status. This release removes the row itself in the same
-- transaction. The previous release doesn't know Not interested, so after a
-- rollback, turning one of those on removes the member's row here. A later
-- migration drops these triggers once every retained release includes this
-- one.
CREATE FUNCTION screenr_end_not_interested() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM not_interested WHERE user_id=NEW.owner_id AND title_id=NEW.title_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER feed_item_end_not_interested AFTER INSERT OR UPDATE OF active ON feed_item
FOR EACH ROW WHEN (NEW.item_type IN ('want_to_watch','recommended') AND NEW.active)
EXECUTE FUNCTION screenr_end_not_interested();
CREATE TRIGGER watch_progress_end_not_interested AFTER INSERT OR UPDATE OF active ON watch_progress
FOR EACH ROW WHEN (NEW.active)
EXECUTE FUNCTION screenr_end_not_interested();
