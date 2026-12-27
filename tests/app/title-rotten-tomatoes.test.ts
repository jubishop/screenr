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
  databaseTime,
  failureEvents,
} from "./social-fixture";
import { failureRecord } from "../../scripts/failure-lines";
import { catalogClock } from "./catalog-clock";
const { loadScreen } = await import("../../src/server/screens");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const { findTitles } = await import("../../src/server/title-viewing");
const { updateTitleActivity } = await import("../../src/server/title-actions");

// A title's Rotten Tomatoes link (docs/title-catalog.md#rotten-tomatoes-link-implementation):
// the Rotten Tomatoes ID that the title's Wikidata item records, found
// through the Wikidata item that TMDB's details name.

// TMDB's details, with the external IDs Screenr appends. `wikidata` is the
// value of their `wikidata_id`; leaving it out leaves the key out.
function movie(id: number, ...wikidata: unknown[]) {
  return {
    id,
    title: `Movie ${id}`,
    overview: "A fictional movie.",
    release_date: "2024-01-01",
    release_dates: { results: [] },
    external_ids: {
      imdb_id: null,
      ...(wikidata.length && { wikidata_id: wikidata[0] }),
    },
    credits: { cast: [], crew: [] },
    videos: { results: [] },
  };
}
function show(id: number, wikidata: unknown) {
  return {
    id,
    name: `Show ${id}`,
    overview: "A fictional show.",
    first_air_date: "2023-01-01",
    networks: [],
    seasons: [],
    content_ratings: { results: [] },
    external_ids: { imdb_id: null, wikidata_id: wikidata },
    created_by: [],
    credits: { cast: [], crew: [] },
    videos: { results: [] },
  };
}

// A P1258 statement as Wikidata's REST API lists it.
function statement(content: unknown, rank = "normal", type = "value") {
  return {
    id: "Q1$00000000-0000-0000-0000-000000000000",
    rank,
    qualifiers: [],
    references: [],
    property: { id: "P1258", data_type: "external-id" },
    value: { type, ...(type === "value" && { content }) },
  };
}
const statements = (...list: unknown[]) => ({ P1258: list });

// The fake TMDB answers details from `catalog`, by path, and search from
// `results`; `failing` fails every details request but not search, and
// each details answer waits for `detailsHeld`.
let catalog: Record<string, unknown>;
let results: unknown[];
let failing: boolean;
let detailsHeld: Promise<void>;
let detailRequests: string[];
const tmdb = createServer((request, response) => {
  const url = new URL(request.url!, "http://catalog");
  response.setHeader("Content-Type", "application/json");
  if (url.pathname.startsWith("/search/")) {
    response.end(JSON.stringify({ results }));
    return;
  }
  if (url.pathname.endsWith("/watch/providers")) {
    response.end(
      JSON.stringify({ id: Number(url.pathname.split("/")[2]), results: {} }),
    );
    return;
  }
  if (url.pathname.endsWith("/videos")) {
    response.end(JSON.stringify({ results: [] }));
    return;
  }
  detailRequests.push(request.url!);
  const body = catalog[url.pathname];
  void detailsHeld.then(() => {
    if (failing || !body) response.writeHead(failing ? 503 : 404).end("{}");
    else response.end(JSON.stringify(body));
  });
});

// The fake Wikidata answers each item's statements from `items`: a body, a
// status with a body, text that isn't JSON, a redirect, or no answer at all.
type Answer =
  | { body: unknown }
  | { status: number; body?: unknown }
  | { text: string }
  | { location: string }
  | { hang: true };
let items: Record<string, Answer>;
let wikidataRequests: { path: string; agent?: string }[];
const wikidata = createServer((request, response) => {
  wikidataRequests.push({
    path: request.url!,
    agent: request.headers["user-agent"],
  });
  const item = /^\/entities\/items\/(Q\d+)\/statements/.exec(request.url!)?.[1];
  const answer = items[item ?? ""] ?? { status: 404, body: {} };
  response.setHeader("Content-Type", "application/json");
  if ("hang" in answer) return;
  if ("location" in answer)
    response.writeHead(308, { Location: answer.location }).end();
  else if ("text" in answer) response.end(answer.text);
  else if ("status" in answer)
    response.writeHead(answer.status).end(JSON.stringify(answer.body ?? {}));
  else response.end(JSON.stringify(answer.body));
});
const lookup = (item: string) =>
  `/entities/items/${item}/statements?property=P1258`;

const listen = async (server: typeof tmdb) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
useDatabase({
  setUp: async () => {
    process.env.SCREENR_TEST_TMDB_URL = await listen(tmdb);
    process.env.SCREENR_TEST_WIKIDATA_URL = await listen(wikidata);
    process.env.TMDB_READ_TOKEN = "rotten-tomatoes-test-token";
  },
});
// Each test runs the catalog's deadlines on a clock that only it moves, so
// load that holds the title read or a fake reply never cuts off the work it
// checks (#820).
let clock: ReturnType<typeof catalogClock>;
let viewer: string;
beforeEach(async (t) => {
  catalog = {};
  results = [];
  failing = false;
  detailsHeld = Promise.resolve();
  detailRequests = [];
  items = {};
  wikidataRequests = [];
  viewer = await person("viewer");
  clock = catalogClock(t as TestContext);
});
after(async () => {
  for (const server of [tmdb, wikidata]) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// Each page is a visit of its own, never part of a burst of titles never
// stored (docs/data-and-access.md#request-limits).
async function titlePage(id: string) {
  refillRequestLimits();
  const screen = await loadScreen(viewer, `/titles/${id.replace(":", "/")}`);
  if (screen.kind !== "title") throw new Error("Expected a title screen");
  return screen;
}
const link = async (id: string) => (await titlePage(id)).rotten_tomatoes_id;
const expireDetails = (id: string) =>
  db.query(
    "UPDATE title SET fetched_at=now()-interval '2 days',retry_after=NULL WHERE id=$1",
    [id],
  );
const expireLookup = (id: string) =>
  db.query(
    "UPDATE title SET rotten_tomatoes_refresh_after=now()-interval '1 second' WHERE id=$1",
    [id],
  );
// The stored lookup and the minutes the next one waits: null before the
// first lookup, and "1440" or "5" when the last one, made between `since` and
// this read, set a wait of a day or five minutes. Any other wait reads as the
// time left.
async function stored(id: string, since?: Date) {
  const { rows } = await db.query(
    `SELECT wikidata_id,rotten_tomatoes_id,CASE
        WHEN rotten_tomatoes_refresh_after IS NULL THEN NULL
        WHEN rotten_tomatoes_refresh_after BETWEEN $2::timestamptz+interval '1 day'
          AND now()+interval '1 day' THEN '1440'
        WHEN rotten_tomatoes_refresh_after BETWEEN $2::timestamptz+interval '5 minutes'
          AND now()+interval '5 minutes' THEN '5'
        ELSE 'left '||(rotten_tomatoes_refresh_after-now()) END AS minutes
    FROM title WHERE id=$1`,
    [id, since],
  );
  return rows[0];
}

test("a movie and a show link to the Rotten Tomatoes page their Wikidata item records, with no added TMDB request", async () => {
  catalog = { "/movie/801": movie(801, "Q801"), "/tv/802": show(802, "Q802") };
  items = {
    Q801: { body: statements(statement("m/fight_club")) },
    Q802: { body: statements(statement("tv/severance")) },
  };
  const looked = await databaseTime();
  const page = await titlePage("movie:801");
  assert.equal(page.rotten_tomatoes_id, "m/fight_club");
  // The title carries none of the stored lookup's columns.
  assert.deepEqual(Object.keys(page.title).sort(), [
    "id",
    "kind",
    "name",
    "overview",
    "poster_path",
    "release_date",
  ]);
  assert.equal(await link("tv:802"), "tv/severance");
  // The external IDs come with the details each title page already requests.
  assert.deepEqual(detailRequests, [
    "/movie/801?append_to_response=release_dates,external_ids,credits,videos",
    "/tv/802?append_to_response=content_ratings,external_ids,credits,videos",
  ]);
  // Each lookup asks for only P1258, naming Screenr as Wikimedia's
  // User-Agent policy asks.
  assert.deepEqual(wikidataRequests, [
    {
      path: lookup("Q801"),
      agent: "Screenr (https://github.com/jubishop/screenr)",
    },
    {
      path: lookup("Q802"),
      agent: "Screenr (https://github.com/jubishop/screenr)",
    },
  ]);
  assert.deepEqual(await stored("movie:801", looked), {
    wikidata_id: "Q801",
    rotten_tomatoes_id: "m/fight_club",
    minutes: "1440",
  });
  // The stored ID serves for a day.
  items.Q801 = { body: statements(statement("m/renamed")) };
  assert.equal(await link("movie:801"), "m/fight_club");
  assert.equal(wikidataRequests.length, 2);
  await expireLookup("movie:801");
  assert.equal(await link("movie:801"), "m/renamed");
  assert.equal(wikidataRequests.length, 3);
  assert.equal(detailRequests.length, 2, "the details stay current");
});

test("a title without a Wikidata item shows no link and asks Wikidata nothing", async () => {
  catalog = {
    "/movie/811": movie(811, null),
    "/movie/812": movie(812),
    "/movie/813": movie(813, ""),
    "/tv/814": show(814, null),
  };
  for (const id of ["movie:811", "movie:812", "movie:813", "tv:814"]) {
    assert.equal(await link(id), null, id);
    assert.deepEqual(await stored(id), {
      wikidata_id: null,
      rotten_tomatoes_id: null,
      minutes: null,
    });
  }
  assert.deepEqual(wikidataRequests, []);
});

test("an item without a valid Rotten Tomatoes ID for the kind shows no link", async () => {
  const movieAnswers: Answer[] = [
    // No P1258 statements, or Wikidata has no such item.
    { body: {} },
    { body: statements() },
    { status: 404, body: { code: "resource-not-found" } },
    // Deprecated values, and statements without a value.
    { body: statements(statement("m/deprecated", "deprecated")) },
    {
      body: statements(
        statement(undefined, "preferred", "somevalue"),
        statement(undefined, "normal", "novalue"),
      ),
    },
    // Values that aren't a movie's page.
    { body: statements(statement("tv/a_show")) },
    { body: statements(statement("celebrity/an_actor")) },
    { body: statements(statement("m/")) },
    { body: statements(statement("m/-leading_dash")) },
    { body: statements(statement("m/two/parts")) },
    { body: statements(statement("https://www.rottentomatoes.com/m/x")) },
    { body: statements(statement(" m/padded")) },
    { body: statements(statement(1258)) },
    // Statements without the list's shape are skipped.
    { body: statements(null, "m/bare", { rank: "normal" }) },
  ];
  const showAnswers: Answer[] = [
    { body: statements(statement("m/a_movie")) },
    { body: statements(statement("tv/severance/s01")) },
    { body: statements(statement("tv/severance/s01/e01")) },
    { body: statements(statement("tv/Severance")) },
    { body: statements(statement("tv/")) },
    { body: statements(statement("franchise/a_franchise")) },
  ];
  const cases = [
    ...movieAnswers.map((answer, index) => ({
      id: `movie:${821 + index}`,
      answer,
    })),
    ...showAnswers.map((answer, index) => ({
      id: `tv:${841 + index}`,
      answer,
    })),
  ];
  for (const { id, answer } of cases) {
    const [kind, tmdbId] = id.split(":");
    const item = `Q${tmdbId}`;
    catalog[`/${kind}/${tmdbId}`] =
      kind === "movie"
        ? movie(Number(tmdbId), item)
        : show(Number(tmdbId), item);
    items[item] = answer;
    const label = `${id}: ${JSON.stringify(answer)}`;
    const looked = await databaseTime();
    assert.equal(await link(id), null, label);
    // A successful lookup without an ID waits a day like any other.
    assert.deepEqual(
      await stored(id, looked),
      { wikidata_id: item, rotten_tomatoes_id: null, minutes: "1440" },
      label,
    );
  }
  assert.equal(wikidataRequests.length, cases.length);
});

test("a preferred-rank ID wins over a normal one, and the first valid one listed over later ones", async () => {
  catalog = {
    "/movie/861": movie(861, "Q861"),
    "/movie/862": movie(862, "Q862"),
    "/movie/863": movie(863, "Q863"),
    "/tv/864": show(864, "Q864"),
  };
  items = {
    Q861: {
      body: statements(
        statement("m/normal"),
        statement("m/preferred", "preferred"),
        statement("m/later_preferred", "preferred"),
      ),
    },
    Q862: {
      body: statements(
        statement("m/deprecated", "deprecated"),
        statement("m/first"),
        statement("m/second"),
      ),
    },
    // A preferred value that isn't a movie's page doesn't hide a valid one.
    Q863: {
      body: statements(
        statement("tv/a_show", "preferred"),
        statement("m/it's_a_title.2"),
      ),
    },
    Q864: {
      body: statements(
        statement("tv/severance/s02", "preferred"),
        statement("tv/severance"),
      ),
    },
  };
  assert.equal(await link("movie:861"), "m/preferred");
  assert.equal(await link("movie:862"), "m/first");
  assert.equal(await link("movie:863"), "m/it's_a_title.2");
  assert.equal(await link("tv:864"), "tv/severance");
});

test("a merged item's redirect is followed to the item it became", async () => {
  catalog = { "/movie/871": movie(871, "Q871") };
  items = {
    Q871: { location: "/entities/items/Q872/statements" },
    Q872: { body: { P31: [], ...statements(statement("m/merged")) } },
  };
  assert.equal(await link("movie:871"), "m/merged");
  assert.deepEqual(
    wikidataRequests.map((request) => request.path),
    [lookup("Q871"), "/entities/items/Q872/statements"],
  );
  assert.equal((await stored("movie:871")).wikidata_id, "Q871");
});

test("a failed, invalid, or unanswered lookup keeps the stored ID, waits five minutes, and logs once", async (t) => {
  const printed = captureFailures(t);
  catalog = {
    "/movie/881": movie(881, "Q881"),
    "/movie/882": movie(882, "Q882"),
  };
  items = { Q881: { body: statements(statement("m/kept")) } };
  assert.equal(await link("movie:881"), "m/kept");
  const failures: Answer[] = [
    { status: 503 },
    { status: 429 },
    { text: "not json" },
    { body: [] },
    { body: { P1258: "m/kept" } },
    { hang: true },
  ];
  for (const answer of failures) {
    await expireLookup("movie:881");
    items.Q881 = answer;
    const label = JSON.stringify(answer);
    const looked = await databaseTime();
    const sent = clock.requests.length;
    const received = wikidataRequests.length;
    const reading = titlePage("movie:881");
    if ("hang" in answer) {
      // Once Wikidata has the lookup, it times out when its two seconds pass.
      await clock.until(() => wikidataRequests.length > received, "the lookup");
      assert.deepEqual(clock.requests.slice(sent), [
        { path: "/entities/items/Q881/statements", timeout: 2000, started: 0 },
      ]);
      clock.advanceTo(2000);
    }
    const page = await reading;
    assert.equal(page.rotten_tomatoes_id, "m/kept", label);
    assert.equal(page.title.name, "Movie 881", label);
    assert.deepEqual(
      await stored("movie:881", looked),
      { wikidata_id: "Q881", rotten_tomatoes_id: "m/kept", minutes: "5" },
      label,
    );
    // The next read inside the five minutes asks again for nothing.
    const asked = wikidataRequests.length;
    await titlePage("movie:881");
    assert.equal(wikidataRequests.length, asked, label);
  }
  // A title never resolved shows no link while Wikidata fails.
  items.Q882 = { status: 500 };
  const looked = await databaseTime();
  assert.equal(await link("movie:882"), null);
  assert.equal((await stored("movie:882", looked)).minutes, "5");

  // One line for each failed request, with Wikidata's status or the error,
  // and none of the answer's values.
  assert.deepEqual(
    printed.map((line) => {
      const { event, status, error, name } = failureRecord(line)!;
      return Object.fromEntries(
        Object.entries({ event, status, error, name }).filter(
          ([, value]) => value !== undefined,
        ),
      );
    }),
    [
      { event: "wikidata request failed", status: 503 },
      { event: "wikidata request failed", status: 429 },
      { event: "wikidata request failed", error: "SyntaxError" },
      { event: "wikidata response invalid", error: "Error" },
      { event: "wikidata response invalid", error: "Error" },
      {
        event: "wikidata request failed",
        error: "DOMException",
        name: "TimeoutError",
      },
      { event: "wikidata request failed", status: 500 },
    ],
  );
  assert.ok(printed.every((line) => !line.includes("m/kept")));
  // After the wait, a successful lookup replaces the ID.
  await expireLookup("movie:881");
  items.Q881 = { body: statements(statement("m/recovered")) };
  assert.equal(await link("movie:881"), "m/recovered");
});

test("a lookup never holds a title page longer than its details could take", async () => {
  catalog = { "/movie/891": movie(891, "Q891") };
  items = { Q891: { body: statements(statement("m/first")) } };
  assert.equal(await link("movie:891"), "m/first");
  // A refresh of a stored title may take two seconds. One that leaves less
  // than a second of them leaves the lookup to the next read.
  await expireDetails("movie:891");
  await expireLookup("movie:891");
  items.Q891 = { body: statements(statement("m/second")) };
  let answer!: () => void;
  detailsHeld = new Promise<void>((resolve) => (answer = resolve));
  const reading = titlePage("movie:891");
  try {
    await clock.until(() => detailRequests.length >= 2, "the details request");
    assert.deepEqual(clock.requests.at(-1), {
      path: "/movie/891",
      timeout: 2000,
      started: 0,
    });
    // The details answer 1.1 seconds into the refresh.
    clock.advanceTo(1100);
  } finally {
    answer();
  }
  const page = await reading;
  assert.equal(page.rotten_tomatoes_id, "m/first");
  assert.equal(wikidataRequests.length, 1);
  assert.equal(await link("movie:891"), "m/second");
  assert.equal(wikidataRequests.length, 2);
  assert.equal(detailRequests.length, 2);
});

test("a refresh that brings a new Wikidata item looks the ID up again, one without an item clears it, and malformed external IDs keep it", async (t) => {
  const printed = captureFailures(t);
  catalog = { "/tv/901": show(901, "Q901") };
  items = {
    Q901: { body: statements(statement("tv/old_page")) },
    Q902: { body: statements(statement("tv/new_page")) },
  };
  assert.equal(await link("tv:901"), "tv/old_page");

  // The new item is looked up in the read that brings it.
  await expireDetails("tv:901");
  catalog["/tv/901"] = show(901, "Q902");
  const looked = await databaseTime();
  assert.equal(await link("tv:901"), "tv/new_page");
  assert.deepEqual(await stored("tv:901", looked), {
    wikidata_id: "Q902",
    rotten_tomatoes_id: "tv/new_page",
    minutes: "1440",
  });

  // Missing or malformed external IDs keep the item and its ID, fail
  // nothing else, and are logged naming the part.
  const { external_ids: _dropped, ...withoutIds } = show(901, null);
  for (const answer of [
    withoutIds,
    { ...withoutIds, external_ids: "Q903" },
    { ...withoutIds, external_ids: { wikidata_id: "903" } },
    { ...withoutIds, external_ids: { wikidata_id: 903 } },
  ]) {
    await expireDetails("tv:901");
    catalog["/tv/901"] = { ...answer, name: "Renamed 901" };
    const page = await titlePage("tv:901");
    assert.equal(page.title.name, "Renamed 901");
    assert.equal(page.rotten_tomatoes_id, "tv/new_page");
    assert.equal((await stored("tv:901")).wikidata_id, "Q902");
  }
  // TMDB naming no item clears the ID without asking Wikidata.
  const asked = wikidataRequests.length;
  await expireDetails("tv:901");
  catalog["/tv/901"] = show(901, null);
  assert.equal(await link("tv:901"), null);
  assert.deepEqual(await stored("tv:901"), {
    wikidata_id: null,
    rotten_tomatoes_id: null,
    minutes: null,
  });
  assert.equal(wikidataRequests.length, asked);

  // A failed details refresh keeps the item and the ID.
  await expireDetails("tv:901");
  catalog["/tv/901"] = show(901, "Q901");
  assert.equal(await link("tv:901"), "tv/old_page");
  await expireDetails("tv:901");
  failing = true;
  assert.equal(await link("tv:901"), "tv/old_page");
  assert.equal((await stored("tv:901")).wikidata_id, "Q901");
  assert.deepEqual(
    printed.map((line) => failureRecord(line)),
    [
      ...Array(4).fill({
        event: "catalog response invalid",
        lookup: "details",
        part: "external_ids",
      }),
      { event: "catalog request failed", status: 503 },
    ],
  );
});

test("title lists and search store the Wikidata item without asking Wikidata, and the title page then looks the ID up", async () => {
  const other = await person("other");
  await friend(viewer, other);
  // A title stored before Wikidata items were, whose details lists refresh.
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release,fetched_at)
    VALUES('movie:911','movie',911,'Listed 911',$1,now()-interval '2 days')`,
    [{ theatrical: ["2026-12-01"], digital: [] }],
  );
  for (const user of [viewer, other])
    await updateTitleActivity(user, "movie:911", "want_to_watch", true);
  catalog = { "/movie/911": movie(911, "Q911") };
  items = { Q911: { body: statements(statement("m/listed")) } };

  const together = await loadScreen(viewer, "/watch-together?with=other");
  if (together.kind !== "watch-together" || "mode" in together)
    throw new Error("Expected Watch together");
  assert.deepEqual(
    together.titles.map((title) => title.id),
    ["movie:911"],
  );
  assert.equal(detailRequests.length, 1, "the list refreshed the details");
  assert.deepEqual(await stored("movie:911"), {
    wikidata_id: "Q911",
    rotten_tomatoes_id: null,
    minutes: null,
  });
  results = [
    { id: 911, media_type: "movie", title: "Listed 911" },
    { id: 912, media_type: "movie", title: "Searched 912" },
  ];
  const found = await findTitles("listed", "viewer");
  assert.equal(found.length, 2);
  for (const title of [...together.titles, ...found])
    assert.equal("rotten_tomatoes_id" in title, false, title.id);
  assert.equal(wikidataRequests.length, 0, "lists never ask Wikidata");

  assert.equal(await link("movie:911"), "m/listed");
  assert.equal(
    detailRequests.filter((path) => path.startsWith("/movie/911?")).length,
    1,
    "the page's details were current",
  );
  assert.deepEqual(
    wikidataRequests.map((request) => request.path),
    [lookup("Q911")],
  );
});

test("a test catalog without the Wikidata test server never reaches Wikidata", async (t) => {
  const printed = captureFailures(t);
  catalog = { "/movie/921": movie(921, "Q921") };
  const looked = await databaseTime();
  const testURL = process.env.SCREENR_TEST_WIKIDATA_URL;
  delete process.env.SCREENR_TEST_WIKIDATA_URL;
  try {
    assert.equal(await link("movie:921"), null);
  } finally {
    process.env.SCREENR_TEST_WIKIDATA_URL = testURL;
  }
  assert.deepEqual(failureEvents(printed), ["wikidata request failed"]);
  assert.equal((await stored("movie:921", looked)).minutes, "5");
});
