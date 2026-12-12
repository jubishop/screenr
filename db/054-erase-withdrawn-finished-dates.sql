-- A last-finished date exists only alongside a progress status
-- (docs/title-feed.md#watch-progress-entries, issue #789). Withdrawing a
-- progress entry, as Clear status, Want to watch, and Not interested do,
-- erases its date.
--
-- This release erases the date itself when it withdraws an entry, and saves
-- a date only on a current one. The previous release withdraws an entry
-- without erasing its date and saves a date whatever the entry's state, so
-- after a rollback this erases or drops a date on a withdrawn entry. A later
-- migration drops this trigger once every retained release includes this
-- one.
CREATE FUNCTION screenr_erase_finished_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.finished_on := NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER watch_progress_erase_finished_date BEFORE INSERT OR UPDATE ON watch_progress
FOR EACH ROW WHEN (NOT NEW.active AND NEW.finished_on IS NOT NULL)
EXECUTE FUNCTION screenr_erase_finished_date();

-- Erase the dates that withdrawn entries kept. The previous release serves
-- while this runs, so the trigger comes first: creating it holds off that
-- release's writes to the table until this transaction commits, and they
-- then pass through it, so none can withdraw an entry between this erase
-- and the trigger and keep its date.
UPDATE watch_progress SET finished_on=NULL WHERE NOT active AND finished_on IS NOT NULL;
