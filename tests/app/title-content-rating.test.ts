import { test, beforeEach, after, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  useDatabase,
  db,
  person,
  friend,
  captureFailures,
  databaseTime,
  failureEvents,
} from "./social-fixture";
import { failureRecord } from "../../scripts/failure-lines";
import { catalogClock } from "./catalog-clock";
const { loadScreen } = await import("../../src/server/screens");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const { findTitles } = await import("../../src/server/title-viewing");
const { updateTitleActivity } = await import("../../src/server/title-actions");
const { releaseCalendar } = await import("../../src/server/title-release");

// A title's US content rating (docs/title-catalog.md#content-rating-implementation):
// a movie's certification from its US release dates and a show's US content
// rating, both from the details each title page already requests. The date
// is fixed so release data, which the same details carry, never depends on
// when the suite runs.
mock.method(releaseCalendar, "today", () => "2026-12-10");

// A US release of a movie: its TMDB type and certification.
type Certified = [type: number, certification: unknown];
function movie(
  id: number,
  us: Certified[] | null,
  elsewhere: Record<string, Certified[]> = {},
) {
  const country = (iso_3166_1: string, releases: Certified[]) => ({
    iso_3166_1,
    release_dates: releases.map(([type, certification]) => ({
      certification,
      descriptors: [],
      iso_639_1: "",
      note: "",
      release_date: "2024-01-01T00:00:00.000Z",
      type,
    })),
  });
  return {
    id,
    title: `Movie ${id}`,
    overview: "A fictional movie.",
    release_date: "2024-01-01",
    release_dates: {
      results: [
        ...Object.entries(elsewhere).map(([iso, releases]) =>
          country(iso, releases),
        ),
        ...(us ? [country("US", us)] : []),
      ],
    },
    external_ids: { wikidata_id: null },
    credits: { cast: [], crew: [] },
    videos: { results: [] },
  };
}
function show(id: number, ratings: Record<string, unknown>) {
  return {
    id,
    name: `Show ${id}`,
    overview: "A fictional show.",
    first_air_date: "2023-01-01",
    networks: [],
    seasons: [],
    content_ratings: {
      results: Object.entries(ratings).map(([iso_3166_1, rating]) => ({
        descriptors: [],
        iso_3166_1,
        rating,
      })),
    },
    external_ids: { wikidata_id: null },
    created_by: [],
    credits: { cast: [], crew: [] },
    videos: { results: [] },
  };
}

// The fake catalog answers details from `catalog`, by path, and search from
// `results`. A missing entry answers 404; `failing` fails every details
// request but not search. Every title is offered to rent, so At home lists
// the movies in theaters too (docs/want-to-watch.md#movies-only-in-theaters).
const rental = {
  provider_id: 2,
  provider_name: "Apple TV Store",
  logo_path: null,
};
let catalog: Record<string, unknown>;
let results: unknown[];
let failing: boolean;
let detailRequests: string[];
const server = createServer((request, response) => {
  const url = new URL(request.url!, "http://catalog");
  response.setHeader("Content-Type", "application/json");
  if (url.pathname.startsWith("/search/")) {
    response.end(JSON.stringify({ results }));
    return;
  }
  if (url.pathname.endsWith("/watch/providers")) {
    response.end(
      JSON.stringify({
        id: Number(url.pathname.split("/")[2]),
        results: { US: { rent: [rental] } },
      }),
    );
    return;
  }
  if (url.pathname.endsWith("/videos")) {
    response.end(JSON.stringify({ results: [] }));
    return;
  }
  detailRequests.push(request.url!);
  const body = catalog[url.pathname];
  if (failing || !body) response.writeHead(failing ? 503 : 404).end("{}");
  else response.end(JSON.stringify(body));
});
useDatabase({
  setUp: async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    process.env.SCREENR_TEST_TMDB_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.TMDB_READ_TOKEN = "rating-test-token";
  },
});
// Each test runs the catalog's deadlines on a clock that only it moves, so
// load that holds the title read or a fake reply never cuts off the work it
// checks (#820).
let viewer: string;
beforeEach(async (t) => {
  catalog = {};
  results = [];
  failing = false;
  detailRequests = [];
  viewer = await person("viewer");
  catalogClock(t as TestContext);
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// Each page is a visit of its own, never part of a burst of titles never
// stored (docs/data-and-access.md#request-limits).
async function titlePage(id: string) {
  refillRequestLimits();
  const screen = await loadScreen(viewer, `/titles/${id.replace(":", "/")}`);
  if (screen.kind !== "title") throw new Error("Expected a title screen");
  return screen;
}
const rating = async (id: string) => (await titlePage(id)).content_rating;
const expire = (id: string) =>
  db.query(
    "UPDATE title SET fetched_at=now()-interval '2 days',retry_after=NULL WHERE id=$1",
    [id],
  );

test("a movie's rating is its first US certification from a theatrical release, else a limited one, else any other", async () => {
  catalog = {
    // Theatrical first, past a blank theatrical certification, whatever the
    // order of the list.
    "/movie/701": movie(701, [
      [4, "R"],
      [2, "PG"],
      [3, ""],
      [3, "PG-13"],
    ]),
    // A limited release when no theatrical one is certified.
    "/movie/702": movie(702, [
      [4, "R"],
      [3, " "],
      [2, "PG"],
    ]),
    // Any other type, in TMDB's order, when neither is certified.
    "/movie/703": movie(703, [
      [3, ""],
      [1, ""],
      [5, "NC-17"],
      [4, "G"],
    ]),
    // Only the US counts.
    "/movie/704": movie(704, null, { GB: [[3, "15"]], CA: [[3, "PG"]] }),
    "/movie/705": movie(705, [[3, ""]], { GB: [[3, "12A"]] }),
    // TMDB's value is trimmed.
    "/movie/706": movie(706, [[3, " R "]]),
  };
  assert.equal(await rating("movie:701"), "PG-13");
  assert.equal(await rating("movie:702"), "PG");
  assert.equal(await rating("movie:703"), "NC-17");
  assert.equal(await rating("movie:704"), null);
  assert.equal(await rating("movie:705"), null);
  assert.equal(await rating("movie:706"), "R");
  // The rating comes from the release dates movie details already append.
  assert.deepEqual(
    detailRequests,
    [701, 702, 703, 704, 705, 706].map(
      (id) =>
        `/movie/${id}?append_to_response=release_dates,external_ids,credits,videos`,
    ),
  );
  await titlePage("movie:701");
  assert.equal(detailRequests.length, 6, "stored details are reused");
  const { rows } = await db.query(
    "SELECT id,content_rating FROM title ORDER BY id",
  );
  assert.deepEqual(
    rows.map((row) => [row.id, row.content_rating]),
    [
      ["movie:701", "PG-13"],
      ["movie:702", "PG"],
      ["movie:703", "NC-17"],
      ["movie:704", null],
      ["movie:705", null],
      ["movie:706", "R"],
    ],
  );
});

test("a show's rating is its US content rating, appended to the details request", async () => {
  catalog = {
    "/tv/711": show(711, { GB: "15", US: "TV-MA", DE: "16" }),
    "/tv/712": show(712, { US: " TV-14 " }),
    "/tv/713": show(713, { GB: "15", CA: "14+" }),
    "/tv/714": show(714, {}),
  };
  assert.equal(await rating("tv:711"), "TV-MA");
  assert.equal(await rating("tv:712"), "TV-14");
  assert.equal(await rating("tv:713"), null);
  assert.equal(await rating("tv:714"), null);
  // The rating adds no request: TV details append it.
  assert.deepEqual(
    detailRequests,
    [711, 712, 713, 714].map(
      (id) =>
        `/tv/${id}?append_to_response=content_ratings,external_ids,credits,videos`,
    ),
  );
});

test("NR, blank values, and values off the kind's US list show no rating", async () => {
  const movieValues = ["NR", "", "Unrated", "pg-13", "PG13", "TV-MA", 13, null];
  const showValues = ["NR", "", "PG-13", "tv-ma", "TV MA", "R", 14, null];
  for (const [index, value] of movieValues.entries()) {
    const id = 721 + index;
    catalog[`/movie/${id}`] = movie(id, [[3, value]]);
    const page = await titlePage(`movie:${id}`);
    assert.equal(page.title.name, `Movie ${id}`, JSON.stringify(value));
    assert.equal(page.content_rating, null, JSON.stringify(value));
    assert.equal(page.release.status, "ok", JSON.stringify(value));
  }
  for (const [index, value] of showValues.entries()) {
    const id = 731 + index;
    catalog[`/tv/${id}`] = show(id, { US: value });
    const page = await titlePage(`tv:${id}`);
    assert.equal(page.title.name, `Show ${id}`, JSON.stringify(value));
    assert.equal(page.content_rating, null, JSON.stringify(value));
  }
  // A theatrical NR is the movie's certification, so a later release's
  // rating doesn't stand in for it.
  catalog["/movie/741"] = movie(741, [
    [3, "NR"],
    [4, "R"],
  ]);
  assert.equal(await rating("movie:741"), null);
  const { rows } = await db.query(
    "SELECT count(*)::int AS rated FROM title WHERE content_rating IS NOT NULL",
  );
  assert.equal(rows[0].rated, 0, "unusable ratings are stored as none");
});

test("the rating follows the title cache: reused for a day, kept through a failed refresh, then replaced or cleared", async (t) => {
  // The failed refresh logs a failure line, which this test reads.
  const printed = captureFailures(t);
  catalog = { "/movie/751": movie(751, [[3, "PG-13"]]) };
  assert.equal(await rating("movie:751"), "PG-13");
  catalog["/movie/751"] = movie(751, [[3, "R"]]);
  assert.equal(await rating("movie:751"), "PG-13");
  assert.equal(detailRequests.length, 1);

  await expire("movie:751");
  failing = true;
  assert.equal(await rating("movie:751"), "PG-13");
  assert.equal(detailRequests.length, 2);

  await db.query("UPDATE title SET retry_after=now()-interval '1 second'");
  failing = false;
  assert.equal(await rating("movie:751"), "R");
  assert.equal(detailRequests.length, 3);

  // A successful refresh without a usable US rating clears it.
  await expire("movie:751");
  catalog["/movie/751"] = movie(751, null, { GB: [[3, "15"]] });
  assert.equal(await rating("movie:751"), null);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
});

test("a missing or malformed rating part keeps the stored rating and is logged once without its values", async (t) => {
  const printed = captureFailures(t);
  catalog = {
    "/tv/761": show(761, { US: "TV-MA" }),
    "/movie/762": movie(762, [[3, "PG"]]),
  };
  assert.equal(await rating("tv:761"), "TV-MA");
  assert.equal(await rating("movie:762"), "PG");

  // A show's missing or malformed content ratings keep its rating without
  // failing the refresh: the rest of the details are stored and current.
  const { content_ratings: _dropped, ...withoutRatings } = show(761, {});
  for (const answer of [
    withoutRatings,
    { ...withoutRatings, content_ratings: { results: "none" } },
    { ...withoutRatings, content_ratings: [] },
  ]) {
    await expire("tv:761");
    catalog["/tv/761"] = { ...answer, name: "Renamed 761" };
    const page = await titlePage("tv:761");
    assert.equal(page.title.name, "Renamed 761");
    assert.equal(page.content_rating, "TV-MA");
    const requests = detailRequests.length;
    await titlePage("tv:761");
    assert.equal(detailRequests.length, requests, "the title is current");
  }

  // A movie's malformed release dates keep its rating and count as a failed
  // refresh, as for its release data.
  await expire("movie:762");
  catalog["/movie/762"] = {
    ...movie(762, []),
    release_dates: { results: [{ iso_3166_1: "US", release_dates: "none" }] },
  };
  const requested = await databaseTime();
  assert.equal(await rating("movie:762"), "PG");
  // The refresh waits five minutes after the store, which came between
  // `requested` and this read.
  const { rows } = await db.query(
    `SELECT retry_after BETWEEN $1::timestamptz+interval '5 minutes'
      AND now()+interval '5 minutes' AS waiting FROM title WHERE id='movie:762'`,
    [requested],
  );
  assert.equal(rows[0].waiting, true, "the refresh waits five minutes");

  // One line for each answer, naming the part but none of its values.
  const lines = printed.map((line) => failureRecord(line));
  const invalid = (part: string) => ({
    event: "catalog response invalid",
    lookup: "details",
    part,
  });
  assert.deepEqual(lines, [
    invalid("content_ratings"),
    invalid("content_ratings"),
    invalid("content_ratings"),
    invalid("release_dates"),
  ]);
});

test("title lists and search results don't carry the rating", async (t) => {
  // The search result's failed details request logs a failure line, which
  // this test reads.
  const printed = captureFailures(t);
  const other = await person("other");
  await friend(viewer, other);
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release,content_rating)
    VALUES('movie:771','movie',771,'Listed 771',$1,'PG-13')`,
    [{ theatrical: ["2026-12-01"], digital: [] }],
  );
  for (const user of [viewer, other])
    await updateTitleActivity(user, "movie:771", "want_to_watch", true);
  assert.equal(await rating("movie:771"), "PG-13");

  const together = await loadScreen(viewer, "/watch-together?with=other");
  if (together.kind !== "watch-together" || "mode" in together)
    throw new Error("Expected Watch together");
  assert.deepEqual(
    together.titles.map((title) => title.id),
    ["movie:771"],
  );
  const wanted = await loadScreen(
    viewer,
    "/people/other/want-to-watch?mode=theaters",
  );
  if (wanted.kind !== "want-to-watch")
    throw new Error("Expected Want to watch");
  assert.equal(wanted.titles.length, 1);
  failing = true;
  results = [
    { id: 771, media_type: "movie", title: "Listed 771" },
    { id: 772, media_type: "movie", title: "Searched 772" },
  ];
  const found = await findTitles("listed", "viewer");
  assert.equal(found.length, 2);
  for (const title of [...together.titles, ...wanted.titles, ...found])
    assert.equal("content_rating" in title, false, title.id);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
});
