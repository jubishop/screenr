-- Migration 054 added this trigger so the release before it, which withdrew a
-- progress entry without erasing its last-finished date and saved a date
-- whatever the entry's state, kept no date on a withdrawn entry. Every
-- retained release erases the date itself when it withdraws an entry and
-- saves one only on a current entry, so drop the trigger and its function
-- (#790). Databases without them are unchanged; watch_progress_screen_change
-- stays.
DROP TRIGGER IF EXISTS watch_progress_erase_finished_date ON watch_progress;
DROP FUNCTION IF EXISTS screenr_erase_finished_date();
