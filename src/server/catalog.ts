import { AppError, db, settleAll } from "./db";
import { logFailureOnce } from "./log";
import { watchSections, type WatchProviders } from "./watch-sources";
import {
  comingNetwork,
  parseRelease,
  releaseCalendar,
  titleRelease,
  type StoredRelease,
} from "./title-release";
import { parseScore, tmdbScore, type StoredScore } from "./title-score";
import { contentRating, parseContentRating } from "./title-content-rating";
import { parseCredits } from "./title-credits";
import {
  parseRottenTomatoesId,
  parseWikidataId,
  rottenTomatoesId,
  rottenTomatoesProperty,
} from "./title-rotten-tomatoes";
import {
  watchCategories,
  type ContentRating,
  type CreditedPerson,
  type Episode,
  type RottenTomatoesId,
  type Season,
  type Title,
  type TitleRelease,
  type TmdbScore,
  type Trailer,
  type WatchAvailability,
} from "../shared";

function isolatedBrowserTest() {
  try {
    const database = new URL(process.env.DATABASE_URL ?? "");
    return (
      process.env.SCREENR_BROWSER_TEST === "1" &&
      /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.BETTER_AUTH_URL ?? "") &&
      ["postgres:", "postgresql:"].includes(database.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(database.hostname) &&
      database.search === "" &&
      /^\/screenr_browser_[a-z0-9_]+_test$/.test(database.pathname) &&
      database.pathname.length <= 64
    );
  } catch {
    return false;
  }
}

function catalogConfig() {
  const base =
    process.env.SCREENR_TEST_TMDB_URL ?? "https://api.themoviedb.org/3";
  if (
    process.env.SCREENR_TEST_TMDB_URL &&
    ((process.env.NODE_ENV === "production" && !isolatedBrowserTest()) ||
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(base))
  ) {
    throw new Error(
      "The catalog test server requires loopback and, in production mode, an isolated browser-test environment.",
    );
  }
  if (!process.env.TMDB_READ_TOKEN && !process.env.SCREENR_TEST_TMDB_URL)
    throw new AppError("The movie catalog is not configured yet.", 503);
  return { base, token: process.env.TMDB_READ_TOKEN ?? "test" };
}
const catalogUnavailable = () =>
  new AppError(
    "The movie catalog is temporarily unavailable. Please try again.",
    502,
  );
// Every failure but a 404 is logged here, once for each member request, so
// callers that recover from it log nothing more. TMDB rejects a revoked,
// expired, or suspended TMDB_READ_TOKEN with 401 or 403, which every lookup
// would meet until the token is replaced; other failures may pass.
async function requestCatalog(path: string, timeout: number) {
  const { base, token } = catalogConfig();
  try {
    const response = await fetch(`${base}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeout),
      cache: "no-store",
    });
    if (response.status === 404) throw new AppError("Title not found.", 404);
    if (!response.ok) {
      logFailureOnce(
        response.status === 401 || response.status === 403
          ? "catalog token rejected"
          : "catalog request failed",
        { status: response.status },
      );
      throw catalogUnavailable();
    }
    return await response.json();
  } catch (error) {
    if (error instanceof AppError) throw error;
    logFailureOnce("catalog request failed", {}, error);
    throw catalogUnavailable();
  }
}
// What each TMDB request looks up, as its failure logs name it.
type CatalogLookup =
  | "details"
  | "search"
  | "seasons"
  | "episodes"
  | "find"
  | "videos"
  | "providers"
  | "person";
// Requests a TMDB path and reads the answer with `parse`, which throws when
// the answer lacks the shape Screenr reads, such as after TMDB renames or
// retypes a field. That failure is logged too, once for each member request,
// naming the lookup and never the answer's values, and reaches the caller
// unchanged.
export async function fetchCatalog<T>(
  lookup: CatalogLookup,
  path: string,
  timeout: number,
  parse: (data: unknown) => T,
) {
  const data = await requestCatalog(path, timeout);
  try {
    return parse(data);
  } catch (error) {
    logFailureOnce("catalog response invalid", { lookup }, error);
    throw error;
  }
}
// Wikidata's REST API, which needs no key. Tests answer from a loopback
// server, as for TMDB. A test catalog's Wikidata items are made up, so a
// test that sets SCREENR_TEST_TMDB_URL never reaches Wikidata.
function wikidataBase() {
  const test = process.env.SCREENR_TEST_WIKIDATA_URL;
  if (test) {
    if (
      (process.env.NODE_ENV === "production" && !isolatedBrowserTest()) ||
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(test)
    )
      throw new Error(
        "The Wikidata test server requires loopback and, in production mode, an isolated browser-test environment.",
      );
    return test;
  }
  if (process.env.SCREENR_TEST_TMDB_URL)
    throw new Error("A test catalog needs SCREENR_TEST_WIKIDATA_URL.");
  return "https://www.wikidata.org/w/rest.php/wikibase/v1";
}
// Wikimedia's User-Agent policy asks for a client name and a way to reach
// its maintainers.
const wikidataAgent = "Screenr (https://github.com/jubishop/screenr)";
class WikidataFailure extends Error {}
// The Rotten Tomatoes ID that a Wikidata item records for a movie or show
// page, or null when it records none or Wikidata has no such item. Wikidata
// redirects a merged item to the one it became, which is followed. Any other
// failure throws, logged once for each member request, as for TMDB:
// `wikidata request failed` with Wikidata's status, or the error of a request
// never answered, and `wikidata response invalid` for an answer without the
// statement list's shape.
async function lookUpRottenTomatoes(
  wikidataId: string,
  kind: "movie" | "tv",
  timeout: number,
): Promise<RottenTomatoesId> {
  let data: unknown;
  try {
    const response = await fetch(
      `${wikidataBase()}/entities/items/${wikidataId}/statements?property=${rottenTomatoesProperty}`,
      {
        headers: { Accept: "application/json", "User-Agent": wikidataAgent },
        signal: AbortSignal.timeout(timeout),
        cache: "no-store",
      },
    );
    if (response.status === 404) return null;
    if (!response.ok) {
      logFailureOnce("wikidata request failed", { status: response.status });
      throw new WikidataFailure();
    }
    data = await response.json();
  } catch (error) {
    if (!(error instanceof WikidataFailure))
      logFailureOnce("wikidata request failed", {}, error);
    throw error;
  }
  try {
    return parseRottenTomatoesId(data, kind);
  } catch (error) {
    logFailureOnce("wikidata response invalid", {}, error);
    throw error;
  }
}
// Whether a title that cache rows reference was stored. A failure to store
// it fails the request that asked for the title, which reports it.
const stored = (titleStored: Promise<unknown>) =>
  titleStored.then(
    () => true,
    () => false,
  );
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
// Details for a requested title must carry its TMDB ID, so a mismatched
// response is never stored or served under either ID.
export function parseTitle(
  raw: unknown,
  kind: "movie" | "tv",
  requestedId?: number,
): Title {
  const name = isRecord(raw) && (kind === "movie" ? raw.title : raw.name);
  if (
    !isRecord(raw) ||
    !Number.isSafeInteger(raw.id) ||
    Number(raw.id) <= 0 ||
    (requestedId !== undefined && raw.id !== requestedId) ||
    typeof name !== "string" ||
    !name
  )
    throw new AppError("The catalog returned an invalid title.", 502);
  return {
    id: `${kind}:${raw.id}`,
    kind,
    name,
    overview: typeof raw.overview === "string" ? raw.overview : "",
    poster_path:
      typeof raw.poster_path === "string" &&
      /^\/[a-zA-Z0-9._-]+$/.test(raw.poster_path)
        ? raw.poster_path
        : null,
    release_date:
      typeof (kind === "movie" ? raw.release_date : raw.first_air_date) ===
      "string"
        ? String(kind === "movie" ? raw.release_date : raw.first_air_date)
        : "",
  };
}
// Search results, with the votes for each result's TMDB user score.
export async function searchTitles(
  query: string,
): Promise<(Title & StoredScore)[]> {
  if (query.trim().length < 2) return [];
  if (query.length > 120) throw new AppError("Use a shorter search.");
  const path = `/search/multi?query=${encodeURIComponent(query)}&include_adult=false`;
  return fetchCatalog("search", path, 8000, (data) => {
    if (!isRecord(data) || !Array.isArray(data.results))
      throw new AppError("The catalog returned invalid search results.", 502);
    return data.results
      .filter(
        (r): r is Record<string, unknown> =>
          isRecord(r) && (r.media_type === "movie" || r.media_type === "tv"),
      )
      .map((r) => ({
        ...parseTitle(r, r.media_type as "movie" | "tv"),
        ...parseScore(r),
      }));
  });
}
// Every Title field, in order. Queries that return titles select these, and
// the type checker flags a field added to Title but missing here.
const titleFields = Object.keys({
  id: true,
  kind: true,
  name: true,
  overview: true,
  poster_path: true,
  release_date: true,
} satisfies Record<keyof Title, true>);
// The Title columns of `table`, as a select list.
export const titleColumns = (table: string) =>
  titleFields.map((field) => `${table}.${field}`).join(",");
// The Title columns of `table`, as jsonb_build_object arguments.
export const titleObject = (table: string) =>
  titleFields.map((field) => `'${field}',${table}.${field}`).join(",");
// A stored title. Its Wikidata item and Rotten Tomatoes ID are for the title
// page, which looks the ID up again when `rotten_tomatoes_due`. So are its
// credits, which title lists leave unread, and which are null until details
// bring them.
type TitleRow = Title &
  StoredScore & {
    release: StoredRelease | null;
    content_rating: ContentRating;
    wikidata_id: string | null;
    rotten_tomatoes_id: RottenTomatoesId;
    rotten_tomatoes_due: boolean;
    credits?: CreditedPerson[] | null;
  };
const rottenTomatoesColumns =
  "wikidata_id,rotten_tomatoes_id,rotten_tomatoes_refresh_after<=now() IS NOT FALSE AS rotten_tomatoes_due";
const storedTitleColumns = `${titleColumns("title")},release,vote_average,vote_count,content_rating,${rottenTomatoesColumns}`;
// Whether a row's details are less than a day old, or wait out a failed
// refresh.
export const currentDetails =
  "(fetched_at>now()-interval '1 day' OR retry_after>now()) IS TRUE AS current";
function presentTitle({
  release,
  vote_average,
  vote_count,
  content_rating,
  wikidata_id: _wikidata,
  rotten_tomatoes_id: _rottenTomatoes,
  rotten_tomatoes_due: _due,
  credits: _credits,
  ...title
}: TitleRow & { current?: boolean }) {
  delete title.current;
  return {
    title: title as Title,
    release: titleRelease(title.kind, release),
    tmdb_score: tmdbScore({ vote_average, vote_count }),
    content_rating: contentRating(title.kind, content_rating),
  };
}

// How long a title's or person's details may take: two seconds to refresh
// stored ones, and eight for one never stored.
export const detailsTimeout = (stored: unknown) => (stored ? 2000 : 8000);

// Fetches a title's details, with a movie's release dates or a show's content
// ratings, its external IDs, its credits, and its videos in the same request,
// and stores them with the votes for its TMDB user score, its US content
// rating, its Wikidata item, the people in its cast and crew row, and its
// trailer. When TMDB fails, times out, returns invalid details, or no longer
// has the title, the stored row is served and the refresh waits five minutes;
// only a title that was never stored throws. Details without usable release
// dates are stored, votes included, but count as a failed refresh: the last
// release data and rating stay and the refresh waits five minutes. A show's
// missing or malformed content ratings keep its last rating, missing or
// malformed external IDs its last Wikidata item, missing or malformed credits,
// a show's creators included, its last people, and missing or malformed videos
// its last trailer, and fail nothing else. Each is logged as an invalid
// answer, naming the part but none of its values. A new Wikidata item makes
// the title page look its Rotten Tomatoes ID up again, and none clears the ID.
async function refreshTitle(id: string, stored?: TitleRow): Promise<TitleRow> {
  const [kind, tmdbId] = id.split(":") as ["movie" | "tv", string];
  let title: Title;
  let release: StoredRelease | null;
  let score: StoredScore;
  let rating: ContentRating | undefined;
  let wikidata: string | null | undefined;
  let credits: CreditedPerson[] | undefined;
  let trailer: Trailer | null | undefined;
  try {
    ({ title, release, score, rating, wikidata, credits, trailer } =
      await fetchCatalog(
        "details",
        `/${kind}/${tmdbId}?append_to_response=${kind === "movie" ? "release_dates" : "content_ratings"},external_ids,credits,videos`,
        detailsTimeout(stored),
        (raw) => ({
          title: parseTitle(raw, kind, Number(tmdbId)),
          release: parseRelease(raw as Record<string, unknown>, kind),
          score: parseScore(raw as Record<string, unknown>),
          rating: parseContentRating(raw as Record<string, unknown>, kind),
          wikidata: parseWikidataId(raw as Record<string, unknown>),
          credits: parseCredits(raw as Record<string, unknown>, kind),
          trailer: selectTrailer((raw as Record<string, unknown>).videos),
        }),
      ));
  } catch (error) {
    if (!stored) throw error;
    await db.query(
      "UPDATE title SET retry_after=now()+interval '5 minutes' WHERE id=$1",
      [id],
    );
    return stored;
  }
  // A movie's rating is unusable only when its release dates are, which
  // this logs.
  if (!release)
    logFailureOnce("catalog response invalid", {
      lookup: "details",
      part: "release_dates",
    });
  else if (rating === undefined)
    logFailureOnce("catalog response invalid", {
      lookup: "details",
      part: "content_ratings",
    });
  if (wikidata === undefined)
    logFailureOnce("catalog response invalid", {
      lookup: "details",
      part: "external_ids",
    });
  if (!credits)
    logFailureOnce("catalog response invalid", {
      lookup: "details",
      part: "credits",
    });
  if (trailer === undefined)
    logFailureOnce("catalog response invalid", {
      lookup: "details",
      part: "videos",
    });
  const save = () =>
    db.query<
      Pick<
        TitleRow,
        | "release"
        | "content_rating"
        | "wikidata_id"
        | "rotten_tomatoes_id"
        | "rotten_tomatoes_due"
        | "credits"
      >
    >(
      `INSERT INTO title(id,kind,tmdb_id,name,overview,poster_path,release_date,release,vote_average,vote_count,content_rating,wikidata_id,credits,fetched_at,retry_after)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$13,$15::jsonb,
      CASE WHEN $8::jsonb IS NULL THEN 'epoch'::timestamptz ELSE now() END,
      CASE WHEN $8::jsonb IS NULL THEN now()+interval '5 minutes' END)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,overview=excluded.overview,poster_path=excluded.poster_path,
    release_date=excluded.release_date,release=coalesce(excluded.release,title.release),
    vote_average=excluded.vote_average,vote_count=excluded.vote_count,
    content_rating=CASE WHEN $12::boolean THEN excluded.content_rating ELSE title.content_rating END,
    wikidata_id=CASE WHEN $14::boolean THEN excluded.wikidata_id ELSE title.wikidata_id END,
    rotten_tomatoes_id=CASE WHEN $14::boolean AND excluded.wikidata_id IS NULL THEN NULL ELSE title.rotten_tomatoes_id END,
    rotten_tomatoes_refresh_after=CASE WHEN $14::boolean AND excluded.wikidata_id IS DISTINCT FROM title.wikidata_id THEN NULL ELSE title.rotten_tomatoes_refresh_after END,
    credits=coalesce(excluded.credits,title.credits),
    fetched_at=CASE WHEN excluded.release IS NULL THEN title.fetched_at ELSE now() END,
    retry_after=excluded.retry_after
    RETURNING release,content_rating,credits,${rottenTomatoesColumns}`,
      [
        title.id,
        title.kind,
        Number(tmdbId),
        title.name,
        title.overview,
        title.poster_path,
        title.release_date,
        release && JSON.stringify(release),
        score.vote_average,
        score.vote_count,
        rating ?? null,
        rating !== undefined,
        wikidata ?? null,
        wikidata !== undefined,
        credits && JSON.stringify(credits),
      ],
    );
  let saved;
  try {
    saved = await save();
  } catch (error) {
    // A concurrent first fetch of the same title can win its (kind, tmdb_id)
    // index before the ID conflict is seen. The title is then stored, so the
    // retry updates it.
    if ((error as { code?: string }).code !== "23505") throw error;
    saved = await save();
  }
  if (trailer !== undefined)
    try {
      await storeTrailer(id, trailer);
    } catch (error) {
      logFailureOnce("catalog cache failed", { cache: "trailer" }, error);
    }
  return { ...title, ...score, ...saved.rows[0] };
}

// What a title page and each listed title carry beside the title's details:
// its US release status and its TMDB user score, a whole percentage or null.
export type TitleStatus = { release: TitleRelease; tmdb_score: TmdbScore };

// A title's stored row, refreshed when its details are a day old, and when
// its details could have taken until (detailsTimeout), from the read's start.
// Only a title that was never stored depends on the catalog response.
export async function loadTitle(id: string) {
  const started = Date.now();
  if (!/^(movie|tv):[1-9][0-9]*$/.test(id))
    throw new AppError("Title not found.", 404);
  const stored = (
    await db.query<TitleRow & { current: boolean }>(
      `SELECT ${storedTitleColumns},credits,${currentDetails} FROM title WHERE id=$1`,
      [id],
    )
  ).rows[0];
  return {
    row: stored?.current ? stored : await refreshTitle(id, stored),
    deadline: started + detailsTimeout(stored),
  };
}

// What a title page shows of the title that loadTitle read. Only a page shows
// its US content rating, its Rotten Tomatoes ID, and its cast and crew, who are
// none until its details have brought them. The Rotten Tomatoes ID and the
// trailer may each need a request once the details are read. Each gets two
// seconds, cut short so it ends when the details could have, so neither holds
// a page longer than they could. With less than a second left, it waits for
// the next read.
export async function getTitlePage({
  row,
  deadline,
}: Awaited<ReturnType<typeof loadTitle>>): Promise<
  {
    title: Title;
    content_rating: ContentRating;
    rotten_tomatoes_id: RottenTomatoesId;
    credits: CreditedPerson[];
    trailer: Trailer | null;
  } & TitleStatus
> {
  const timeout = Math.min(2000, deadline - Date.now());
  const [rottenTomatoes, trailer] = await settleAll([
    currentRottenTomatoes(row, timeout),
    getTitleTrailer(row.id, timeout),
  ]);
  return {
    ...presentTitle(row),
    rotten_tomatoes_id: rottenTomatoesId(row.kind, rottenTomatoes),
    credits: row.credits ?? [],
    trailer,
  };
}

// The Rotten Tomatoes ID a title page shows. A title with a Wikidata item
// looks the ID up before its first lookup and a day after its last, within
// `timeout`, as getTitlePage says. A failed lookup keeps the stored ID and
// waits five minutes.
async function currentRottenTomatoes(
  row: TitleRow,
  timeout: number,
): Promise<RottenTomatoesId> {
  if (!row.wikidata_id || !row.rotten_tomatoes_due || timeout < 1000)
    return row.rotten_tomatoes_id;
  let found: RottenTomatoesId | undefined;
  try {
    found = await lookUpRottenTomatoes(row.wikidata_id, row.kind, timeout);
  } catch {
    // Logged by the lookup.
  }
  try {
    // A refresh that replaced the item meanwhile leaves the new one due.
    await db.query(
      found === undefined
        ? `UPDATE title SET rotten_tomatoes_refresh_after=now()+interval '5 minutes'
          WHERE id=$1 AND wikidata_id=$2`
        : `UPDATE title SET rotten_tomatoes_id=$3,rotten_tomatoes_refresh_after=now()+interval '1 day'
          WHERE id=$1 AND wikidata_id=$2`,
      found === undefined
        ? [row.id, row.wikidata_id]
        : [row.id, row.wikidata_id, found],
    );
  } catch (error) {
    logFailureOnce("catalog cache failed", { cache: "title" }, error);
  }
  return found === undefined ? row.rotten_tomatoes_id : found;
}

export async function getTitle(id: string): Promise<Title> {
  return presentTitle((await loadTitle(id)).row).title;
}

// Whether a page of `id` fetches the title from TMDB: a valid ID never
// stored, whose details and availability every read requests until one stores
// it. A stored title's page refreshes each at most daily, or every five
// minutes while TMDB fails.
export async function newTitle(id: string) {
  return (
    /^(movie|tv):[1-9][0-9]*$/.test(id) &&
    !(await db.query("SELECT 1 FROM title WHERE id=$1", [id])).rowCount
  );
}

// A listed title's status, with the TMDB network whose service a show counts
// on as coming (title-release.ts), or null.
export type ListedTitleStatus = TitleStatus & { comingNetwork: number | null };

// Release status, TMDB user score, and coming network for a title list, in
// the order of `ids`. Reads every stored title in one query, then refreshes
// only missing or expired details, at most four at a time, as for
// availability. No request starts at or after `refreshBefore`; those titles
// keep their stored dates and score, or an unavailable status when they have
// no dates. A title that is not stored is unavailable and has no score.
export async function getTitleReleases(
  ids: string[],
  refreshBefore = Infinity,
): Promise<ListedTitleStatus[]> {
  const results = new Map<string, ListedTitleStatus>();
  const valid = [...new Set(ids)].filter((id) =>
    /^(movie|tv):[1-9][0-9]*$/.test(id),
  );
  // One date for the whole list, even across midnight.
  const today = releaseCalendar.today();
  const status = (row: TitleRow): ListedTitleStatus => ({
    release: titleRelease(row.kind, row.release, today),
    tmdb_score: tmdbScore(row),
    comingNetwork: comingNetwork(row.kind, row.release, today),
  });
  try {
    const { rows } = valid.length
      ? await db.query<TitleRow & { current: boolean }>(
          `SELECT ${storedTitleColumns},${currentDetails} FROM title WHERE id=ANY($1::text[])`,
          [valid],
        )
      : { rows: [] };
    const due: TitleRow[] = [];
    for (const row of rows) {
      results.set(row.id, status(row));
      if (!row.current) due.push(row);
    }
    let next = 0;
    await settleAll(
      Array.from({ length: Math.min(4, due.length) }, async () => {
        while (next < due.length && Date.now() < refreshBefore) {
          const row = due[next++];
          try {
            results.set(row.id, status(await refreshTitle(row.id, row)));
          } catch (error) {
            // A failed write keeps the stored status already in `results`.
            logFailureOnce("catalog cache failed", { cache: "title" }, error);
          }
        }
      }),
    );
  } catch (error) {
    // An unreadable title table leaves every release unavailable.
    logFailureOnce("catalog cache failed", { cache: "title" }, error);
  }
  return ids.map(
    (id) =>
      results.get(id) ?? {
        release: titleRelease("movie", null),
        tmdb_score: null,
        comingNetwork: null,
      },
  );
}

// The movie or show TMDB lists under an IMDb ID, such as `tt0111161`, as a
// title ID. An episode's or season's ID names its show. Null when TMDB has
// none.
export async function findImdbTitle(imdbId: string): Promise<string | null> {
  if (!/^tt\d{7,9}$/.test(imdbId)) return null;
  try {
    return await fetchCatalog(
      "find",
      `/find/${imdbId}?external_source=imdb_id`,
      5000,
      foundTitle,
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return null;
    throw error;
  }
}
function foundTitle(data: unknown) {
  if (!isRecord(data))
    throw new AppError("The catalog returned an invalid title.", 502);
  const first = (key: string, field = "id") => {
    const list = data[key];
    const value =
      Array.isArray(list) && isRecord(list[0]) ? list[0][field] : undefined;
    return Number.isSafeInteger(value) && Number(value) > 0
      ? Number(value)
      : null;
  };
  const movie = first("movie_results");
  if (movie) return `movie:${movie}`;
  const show =
    first("tv_results") ??
    first("tv_episode_results", "show_id") ??
    first("tv_season_results", "show_id");
  return show ? `tv:${show}` : null;
}

// Actions and comments need only a stored title, even with stale details.
// Returns the stored ID, fetching the title only if it was never stored.
export async function ensureTitle(id: string): Promise<string> {
  if ((await db.query("SELECT 1 FROM title WHERE id=$1", [id])).rowCount)
    return id;
  return (await getTitle(id)).id;
}

// The TV discussion composer's Season and Episode pickers read TMDB's lists
// when a member opens it. Specials (season 0) have no "Season N" label, so
// they are left out. A failed request leaves the post without a label.
function showPath(id: string) {
  if (!/^(movie|tv):[1-9][0-9]*$/.test(id))
    throw new AppError("Title not found.", 404);
  if (!id.startsWith("tv:"))
    throw new AppError("Seasons are only for TV shows.", 404);
  return `/tv/${id.slice(3)}`;
}
const positive = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;
function invalidCatalog(): never {
  throw new AppError("The catalog returned an invalid season list.", 502);
}

export async function titleSeasons(id: string): Promise<Season[]> {
  return fetchCatalog("seasons", showPath(id), 5000, (data) => {
    if (!isRecord(data) || !Array.isArray(data.seasons)) invalidCatalog();
    return data.seasons
      .filter((season) => isRecord(season) && positive(season.season_number))
      .map((season) => ({
        number: Number(season.season_number),
        name:
          typeof season.name === "string" && season.name.trim()
            ? season.name.trim()
            : `Season ${season.season_number}`,
      }));
  });
}

export async function seasonEpisodes(
  id: string,
  season: number,
): Promise<Episode[]> {
  const path = showPath(id);
  if (!positive(season)) throw new AppError("Invalid season.");
  return fetchCatalog("episodes", `${path}/season/${season}`, 5000, (data) => {
    if (!isRecord(data) || !Array.isArray(data.episodes)) invalidCatalog();
    return data.episodes
      .filter(
        (episode) => isRecord(episode) && positive(episode.episode_number),
      )
      .map((episode) => ({
        number: Number(episode.episode_number),
        name: typeof episode.name === "string" ? episode.name.trim() : "",
      }));
  });
}

// The trailer to play from a TMDB video list, or null when none is supported.
// Undefined when the list is missing or malformed.
function selectTrailer(data: unknown): Trailer | null | undefined {
  if (!isRecord(data) || !Array.isArray(data.results)) return undefined;
  const trailers = data.results.filter(
    (video) =>
      video &&
      video.site === "YouTube" &&
      video.type === "Trailer" &&
      typeof video.key === "string" &&
      /^[a-zA-Z0-9_-]{11}$/.test(video.key) &&
      typeof video.name === "string" &&
      video.name.trim(),
  );
  const selected =
    trailers.find((video) => video.official === true) ?? trailers[0];
  return selected ? { key: selected.key, name: selected.name.trim() } : null;
}

// Keeps a stored title's trailer, or its lack of one, for a day.
const storeTrailer = (id: string, trailer: Trailer | null) =>
  db.query(
    `INSERT INTO title_trailer(title_id,trailer,expires_at)
    VALUES($1,$2,now()+interval '1 day')
    ON CONFLICT(title_id) DO UPDATE SET trailer=excluded.trailer,expires_at=excluded.expires_at`,
    [id, trailer],
  );

// A stored title's trailer, for its page. The title's details bring it, so
// this requests it, within `timeout`, only when they left no current one, as
// for a title stored without its videos. A failed request must neither break
// the page, erase the last trailer, which For you shows too, nor repeat on
// every three-second poll, so it waits five minutes.
export async function getTitleTrailer(
  id: string,
  timeout = 2000,
): Promise<Trailer | null> {
  type Row = { trailer: Trailer | null };
  try {
    const cached = (
      await db.query<Row & { current: boolean }>(
        "SELECT trailer,expires_at>now() AS current FROM title_trailer WHERE title_id=$1",
        [id],
      )
    ).rows[0];
    if (cached?.current || timeout < 1000) return cached?.trailer ?? null;
    let trailer: Trailer | null;
    try {
      trailer = await fetchCatalog(
        "videos",
        `/${id.replace(":", "/")}/videos`,
        timeout,
        (data) => {
          const selected = selectTrailer(data);
          if (selected === undefined)
            throw new Error("Invalid trailer metadata");
          return selected;
        },
      );
    } catch {
      const { rows } = await db.query<Row>(
        `INSERT INTO title_trailer(title_id,expires_at)
        VALUES($1,now()+interval '5 minutes')
        ON CONFLICT(title_id) DO UPDATE
        SET expires_at=greatest(title_trailer.expires_at,excluded.expires_at)
        RETURNING trailer`,
        [id],
      );
      return rows[0].trailer;
    }
    await storeTrailer(id, trailer);
    return trailer;
  } catch (error) {
    logFailureOnce("catalog cache failed", { cache: "trailer" }, error);
    return null;
  }
}

// What the availability cache keeps for a title: TMDB's watch page and its
// raw provider lists, from which each result derives its sections.
type AvailabilityData = { link: string | null; providers: WatchProviders };
type CachedAvailability = {
  availability: AvailabilityData | null;
  fetched_at: Date | null;
  refresh_after: Date;
};

function parseAvailability(data: unknown, id: string): AvailabilityData {
  const [kind, tmdbId] = id.split(":");
  if (!isRecord(data) || data.id !== Number(tmdbId) || !isRecord(data.results))
    throw new Error("Invalid watch-provider response");
  const us = data.results.US;
  const result: AvailabilityData = { link: null, providers: {} };
  if (us === undefined) return result;
  if (!isRecord(us)) throw new Error("Invalid US watch providers");
  if (us.link !== undefined) {
    if (typeof us.link !== "string") throw new Error("Invalid watch link");
    const link = new URL(us.link);
    if (
      link.origin !== "https://www.themoviedb.org" ||
      link.username ||
      link.password ||
      !new RegExp(`^/${kind}/${tmdbId}(?:-[^/]+)?/watch$`).test(link.pathname)
    )
      throw new Error("Invalid watch link");
    result.link = link.href;
  }
  for (const category of watchCategories) {
    const items = us[category];
    if (items === undefined) continue;
    if (!Array.isArray(items)) throw new Error("Invalid viewing category");
    const providers = items.map((item: unknown) => {
      if (
        !isRecord(item) ||
        !Number.isSafeInteger(item.provider_id) ||
        Number(item.provider_id) <= 0 ||
        typeof item.provider_name !== "string" ||
        !item.provider_name.trim()
      )
        throw new Error("Invalid watch provider");
      return {
        provider_id: Number(item.provider_id),
        provider_name: item.provider_name.trim(),
        logo_path:
          typeof item.logo_path === "string" &&
          /^\/[a-zA-Z0-9._-]+$/.test(item.logo_path)
            ? item.logo_path
            : null,
      };
    });
    if (providers.length) result.providers[category] = providers;
  }
  return result;
}

// A title list's viewing options: a title screen's, and whether TMDB lists
// any US offer for the title, rentals and purchases included, which At home
// reads (title-viewing.ts atHome). Clients never get `offered`.
export type ListedAvailability = WatchAvailability & { offered: boolean };

function availabilityResult(cached?: CachedAvailability): ListedAvailability {
  return {
    offered: Object.values(cached?.availability?.providers ?? {}).some(
      (providers) => providers?.length,
    ),
    status: !cached?.fetched_at
      ? "unavailable"
      : Date.now() - cached.fetched_at.getTime() < 86_400_000
        ? "ok"
        : "stale",
    checked_at: cached?.fetched_at?.toISOString() ?? null,
    link: cached?.availability?.link ?? null,
    sections: watchSections(cached?.availability?.providers ?? {}),
  };
}

async function readCachedAvailability(ids: string[]) {
  const { rows } = await db.query<CachedAvailability & { title_id: string }>(
    "SELECT title_id,availability,fetched_at,refresh_after FROM title_availability WHERE title_id=ANY($1::text[]) AND country='US'",
    [ids],
  );
  return new Map(rows.map(({ title_id, ...cached }) => [title_id, cached]));
}

// Fetch only optional public metadata here. A failed refresh must neither
// erase the last success nor be retried on every title-screen poll. The cache
// references the stored title, so a request made alongside the title's first
// fetch waits for `titleStored` before writing.
async function refreshAvailability(
  id: string,
  cached: CachedAvailability | undefined,
  titleStored: Promise<unknown>,
): Promise<ListedAvailability> {
  try {
    let availability: AvailabilityData;
    try {
      availability = await fetchCatalog(
        "providers",
        `/${id.replace(":", "/")}/watch/providers`,
        2000,
        (data) => parseAvailability(data, id),
      );
    } catch {
      if (!(await stored(titleStored))) return availabilityResult(cached);
      const failed = (
        await db.query<CachedAvailability>(
          `INSERT INTO title_availability(title_id,country,refresh_after)
         VALUES($1,'US',now()+interval '5 minutes')
         ON CONFLICT(title_id,country) DO UPDATE
         SET refresh_after=greatest(title_availability.refresh_after,excluded.refresh_after)
         RETURNING availability,fetched_at,refresh_after`,
          [id],
        )
      ).rows[0];
      return availabilityResult(failed);
    }
    if (!(await stored(titleStored))) return availabilityResult(cached);
    const saved = (
      await db.query<CachedAvailability>(
        `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
       VALUES($1,'US',$2,now(),now()+interval '1 day')
       ON CONFLICT(title_id,country) DO UPDATE SET availability=excluded.availability,
       fetched_at=excluded.fetched_at,refresh_after=excluded.refresh_after
       RETURNING availability,fetched_at,refresh_after`,
        [id, availability],
      )
    ).rows[0];
    return availabilityResult(saved);
  } catch (error) {
    logFailureOnce("catalog cache failed", { cache: "availability" }, error);
    return availabilityResult(cached);
  }
}

// Read every cached entry in one query, then call the provider only for
// missing or expired entries, at most four at a time. No request starts at or
// after `refreshBefore`; those titles keep their cached or unknown state.
// Results follow the order of `ids`.
export async function getTitleAvailabilities(
  ids: string[],
  refreshBefore = Infinity,
  titleStored: Promise<unknown> = Promise.resolve(),
): Promise<ListedAvailability[]> {
  const results = new Map<string, ListedAvailability>();
  const valid = [...new Set(ids)].filter((id) =>
    /^(movie|tv):[1-9][0-9]*$/.test(id),
  );
  let cached = new Map<string, CachedAvailability>();
  try {
    if (valid.length) cached = await readCachedAvailability(valid);
    const due: string[] = [];
    for (const id of valid) {
      const entry = cached.get(id);
      results.set(id, availabilityResult(entry));
      if (!entry || entry.refresh_after.getTime() <= Date.now()) due.push(id);
    }
    let next = 0;
    await settleAll(
      Array.from({ length: Math.min(4, due.length) }, async () => {
        while (next < due.length && Date.now() < refreshBefore) {
          const id = due[next++];
          results.set(
            id,
            await refreshAvailability(id, cached.get(id), titleStored),
          );
        }
      }),
    );
  } catch (error) {
    // An unreadable cache leaves every title unknown without provider calls.
    logFailureOnce("catalog cache failed", { cache: "availability" }, error);
  }
  return ids.map((id) => results.get(id) ?? availabilityResult());
}

export async function getTitleAvailability(
  id: string,
  refreshBefore = Infinity,
  titleStored: Promise<unknown> = Promise.resolve(),
): Promise<WatchAvailability> {
  const [{ offered: _offered, ...availability }] = await getTitleAvailabilities(
    [id],
    refreshBefore,
    titleStored,
  );
  return availability;
}
