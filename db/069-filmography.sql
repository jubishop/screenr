-- What each person's page shows
-- (docs/cast-and-crew.md#person-page-implementation, issue #1083), by TMDB
-- person ID: the JSON the page's screen sends. These titles are not `title`
-- rows, so opening a person stores none of their movies and shows there. It
-- keeps the title details' rules: due a day after fetched_at, or, after a
-- failed refresh, at retry_after. The worker's catalog cleanup deletes a
-- person 30 days after that. The previous release ignores this table.
CREATE TABLE filmography (
  person_id bigint PRIMARY KEY CHECK (person_id > 0),
  filmography jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  retry_after timestamptz
);
