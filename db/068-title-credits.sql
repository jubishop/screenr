-- The people in a title page's cast and crew row, stored with the title
-- details they arrive with (docs/cast-and-crew.md#cast-and-crew-row-implementation):
-- a JSON array, in the row's order, of each one's TMDB person ID, name, role,
-- and photo path. NULL means no details have brought them. Titles stored
-- before this migration pick up theirs at their next details refresh. The
-- previous release ignores this column.
ALTER TABLE title ADD COLUMN credits jsonb;
