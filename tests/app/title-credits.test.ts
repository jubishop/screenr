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
  failureEvents,
} from "./social-fixture";
import { failureRecord } from "../../scripts/failure-lines";
import { catalogClock } from "./catalog-clock";
const { loadScreen } = await import("../../src/server/screens");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const { findTitles } = await import("../../src/server/title-viewing");
const { updateTitleActivity } = await import("../../src/server/title-actions");
const { releaseCalendar } = await import("../../src/server/title-release");

// The people in a title page's cast and crew row
// (docs/cast-and-crew.md#cast-and-crew-row-implementation), from the credits
// that the details each title page already requests append. The date is fixed
// so release data, which the same details carry, never depends on when the
// suite runs.
mock.method(releaseCalendar, "today", () => "2026-12-25");

// A credited person as TMDB lists them. Each has a photo unless a test says
// otherwise.
const tmdbPerson = (id: number, name: string) => ({
  id,
  name,
  profile_path: `/person-${id}.jpg`,
});
const actor = (id: number, name: string, character?: unknown) => ({
  ...tmdbPerson(id, name),
  character,
});
const crewed = (id: number, name: string, job: unknown) => ({
  ...tmdbPerson(id, name),
  job,
});
// A cast of `count` people, `Actor 1` as `Part 1` first, with IDs from 100.
const castOf = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    actor(101 + index, `Actor ${index + 1}`, `Part ${index + 1}`),
  );
function movie(id: number, credits: unknown) {
  return {
    id,
    title: `Movie ${id}`,
    overview: "A fictional movie.",
    release_date: "2024-01-01",
    release_dates: { results: [] },
    external_ids: { wikidata_id: null },
    credits,
    videos: { results: [] },
  };
}
function show(id: number, createdBy: unknown, credits: unknown) {
  return {
    id,
    name: `Show ${id}`,
    overview: "A fictional show.",
    first_air_date: "2023-01-01",
    networks: [],
    seasons: [],
    content_ratings: { results: [] },
    external_ids: { wikidata_id: null },
    created_by: createdBy,
    credits,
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
let requests: string[];
const server = createServer((request, response) => {
  const url = new URL(request.url!, "http://catalog");
  requests.push(request.url!);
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
    process.env.TMDB_READ_TOKEN = "credits-test-token";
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
  requests = [];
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
// Each person's name and role, in the row's order.
const row = async (id: string) =>
  (await titlePage(id)).credits.map(({ name, role }) => [name, role]);
const expire = (id: string) =>
  db.query(
    "UPDATE title SET fetched_at=now()-interval '2 days',retry_after=NULL WHERE id=$1",
    [id],
  );

test("a movie lists every director, then its first 10 cast members in TMDB's order, without another request", async () => {
  catalog["/movie/901"] = movie(901, {
    cast: castOf(12),
    crew: [
      crewed(11, "Pat Producer", "Producer"),
      crewed(12, "Dee Director", "Director"),
      crewed(13, "Alex Assistant", "Assistant Director"),
      crewed(14, "Cam Codirector", "Director"),
    ],
  });
  const page = await titlePage("movie:901");
  assert.deepEqual(page.credits, [
    {
      id: 12,
      name: "Dee Director",
      role: "Director",
      photoPath: "/person-12.jpg",
    },
    {
      id: 14,
      name: "Cam Codirector",
      role: "Director",
      photoPath: "/person-14.jpg",
    },
    ...Array.from({ length: 10 }, (_, index) => ({
      id: 101 + index,
      name: `Actor ${index + 1}`,
      role: `Part ${index + 1}`,
      photoPath: `/person-${101 + index}.jpg`,
    })),
  ]);
  // The credits arrive in the details request, beside the viewing options' own.
  assert.deepEqual(requests.sort(), [
    "/movie/901/watch/providers",
    "/movie/901?append_to_response=release_dates,external_ids,credits,videos",
  ]);
  requests = [];
  assert.equal((await titlePage("movie:901")).credits.length, 12);
  assert.deepEqual(requests, [], "stored credits are reused");
});

test("a show lists everyone in created_by as its creators, then its cast", async () => {
  catalog["/tv/902"] = show(
    902,
    [tmdbPerson(21, "Kit Creator"), tmdbPerson(22, "Lou Creator")],
    {
      cast: castOf(2),
      // A show's row names its creators, never an episode's director.
      crew: [crewed(23, "Dee Director", "Director")],
    },
  );
  assert.deepEqual(await row("tv:902"), [
    ["Kit Creator", "Creator"],
    ["Lou Creator", "Creator"],
    ["Actor 1", "Part 1"],
    ["Actor 2", "Part 2"],
  ]);
  assert.deepEqual(requests.sort(), [
    "/tv/902/watch/providers",
    "/tv/902?append_to_response=content_ratings,external_ids,credits,videos",
  ]);
});

test("someone credited more than once is listed once with each role, wherever TMDB bills them", async () => {
  // Billed 13th, so only their directing puts them in the row.
  catalog["/movie/903"] = movie(903, {
    cast: [...castOf(12), actor(12, "Dee Director", "Mr. Skip")],
    crew: [
      crewed(12, "Dee Director", "Director"),
      crewed(12, "Dee Director", "Director"),
    ],
  });
  assert.deepEqual((await row("movie:903")).slice(0, 2), [
    ["Dee Director", "Director, Mr. Skip"],
    ["Actor 1", "Part 1"],
  ]);
  assert.equal((await row("movie:903")).length, 11);
  // A creator who stars, whose part has no name, and an actor with two parts.
  catalog["/tv/904"] = show(904, [tmdbPerson(21, "Kit Creator")], {
    cast: [
      actor(101, "Actor 1", "Twin A"),
      actor(21, "Kit Creator", ""),
      actor(101, "Actor 1", "Twin B"),
    ],
  });
  assert.deepEqual(await row("tv:904"), [
    ["Kit Creator", "Creator"],
    ["Actor 1", "Twin A, Twin B"],
  ]);
});

test("a character that is only a note, such as (voice), gives no role, as on the person's own page", async () => {
  catalog["/movie/915"] = movie(915, {
    cast: [
      actor(12, "Dee Director", "(voice)"),
      actor(101, "Actor 1", "(voice)"),
      actor(102, "Actor 2", "(archive footage) (uncredited)"),
      actor(103, "Actor 3", "Woody (voice)"),
      actor(104, "Actor 4", "(Young) Woody"),
      actor(105, "Actor 5", "(uncredited)"),
      actor(105, "Actor 5", "Rex"),
    ],
    crew: [crewed(12, "Dee Director", "Director")],
  });
  assert.deepEqual(await row("movie:915"), [
    ["Dee Director", "Director"],
    ["Actor 1", null],
    ["Actor 2", null],
    ["Actor 3", "Woody (voice)"],
    ["Actor 4", "(Young) Woody"],
    ["Actor 5", "Rex"],
  ]);
});

test("a person without a usable photo or role has none, and a title without people lists nobody", async () => {
  catalog["/movie/905"] = movie(905, {
    cast: [
      { ...actor(101, " Actor 1 ", " Part 1 "), profile_path: null },
      { ...actor(102, "Actor 2", " "), profile_path: "https://example.test/a" },
      actor(103, "Actor 3", null),
      actor(104, "Actor 4"),
    ],
    crew: [],
  });
  assert.deepEqual((await titlePage("movie:905")).credits, [
    { id: 101, name: "Actor 1", role: "Part 1", photoPath: null },
    { id: 102, name: "Actor 2", role: null, photoPath: null },
    { id: 103, name: "Actor 3", role: null, photoPath: "/person-103.jpg" },
    { id: 104, name: "Actor 4", role: null, photoPath: "/person-104.jpg" },
  ]);
  catalog["/tv/906"] = show(906, [], { cast: [], crew: [] });
  assert.deepEqual(await row("tv:906"), []);
});

test("credits follow the title cache: reused for a day, kept through a failed refresh, then replaced or cleared", async (t) => {
  // The failed refresh logs a failure line, which this test reads.
  const printed = captureFailures(t);
  const before = [["Actor 1", "Part 1"]];
  catalog["/movie/907"] = movie(907, { cast: castOf(1), crew: [] });
  assert.deepEqual(await row("movie:907"), before);
  catalog["/movie/907"] = movie(907, {
    cast: [actor(102, "Actor 2", "Part 2")],
    crew: [],
  });
  assert.deepEqual(await row("movie:907"), before);

  await expire("movie:907");
  failing = true;
  assert.deepEqual(await row("movie:907"), before);
  await db.query("UPDATE title SET retry_after=now()-interval '1 second'");
  failing = false;
  assert.deepEqual(await row("movie:907"), [["Actor 2", "Part 2"]]);

  // A successful refresh that credits nobody clears them.
  await expire("movie:907");
  catalog["/movie/907"] = movie(907, { cast: [], crew: [] });
  assert.deepEqual(await row("movie:907"), []);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);

  // A title stored before its credits were lists nobody until its details
  // refresh, which nothing hurries.
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name) VALUES('movie:908','movie',908,'Stored 908')",
  );
  catalog["/movie/908"] = movie(908, { cast: castOf(1), crew: [] });
  assert.deepEqual(await row("movie:908"), []);
  await expire("movie:908");
  assert.deepEqual(await row("movie:908"), before);
});

test("missing or malformed credits keep the stored ones, fail nothing else, and are logged once without their values", async (t) => {
  const printed = captureFailures(t);
  const cast = castOf(1);
  const unusable: [string, unknown][] = [
    ...[
      undefined,
      [],
      { cast },
      { crew: [] },
      { cast: "none", crew: [] },
      { cast, crew: [{ ...crewed(12, "Dee", "Director"), job: undefined }] },
      { cast, crew: [crewed(12, "", "Director")] },
      { cast: [{ ...cast[0], id: "101" }], crew: [] },
      { cast: [{ ...cast[0], name: undefined }], crew: [] },
      { cast: [null], crew: [] },
    ].map((credits): [string, unknown] => ["movie:909", movie(909, credits)]),
    ...[
      show(910, undefined, { cast }),
      show(910, [{ id: 21 }], { cast }),
      show(910, [], undefined),
    ].map((details): [string, unknown] => ["tv:910", details]),
  ];
  catalog = {
    "/movie/909": movie(909, {
      cast,
      crew: [crewed(12, "Dee Director", "Director")],
    }),
    "/tv/910": show(910, [tmdbPerson(21, "Kit Creator")], { cast }),
  };
  const stored: Record<string, unknown> = {
    "movie:909": await row("movie:909"),
    "tv:910": await row("tv:910"),
  };
  for (const [index, [id, details]] of unusable.entries()) {
    await expire(id);
    const renamed = `Renamed ${index}`;
    catalog[`/${id.replace(":", "/")}`] = {
      ...(details as object),
      title: renamed,
      name: renamed,
    };
    const page = await titlePage(id);
    assert.equal(page.title.name, renamed);
    assert.deepEqual(
      page.credits.map(({ name, role }) => [name, role]),
      stored[id],
      `answer ${index}`,
    );
    requests = [];
    await titlePage(id);
    assert.deepEqual(requests, [], "the title is current");
  }
  assert.deepEqual(
    printed.map((line) => failureRecord(line)),
    unusable.map(() => ({
      event: "catalog response invalid",
      lookup: "details",
      part: "credits",
    })),
  );

  // A title never stored keeps its page, without anyone.
  catalog["/movie/911"] = movie(911, undefined);
  const page = await titlePage("movie:911");
  assert.equal(page.title.name, "Movie 911");
  assert.deepEqual(page.credits, []);
});

test("an unreadable person past the row's cast leaves the row whole", async () => {
  catalog["/movie/912"] = movie(912, {
    cast: [...castOf(10), { id: null }, null],
    crew: [],
  });
  assert.equal((await row("movie:912")).length, 10);
});

test("title lists and search results don't carry the credits", async (t) => {
  // The search result's failed details request logs a failure line, which
  // this test reads.
  const printed = captureFailures(t);
  const other = await person("other");
  await friend(viewer, other);
  catalog["/movie/913"] = movie(913, { cast: castOf(1), crew: [] });
  assert.equal((await row("movie:913")).length, 1);
  for (const user of [viewer, other])
    await updateTitleActivity(user, "movie:913", "want_to_watch", true);
  const together = await loadScreen(viewer, "/watch-together?with=other");
  if (together.kind !== "watch-together" || "mode" in together)
    throw new Error("Expected Watch together");
  assert.deepEqual(
    together.titles.map((title) => title.id),
    ["movie:913"],
  );
  failing = true;
  results = [
    { id: 913, media_type: "movie", title: "Listed 913" },
    { id: 914, media_type: "movie", title: "Searched 914" },
  ];
  const found = await findTitles("listed", "viewer");
  assert.equal(found.length, 2);
  for (const title of [...together.titles, ...found])
    assert.equal("credits" in title, false, title.id);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
});
