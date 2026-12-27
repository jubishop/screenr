import { db } from "./database-fixture";
import { fromToday } from "./release-titles";
import type { StoredRelease } from "../../src/server/title-release";
import { retryBusyWrites } from "./busy-writes";

const { titleRelease } = retryBusyWrites(
  await import("../../src/server/title-release"),
);

// Stores a title with current details, US release data, TMDB votes, and a US
// content rating, so pages read it without the catalog. A null release
// leaves the status unavailable, no votes leave it without a TMDB user score,
// and no rating leaves it without one. Specs share one database when they
// run in one process, so this replaces any row another spec stored under the
// same ID rather than keeping it.
export async function storeTitle(
  id: string,
  name: string,
  release: StoredRelease | null,
  votes?: { average: number; count: number },
  contentRating?: string,
) {
  const [kind, tmdbId] = id.split(":");
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,overview,release_date,release,vote_average,vote_count,content_rating)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,overview=excluded.overview,
      release_date=excluded.release_date,release=excluded.release,
      vote_average=excluded.vote_average,vote_count=excluded.vote_count,
      content_rating=excluded.content_rating,fetched_at=now(),retry_after=NULL`,
    [
      id,
      kind,
      tmdbId,
      name,
      "A fictional title for release status checks.",
      fromToday(-200),
      release && JSON.stringify(release),
      votes?.average ?? null,
      votes?.count ?? null,
      contentRating ?? null,
    ],
  );
  // The label the server derives today, such as "In theaters · Digital Dec 9".
  const status = titleRelease(kind as "movie" | "tv", release);
  return [
    ...(status.in_theaters ? ["In theaters"] : []),
    ...status.upcoming.map((date) => date.label),
  ].join(" · ");
}

// Gives a stored title a current trailer, or a current lack of one, so its
// page doesn't ask the catalog.
export async function storeTrailer(
  id: string,
  trailer: { key: string; name: string } | null = {
    key: "Abcdef_1234",
    name: "Official trailer",
  },
) {
  await db.query(
    `INSERT INTO title_trailer(title_id,trailer,expires_at)
    VALUES($1,$2,now()+interval '1 day')
    ON CONFLICT(title_id) DO UPDATE SET trailer=excluded.trailer,expires_at=excluded.expires_at`,
    [id, trailer],
  );
}
