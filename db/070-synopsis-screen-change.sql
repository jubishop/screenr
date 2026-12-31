-- Each feed entry sends its title's synopsis, so a refresh that changes one
-- advances the screen change mark too (db/040-screen-changes.sql).
DROP TRIGGER title_screen_change ON title;
CREATE TRIGGER title_screen_change AFTER UPDATE ON title FOR EACH ROW
WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.kind IS DISTINCT FROM NEW.kind
  OR OLD.overview IS DISTINCT FROM NEW.overview
  OR OLD.poster_path IS DISTINCT FROM NEW.poster_path
  OR OLD.release_date IS DISTINCT FROM NEW.release_date)
EXECUTE FUNCTION screenr_screen_changed();
