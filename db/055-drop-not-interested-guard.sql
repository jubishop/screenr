-- Migration 047 added these triggers so the release before it, which didn't
-- know Not interested, couldn't turn on Want to watch, Recommend, or a
-- progress status beside a stored Not interested row. Every retained release
-- deletes the row itself in the same transaction, so drop the triggers and
-- their function (#761). Databases without them are unchanged; the
-- not_interested_screen_change trigger stays.
DROP TRIGGER IF EXISTS feed_item_end_not_interested ON feed_item;
DROP TRIGGER IF EXISTS watch_progress_end_not_interested ON watch_progress;
DROP FUNCTION IF EXISTS screenr_end_not_interested();
