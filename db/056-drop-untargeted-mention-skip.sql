-- Migration 053 added this trigger so the release before it, which didn't
-- know title mentions, could store an item's mentions again on account
-- erasure without a title's row failing mention_target. Every retained
-- release knows title rows and never stores a row without a target, so drop
-- the trigger and its function (#780); mention_target refuses such a row.
-- Databases without them are unchanged; mention_screen_change and the
-- *_clear_mentions triggers stay.
DROP TRIGGER IF EXISTS mention_skip_untargeted ON mention;
DROP FUNCTION IF EXISTS screenr_skip_untargeted_mention();
