import { test, beforeEach, after, type TestContext } from "node:test";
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
import { catalogClock } from "./catalog-clock";
import type { TitleViewing } from "../../src/shared";
const { findTitles } = await import("../../src/server/title-viewing");
const { getTitle, getTitleAvailability } =
  await import("../../src/server/catalog");
const { loadScreen } = await import("../../src/server/screens");
const { updateTitleActivity } = await import("../../src/server/title-actions");
const { saveServices } = await import("../../src/server/streaming-services");

let items: { id: number; title: string; name: string; media_type: string }[];
let failure = false,
  slow = false,
  active = 0,
  maximum = 0;
// A search waits to answer until this settles.
let searchHeld = Promise.resolve();
let providers: string[] = [],
  details = 0;
const catalog = createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url?.startsWith("/search/")) {
    const body = JSON.stringify({ results: items });
    void searchHeld.then(() => response.end(body));
  } else if (request.url?.endsWith("/watch/providers")) {
    providers.push(request.url);
    active++;
    maximum = Math.max(maximum, active);
    response.on("close", () => active--);
    if (slow) return;
    if (failure) {
      response.writeHead(503).end();
      return;
    }
    response.end(
      JSON.stringify({
        id: Number(request.url.split("/")[2]),
        results: {
          US: {
            flatrate: [
              {
                provider_id: 528,
                provider_name: "AMC+ Amazon Channel",
                logo_path: null,
              },
            ],
            free: [
              { provider_id: 73, provider_name: "Tubi TV", logo_path: null },
            ],
          },
        },
      }),
    );
  } else {
    details++;
    const [, kind, id] = new URL(request.url!, "http://catalog").pathname.split(
      "/",
    );
    response.end(
      JSON.stringify({
        id: Number(id),
        title: "Detailed title",
        name: "Detailed title",
        overview: "Full overview",
        // TMDB sends a movie without release dates, a show without content
        // ratings or creators, or a title without credits, an empty list, and
        // a title without a Wikidata item null.
        ...(kind === "movie"
          ? { release_dates: { results: [] } }
          : { content_ratings: { results: [] }, created_by: [] }),
        external_ids: { wikidata_id: null },
        credits: { cast: [], crew: [] },
        videos: { results: [] },
      }),
    );
  }
});
useDatabase({
  setUp: async () => {
    await new Promise<void>((resolve) =>
      catalog.listen(0, "127.0.0.1", resolve),
    );
    process.env.SCREENR_TEST_TMDB_URL = `http://127.0.0.1:${(catalog.address() as AddressInfo).port}`;
    process.env.TMDB_READ_TOKEN = "streaming-test-token";
  },
});
// Each test runs the catalog's deadlines on a clock that only it moves, so
// load that holds a fake reply never times out a request or ends a list's
// refresh budget before the reply it expects is stored (#851, #855). Date.now
// reads that clock, which stands still from the test's start while the
// database's now() runs on, so tests expire cached viewing options at the
// epoch, never a moment before now().
let clock: ReturnType<typeof catalogClock>;
beforeEach(async (t) => {
  items = [
    {
      id: 93901,
      title: "Search summary",
      name: "Search summary",
      media_type: "movie",
    },
    { id: 93901, title: "TV summary", name: "TV summary", media_type: "tv" },
  ];
  failure = slow = false;
  searchHeld = Promise.resolve();
  providers = [];
  details = 0;
  active = maximum = 0;
  clock = catalogClock(t as TestContext);
});
after(async () => {
  catalog.closeAllConnections();
  await new Promise<void>((resolve) => catalog.close(() => resolve()));
});

// The start time and timeout of each provider request.
const providerRequests = () =>
  clock.requests
    .filter(({ path }) => path.endsWith("/watch/providers"))
    .map(({ started, timeout }) => ({ started, timeout }));

test("search enriches movie and TV summaries and caches availability without replacing full details", async () => {
  // The movie's full details are current; the show has only its summary.
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name,overview) VALUES('movie:93901','movie',93901,'Full title','Full overview')",
  );
  const viewer = await person("viewer");
  await db.query(
    "INSERT INTO member_streaming_service(user_id,service_id) VALUES($1,'service:amc-plus')",
    [viewer],
  );
  const result = await findTitles("streaming", viewer);
  assert.deepEqual(
    result.map((t) => t.id),
    ["movie:93901", "tv:93901"],
  );
  // Results carry no TMDB number, and the summary-only show stores it.
  assert.ok(result.every((t) => !("tmdb_id" in t)));
  assert.deepEqual(
    (await db.query("SELECT id,tmdb_id FROM title ORDER BY id")).rows,
    [
      { id: "movie:93901", tmdb_id: 93901 },
      { id: "tv:93901", tmdb_id: 93901 },
    ],
  );
  assert.ok(result.every((t) => t.viewing.status === "ok"));
  assert.equal(result[0].viewing.sections[0].services[0].name, "AMC+");
  assert.equal(result[0].viewing.sections[1].services[0].name, "Tubi TV");
  // Each result carries the searcher's access to it and the saved services
  // that offer it.
  assert.deepEqual(
    result.map((t) => [t.access, t.matchingServiceIds]),
    [
      ["available", ["service:amc-plus"]],
      ["available", ["service:amc-plus"]],
    ],
  );
  // Only the summary-only show fetches its details, for its release status.
  assert.equal(details, 1);
  assert.equal((await getTitle("movie:93901")).name, "Full title");
  assert.equal((await getTitle("tv:93901")).name, "Detailed title");
  assert.equal(details, 1);
  await findTitles("streaming", "viewer");
  assert.equal(providers.length, 2);
});

// Every result is on AMC+ and free on Tubi. Without a saved service, only
// the free option can make it available, which Count free services decides.
test("search results count a free option from an unsaved service only while free services count", async () => {
  const viewer = await person("viewer");
  const searched = async () =>
    (await findTitles("streaming", viewer)).map((t) => [
      t.access,
      t.matchingServiceIds,
    ]);
  const each = (access: string, matching: string[]) => [
    [access, matching],
    [access, matching],
  ];
  assert.deepEqual(await searched(), each("available", []));
  await saveServices(viewer, { countFreeServices: false });
  assert.deepEqual(await searched(), each("unmatched", []));
  // A saved free service counts and is marked in either setting.
  await saveServices(viewer, { serviceIds: ["service:tubi-tv"] });
  assert.deepEqual(await searched(), each("available", ["service:tubi-tv"]));
  await saveServices(viewer, { countFreeServices: true });
  assert.deepEqual(await searched(), each("available", ["service:tubi-tv"]));
});

test("failed list refresh retains older options and an initial failure stays unknown with retry backoff", async (t) => {
  // Each failed provider request logs a failure line, which this test reads.
  const printed = captureFailures(t);
  await findTitles("streaming", "viewer");
  await db.query(
    "UPDATE title_availability SET fetched_at=now()-interval '2 days',refresh_after='epoch'",
  );
  failure = true;
  items.push({
    id: 93902,
    title: "Unknown",
    name: "Unknown",
    media_type: "movie",
  });
  const result = await findTitles("streaming", "viewer");
  assert.deepEqual(
    result.map((t) => [t.viewing.status, t.access]),
    [
      ["stale", "available"],
      ["stale", "available"],
      ["unavailable", "unknown"],
    ],
  );
  assert.equal(result[0].viewing.sections[0].services[0].name, "AMC+");
  const requests = providers.length;
  await findTitles("streaming", "viewer");
  assert.equal(providers.length, requests);
  assert.deepEqual(
    failureEvents(printed),
    Array(3).fill("catalog request failed"),
  );
});

test("a cold list bounds concurrent provider requests and returns every title during a slow outage", async (t) => {
  // Each timed-out provider request logs a failure line, which this test
  // reads.
  const printed = captureFailures(t);
  items = Array.from({ length: 30 }, (_, i) => ({
    id: 94000 + i,
    title: `Title ${i}`,
    name: `Title ${i}`,
    media_type: "movie",
  }));
  slow = true;
  const finding = findTitles("streaming", "viewer");
  // Four provider requests start at once, each with a two-second timeout.
  await clock.until(() => providerRequests().length >= 4, "the first requests");
  assert.deepEqual(
    providerRequests(),
    Array(4).fill({ started: 0, timeout: 2000 }),
  );
  // When they time out, a second of the list's three-second budget remains,
  // so four more start.
  clock.advanceTo(2000);
  await clock.until(() => providerRequests().length >= 8, "the next requests");
  assert.deepEqual(
    providerRequests().slice(4),
    Array(4).fill({ started: 2000, timeout: 2000 }),
  );
  // When those time out, the budget has passed, so the list returns at four
  // seconds instead of waiting out the sixteen that every title's timeout
  // would take, four at a time.
  clock.advanceTo(4000);
  const result = await clock.finish(finding);
  assert.equal(result.length, 30);
  assert.ok(result.every((t) => t.viewing.status === "unavailable"));
  assert.ok(maximum <= 4, `Observed ${maximum} concurrent provider requests`);
  assert.ok(
    providers.length < items.length,
    "Must stop new provider work when the list's refresh budget expires",
  );
  assert.deepEqual(
    new Set(failureEvents(printed)),
    new Set(["catalog request failed"]),
  );
});

test("slow catalog search leaves time to return titles within the browser search deadline", async (t) => {
  // Each timed-out provider request logs a failure line, which this test
  // reads.
  const printed = captureFailures(t);
  items = Array.from({ length: 12 }, (_, i) => ({
    id: 95000 + i,
    title: `Delayed title ${i}`,
    name: `Delayed title ${i}`,
    media_type: "movie",
  }));
  let answer!: () => void;
  searchHeld = new Promise<void>((resolve) => (answer = resolve));
  slow = true;
  const finding = findTitles("streaming", "viewer");
  // The search answers after six seconds, within its own eight-second
  // timeout.
  await clock.until(
    () => clock.requests.some(({ path }) => path === "/search/multi"),
    "the search",
  );
  clock.advanceTo(6000);
  answer();
  // Find stops starting provider requests at seven seconds, so the four that
  // start at six end by eight seconds, and none starts when they time out.
  // Without that cutoff, four more would start then and run until ten.
  await clock.until(
    () => providerRequests().length >= 4,
    "the provider requests",
  );
  assert.deepEqual(
    providerRequests(),
    Array(4).fill({ started: 6000, timeout: 2000 }),
  );
  clock.advanceTo(8000);
  const result = await clock.finish(finding);
  assert.equal(result.length, 12);
  assert.ok(result.every((t) => t.viewing.status === "unavailable"));
  assert.deepEqual(
    new Set(failureEvents(printed)),
    new Set(["catalog request failed"]),
  );
});

test("suggestion and Watch together lists read cached availability in one query and refresh only expired or missing titles", async (t) => {
  const alice = await person("alice"),
    ben = await person("ben"),
    cam = await person("cam");
  await friend(alice, ben);
  await friend(cam, ben);
  const netflix = {
    link: null,
    providers: {
      flatrate: [{ provider_id: 8, provider_name: "Netflix", logo_path: null }],
    },
  };
  // Fresh, older with failure backoff, failed with backoff, expired, missing.
  const cache: [string, string, string | null, string | null][] = [
    ["movie:96001", "fresh", "now()", "now()+interval '1 day'"],
    ["movie:96002", "fresh", "now()", "now()+interval '1 day'"],
    [
      "tv:96003",
      "stale",
      "now()-interval '2 days'",
      "now()+interval '5 minutes'",
    ],
    ["movie:96004", "failed", null, "now()+interval '5 minutes'"],
    ["movie:96005", "expired", "now()-interval '2 days'", "'epoch'"],
    ["tv:96006", "missing", null, null],
  ];
  for (const [id, state, fetched, refresh] of cache) {
    const [kind, tmdbId] = id.split(":");
    await db.query(
      "INSERT INTO title(id,kind,tmdb_id,name) VALUES($1,$2,$3,$4)",
      [id, kind, tmdbId, `Listed ${state} ${tmdbId}`],
    );
    if (refresh)
      await db.query(
        `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
        VALUES($1,'US',$2,${fetched ?? "NULL"},${refresh})`,
        [id, fetched ? netflix : null],
      );
    for (const user of [alice, ben])
      await updateTitleActivity(user, id, "want_to_watch", true);
  }
  const query = t.mock.method(db, "query");
  const cacheReads = () =>
    query.mock.calls.filter((call) =>
      /\bFROM title_availability\b/.test(String(call.arguments[0])),
    ).length;
  const viewing = (titles: { id: string; viewing: TitleViewing }[]) =>
    Object.fromEntries(titles.map((title) => [title.id, title.viewing]));
  const expected = {
    "movie:96001": ["ok", "Netflix"],
    "movie:96002": ["ok", "Netflix"],
    "tv:96003": ["stale", "Netflix"],
    "movie:96004": ["unavailable", undefined],
    "movie:96005": ["ok", "AMC+"],
    "tv:96006": ["ok", "AMC+"],
  };

  const together = await loadScreen(alice, "/watch-together?with=ben");
  if (together.kind !== "watch-together" || "mode" in together)
    throw new Error("Expected Watch together");
  assert.equal(together.titles.length, cache.length);
  assert.equal(cacheReads(), 1);
  assert.deepEqual(providers.sort(), [
    "/movie/96005/watch/providers",
    "/tv/96006/watch/providers",
  ]);
  const shared = viewing(together.titles);
  for (const [id, [status, service]] of Object.entries(expected)) {
    assert.equal(shared[id].status, status, id);
    assert.equal(shared[id].sections[0]?.services[0].name, service, id);
  }

  query.mock.resetCalls();
  providers = [];
  const search = await loadScreen(cam, "/search");
  if (search.kind !== "search") throw new Error("Expected search");
  assert.equal(search.suggestions.length, cache.length);
  assert.equal(cacheReads(), 1);
  assert.deepEqual(providers, []);
  const suggested = viewing(search.suggestions);
  assert.deepEqual(suggested, shared);
  // A list entry matches the title screen's single-title result.
  for (const [id] of cache) {
    const { status, checked_at, sections } = await getTitleAvailability(id);
    assert.deepEqual(suggested[id], { status, checked_at, sections }, id);
  }
  assert.deepEqual(providers, []);
});
