-- A title's Wikidata item, such as Q190050, from the external IDs its TMDB
-- details carry, and the Rotten Tomatoes ID that item records, such as
-- m/fight_club or tv/severance
-- (docs/title-catalog.md#rotten-tomatoes-link-implementation). wikidata_id
-- follows the title details cache. A title page looks the Rotten Tomatoes ID
-- up again once rotten_tomatoes_refresh_after passes: NULL until the first
-- lookup, a day after a successful one, and five minutes after a failed one.
-- Titles stored before this migration pick up theirs at their next details
-- refresh. The previous release ignores these columns.
ALTER TABLE title
  ADD COLUMN wikidata_id text,
  ADD COLUMN rotten_tomatoes_id text,
  ADD COLUMN rotten_tomatoes_refresh_after timestamptz;
