import { test, before, beforeEach, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  db,
  cookieFor,
  captureFailures,
  assertNotLogged,
  databaseTime,
  useDatabase,
} from "./social-fixture";
import { hang } from "./process-waits";
import { catalogClock } from "./catalog-clock";

const { agreeToTerms } = await import("../../src/server/terms");
const { initialScreen, loadScreen } = await import("../../src/server/screens");
const { GET, POST } = await import("../../src/app/api/screenr/[action]/route");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const {
  getTitle,
  getTitleAvailability,
  getTitleReleases,
  getTitleTrailer,
  searchTitles,
} = await import("../../src/server/catalog");

const official = {
  site: "YouTube",
  type: "Trailer",
  key: "Abcdef_1234",
  name: "Official trailer",
  official: true,
};
let videos: unknown;
let status = 200;
let slow = false;
// Title details and search respond separately so each can fail on its own.
// `text` replaces the JSON body, and `reset` drops the connection unanswered.
type Reply = {
  status: number;
  slow: boolean;
  body: unknown;
  delay: number;
  text?: string;
  reset?: boolean;
};
let details: Reply;
let search: Reply;
let providerRequests = 0;
let requests: { path: string; authorization?: string }[] = [];
// While a test holds replies, each response waits for what `held` returns.
let held: ((response: ServerResponse) => Promise<unknown>) | undefined;
const catalog = createServer((request, response) => {
  const release = held?.(response);
  const path = request.url!;
  const reply = (
    code: number,
    body: unknown,
    wait = 0,
    text = JSON.stringify(body),
  ) => {
    const answer = () =>
      setTimeout(() => {
        response.writeHead(code, { "Content-Type": "application/json" });
        response.end(text);
      }, wait);
    if (release) void release.then(answer);
    else answer();
  };
  const send = ({ status, slow, body, delay, text, reset }: Reply) => {
    if (reset) response.destroy();
    else if (!slow) reply(status, body, delay, text);
  };
  if (path.endsWith("/watch/providers")) {
    providerRequests++;
    reply(200, { id: Number(path.split("/")[2]), results: {} });
    return;
  }
  requests.push({ path, authorization: request.headers.authorization });
  // Movie details ask for their release dates in the same request, and TV
  // details for their content ratings.
  if (/^\/(movie|tv)\/\d+(\?|$)/.test(path)) return send(details);
  if (path.startsWith("/search/multi?")) return send(search);
  if (slow) return; // Unanswered until the test's clock times it out.
  reply(status, videos);
});

useDatabase();
before(async () => {
  await new Promise<void>((resolve) => catalog.listen(0, "127.0.0.1", resolve));
  process.env.SCREENR_TEST_TMDB_URL = `http://127.0.0.1:${(catalog.address() as AddressInfo).port}`;
  process.env.TMDB_READ_TOKEN = "catalog-test-token";
});
// The fields of the failure lines a test captured with captureFailures(t),
// without their stacks. Any other captured line, such as Better Auth's own,
// fails to parse, so no test leaves one unasserted.
const failureLines = (printed: string[]) =>
  printed.map((line) => {
    const { stack, ...fields } = JSON.parse(line);
    return fields;
  });
// A TMDB answer without the shape Screenr reads logs the lookup it answered.
const invalidAnswer = (lookup: string, error = "AppError") => ({
  event: "catalog response invalid",
  lookup,
  error,
});
// A failed TMDB request logs its status, or the error of one never answered.
const transient = "catalog request failed";
const outage = { event: transient, status: 503 };
const timedOut = {
  event: transient,
  error: "DOMException",
  name: "TimeoutError",
};
// Movie details carry their release dates, and TV details their content
// ratings; both carry their external IDs. Unless a test reads them, TMDB
// lists none, a valid answer, so storing the details logs nothing.
const releaseDates = { results: [] };
const contentRatings = { results: [] };
const externalIds = { wikidata_id: null };
// Each test runs the catalog's request timeouts on a clock that only it
// moves, so load that holds a fake reply never times out a request whose
// answer the test expects (#851).
let clock: ReturnType<typeof catalogClock>;
beforeEach(async (t) => {
  videos = { results: [official] };
  status = 200;
  slow = false;
  details = {
    status: 200,
    slow: false,
    body: {
      id: 42,
      title: "Renamed Movie",
      name: "Renamed Show",
      release_dates: releaseDates,
      content_ratings: contentRatings,
      external_ids: externalIds,
    },
    delay: 0,
  };
  search = { status: 200, slow: false, body: { results: [] }, delay: 0 };
  providerRequests = 0;
  requests = [];
  await db.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
    VALUES('viewer','Viewer','viewer@example.test',true,now(),now())`);
  await db.query(
    "INSERT INTO profile(user_id,username,display_name) VALUES('viewer','viewer','Viewer')",
  );
  await agreeToTerms("viewer");
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name) VALUES
    ('movie:42','movie',42,'Test Movie'), ('tv:42','tv',42,'Test Show')`);
  await db.query(`INSERT INTO conversation(id,owner_id,title_id)
    VALUES('00000000-0000-4000-8000-000000000006','viewer','movie:42');
    INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type,active)
    VALUES('00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000006','viewer','movie:42','recommended',true)`);
  clock = catalogClock(t as TestContext);
});
after(async () => {
  catalog.closeAllConnections();
  await new Promise<void>((resolve) => catalog.close(() => resolve()));
});

async function screen(kind = "movie") {
  const result = await loadScreen("viewer", `/titles/${kind}/42`);
  assert.equal(result.kind, "title");
  if (result.kind !== "title") throw new Error("Expected a title screen");
  return result;
}

for (const kind of ["movie", "tv"]) {
  test(`${kind} title screens prefer a valid official YouTube trailer and cache it`, async () => {
    videos = {
      results: [
        { ...official, official: false, key: "Unofficial1" },
        { ...official, type: "Teaser", key: "Teaser_1234" },
        { ...official, site: "Vimeo" },
        { ...official, key: "bad?autoplay=1" },
        official,
      ],
    };
    const result = await screen(kind);
    assert.deepEqual(result.trailer, {
      key: official.key,
      name: official.name,
    });
    assert.equal(
      result.title.name,
      kind === "movie" ? "Test Movie" : "Test Show",
    );
    if (kind === "movie") assert.equal(result.conversations.length, 1);
    assert.deepEqual(requests, [
      {
        path: `/${kind}/42/videos`,
        authorization: "Bearer catalog-test-token",
      },
    ]);
    videos = { results: [] };
    assert.deepEqual((await screen(kind)).trailer, result.trailer);
    assert.equal(requests.length, 1);
  });
}

test("uses an unofficial trailer when there is no valid official trailer", async () => {
  videos = { results: [{ ...official, official: false }] };
  assert.deepEqual((await screen()).trailer, {
    key: official.key,
    name: official.name,
  });
});

for (const unavailable of [
  null,
  {},
  { results: null },
  { results: [] },
  {
    results: [
      null,
      false,
      "video",
      {},
      { ...official, type: "Clip" },
      { ...official, site: "Vimeo" },
      { ...official, key: "https://evil.example/video" },
      { ...official, key: 123 },
      { ...official, name: " " },
    ],
  },
]) {
  test(`unavailable or invalid metadata does not remove title details or conversations: ${JSON.stringify(unavailable)}`, async (t) => {
    const printed = captureFailures(t);
    videos = unavailable;
    const result = await screen();
    assert.equal(result.trailer, null);
    assert.equal(result.title.name, "Test Movie");
    assert.equal(result.conversations.length, 1);
    // A video list with no usable trailer is a valid answer.
    assert.deepEqual(
      failureLines(printed),
      Array.isArray(unavailable?.results)
        ? []
        : [invalidAnswer("videos", "Error")],
    );
  });
}

test("caches an absent trailer and refreshes expired public metadata", async () => {
  videos = { results: [] };
  assert.equal((await screen()).trailer, null);
  videos = { results: [official] };
  assert.equal((await screen()).trailer, null);
  assert.equal(requests.length, 1);
  await db.query(
    "UPDATE title_trailer SET expires_at=now()-interval '1 second'",
  );
  assert.deepEqual((await screen()).trailer, {
    key: official.key,
    name: official.name,
  });
  assert.equal(requests.length, 2);
});

// An unconfigured catalog sends no request, so it logs nothing.
for (const [failure, logged] of [
  ["http", [outage]],
  ["timeout", [timedOut]],
  ["configuration", []],
] as const) {
  test(`a trailer ${failure} failure preserves the title and conversations`, async (t) => {
    const printed = captureFailures(t);
    status = failure === "http" ? 503 : 200;
    slow = failure === "timeout";
    const testURL = process.env.SCREENR_TEST_TMDB_URL;
    if (failure === "configuration") {
      delete process.env.SCREENR_TEST_TMDB_URL;
      delete process.env.TMDB_READ_TOKEN;
    }
    try {
      const reading = screen();
      if (failure === "timeout") {
        // Once the viewing options are stored and TMDB has the trailer
        // request, it times out when its two seconds pass.
        await clock.until(
          async () =>
            requests.some(({ path }) => path === "/movie/42/videos") &&
            (
              await db.query(
                "SELECT 1 FROM title_availability WHERE title_id='movie:42'",
              )
            ).rowCount === 1,
          "the trailer request",
        );
        assert.deepEqual(
          clock.requests.find(({ path }) => path === "/movie/42/videos"),
          { path: "/movie/42/videos", timeout: 2000, started: 0 },
        );
        clock.advanceTo(2000);
      }
      const result = await reading;
      assert.equal(result.trailer, null);
      assert.equal(result.title.name, "Test Movie");
      assert.equal(result.conversations.length, 1);
      const count = requests.length;
      await screen();
      assert.equal(
        requests.length,
        count,
        "failed requests must not repeat on each page refresh",
      );
      assert.deepEqual(failureLines(printed), logged);
    } finally {
      process.env.SCREENR_TEST_TMDB_URL = testURL;
      process.env.TMDB_READ_TOKEN = "catalog-test-token";
    }
  });
}

const detailPath = (id: string) => {
  const [kind, tmdbId] = id.split(":");
  return `/${kind}/${tmdbId}?append_to_response=${kind === "movie" ? "release_dates" : "content_ratings"},external_ids`;
};
const detailRequests = (kind = "movie") =>
  requests.filter((request) => request.path === detailPath(`${kind}:42`))
    .length;

// Each kind's failed refresh logs once, except TMDB's 404 for a title it no
// longer has.
for (const [failure, logged] of [
  ["http", [outage, outage]],
  ["timeout", [timedOut, timedOut]],
  ["not found", []],
  ["invalid", [invalidAnswer("details"), invalidAnswer("details")]],
  ["mismatched ID", [invalidAnswer("details"), invalidAnswer("details")]],
] as const) {
  test(`a stale stored title renders during a TMDB ${failure} failure and backs off`, async (t) => {
    const printed = captureFailures(t);
    // A timed-out refresh runs alone: each page is first read while current,
    // which caches its trailer and viewing options, so moving the clock past
    // the details request's timeout cuts off nothing else.
    if (failure === "timeout")
      for (const kind of ["movie", "tv"]) await screen(kind);
    await db.query("UPDATE title SET fetched_at=now()-interval '2 days'");
    details.status =
      failure === "http" ? 503 : failure === "not found" ? 404 : 200;
    details.slow = failure === "timeout";
    if (failure === "invalid") details.body = { id: 42 };
    if (failure === "mismatched ID")
      details.body = { id: 43, title: "Other Movie", name: "Other Show" };
    for (const kind of ["movie", "tv"]) {
      const reading = screen(kind);
      if (failure === "timeout") {
        // Once TMDB has the details request, it times out when its two
        // seconds pass.
        await clock.until(
          () => detailRequests(kind) === 1,
          "the details request",
        );
        const started = kind === "movie" ? 0 : 2000;
        assert.deepEqual(clock.requests.at(-1), {
          path: `/${kind}/42`,
          timeout: 2000,
          started,
        });
        clock.advanceTo(started + 2000);
      }
      const result = await reading;
      assert.equal(
        result.title.name,
        kind === "movie" ? "Test Movie" : "Test Show",
      );
      assert.deepEqual(Object.keys(result.title).sort(), [
        "id",
        "kind",
        "name",
        "overview",
        "poster_path",
        "release_date",
      ]);
      assert.equal(result.conversations.length, kind === "movie" ? 1 : 0);
      assert.equal(result.trailer?.key, official.key);
      assert.equal(detailRequests(kind), 1);
      await screen(kind);
      assert.equal(
        detailRequests(kind),
        1,
        "failed refreshes must not repeat on each page refresh",
      );
    }
    assert.deepEqual(
      (await db.query("SELECT id FROM title ORDER BY id")).rows,
      [{ id: "movie:42" }, { id: "tv:42" }],
    );
    assert.deepEqual(failureLines(printed), logged);
  });
}

test("a failed title refresh retries after its delay and recovers fresh details", async (t) => {
  const printed = captureFailures(t);
  await db.query("UPDATE title SET fetched_at=now()-interval '2 days'");
  details.status = 503;
  assert.equal((await screen()).title.name, "Test Movie");
  await db.query("UPDATE title SET retry_after=now()-interval '1 second'");
  details.status = 200;
  assert.equal((await screen()).title.name, "Renamed Movie");
  assert.equal(detailRequests(), 2);
  assert.equal((await screen()).title.name, "Renamed Movie");
  assert.equal(detailRequests(), 2);
  assert.deepEqual(failureLines(printed), [outage]);
});

const unavailable = {
  status: 502,
  message: "The movie catalog is temporarily unavailable. Please try again.",
};
const invalidTitle = {
  status: 502,
  message: "The catalog returned an invalid title.",
};
const invalidResults = {
  status: 502,
  message: "The catalog returned invalid search results.",
};
// The TMDB paths the test requested. A title page answers only once its
// lookups finish (#469), so none arrives during a later test.
const lookups = () => requests.map((request) => request.path);
const storedTitle = async (id: string) =>
  (
    await db.query(
      "SELECT id,kind,tmdb_id,name,overview,poster_path,release_date FROM title WHERE id=$1",
      [id],
    )
  ).rows[0];

test("a title missing from storage still needs the catalog", async (t) => {
  const printed = captureFailures(t);
  details.status = 404;
  await assert.rejects(loadScreen("viewer", "/titles/movie/43"), {
    status: 404,
    message: "Title not found.",
  });
  details.status = 503;
  await assert.rejects(loadScreen("viewer", "/titles/movie/43"), unavailable);
  // Only the outage logs; TMDB's 404 is an answer.
  assert.deepEqual(failureLines(printed), [outage]);
});

// Every TMDB failure except a 404 means the catalog is unavailable. Each
// logs its TMDB status or error class; a rejected token is a configuration
// failure, and the rest may pass on their own.
const rejected = "catalog token rejected";
const failures: Record<
  string,
  [Partial<Reply>, { event: string; status?: number; error?: string }]
> = {
  "server error": [{ status: 500 }, { event: transient, status: 500 }],
  outage: [{ status: 503 }, { event: transient, status: 503 }],
  "rate limit": [{ status: 429 }, { event: transient, status: 429 }],
  "rejected token": [{ status: 401 }, { event: rejected, status: 401 }],
  "suspended token": [{ status: 403 }, { event: rejected, status: 403 }],
  "malformed JSON": [
    { text: "{not json" },
    { event: transient, error: "SyntaxError" },
  ],
  "dropped connection": [
    { reset: true },
    { event: transient, error: "TypeError" },
  ],
};
for (const [failure, [reply, logged]] of Object.entries(failures)) {
  test(`a TMDB ${failure} makes a cold title and search unavailable and logs each failure`, async (t) => {
    const printed = captureFailures(t);
    Object.assign(details, reply);
    Object.assign(search, reply);
    await assert.rejects(getTitle("movie:43"), unavailable);
    await assert.rejects(searchTitles("night"), unavailable);
    assert.deepEqual(lookups(), [
      detailPath("movie:43"),
      "/search/multi?query=night&include_adult=false",
    ]);
    assert.equal(await storedTitle("movie:43"), undefined);
    const expected = { status: undefined, error: undefined, ...logged };
    assert.deepEqual(
      failureLines(printed).map(({ event, status, error }) => ({
        event,
        status,
        error,
      })),
      [expected, expected],
    );
  });
}

test("a rejected TMDB token logs one failure for each request, with its status", async (t) => {
  const printed = captureFailures(t);
  const cookie = await cookieFor("viewer");
  const get = (action: string, query: Record<string, string>) =>
    GET(
      new Request(
        `http://localhost:3000/api/screenr/${action}?${new URLSearchParams(query)}`,
        { headers: { Cookie: cookie } },
      ),
      { params: Promise.resolve({ action }) },
    );
  details.status = search.status = status = 401;
  const searched = await get("search", { q: "night" });
  assert.equal(searched.status, 502);
  // A stale title's details and trailer lookups both fail, and its stored
  // details still render.
  await db.query("UPDATE title SET fetched_at=now()-interval '2 days'");
  const page = await get("screen", { path: "/titles/movie/42" });
  assert.equal(page.status, 200);
  assert.ok(requests.some(({ path }) => path === detailPath("movie:42")));
  assert.ok(requests.some(({ path }) => path === "/movie/42/videos"));
  // A server-rendered page counts as one request too.
  assert.equal((await initialScreen("viewer", "/titles/tv/42")).status, 200);
  assert.ok(requests.some(({ path }) => path === "/tv/42/videos"));
  // A cold title fails only once its trailer and availability requests
  // finish (#469), so they print nothing after this test ends. The title they
  // would be stored under never was.
  const cold = await get("screen", { path: "/titles/movie/43" });
  assert.equal(cold.status, 502);
  assert.equal(providerRequests, 3);
  const requestId = (response: Response) =>
    response.headers.get("Screenr-Request-Id");
  assert.deepEqual(failureLines(printed), [
    { event: rejected, requestId: requestId(searched), status: 401 },
    { event: rejected, requestId: requestId(page), status: 401 },
    { event: rejected, status: 401 },
    { event: rejected, requestId: requestId(cold), status: 401 },
  ]);
});

test("invalid TMDB answers log one failure for each request, without their values", async (t) => {
  const printed = captureFailures(t);
  const cookie = await cookieFor("viewer");
  const get = (action: string, query: Record<string, string>) =>
    GET(
      new Request(
        `http://localhost:3000/api/screenr/${action}?${new URLSearchParams(query)}`,
        { headers: { Cookie: cookie } },
      ),
      { params: Promise.resolve({ action }) },
    );
  search.body = {
    results: [{ media_type: "tv", id: 44, title: "Private Search Result" }],
  };
  const searched = await get("search", { q: "night" });
  assert.equal(searched.status, 502);
  // A stale title's details and trailer answers are both invalid, and its
  // stored details still render.
  await db.query("UPDATE title SET fetched_at=now()-interval '2 days'");
  details.body = { id: 42, overview: "Private Overview" };
  videos = { results: "Private Trailer" };
  const page = await get("screen", { path: "/titles/movie/42" });
  assert.equal(page.status, 200);
  assert.ok(requests.some(({ path }) => path === detailPath("movie:42")));
  assert.ok(requests.some(({ path }) => path === "/movie/42/videos"));
  const requestId = (response: Response) =>
    response.headers.get("Screenr-Request-Id");
  const [found, shown, ...rest] = failureLines(printed);
  assert.deepEqual(found, {
    ...invalidAnswer("search"),
    requestId: requestId(searched),
  });
  // Details and trailer load in parallel, so either may log first.
  assert.deepEqual(
    shown,
    shown?.lookup === "videos"
      ? { ...invalidAnswer("videos", "Error"), requestId: requestId(page) }
      : { ...invalidAnswer("details"), requestId: requestId(page) },
  );
  assert.deepEqual(rest, []);
  assertNotLogged(printed, [
    "Private Search Result",
    "Private Overview",
    "Private Trailer",
  ]);
});

test("movie details without usable release dates are stored and log one failure for each request, without their values", async (t) => {
  const printed = captureFailures(t);
  const cookie = await cookieFor("viewer");
  const page = async () => {
    const response = await GET(
      new Request(
        `http://localhost:3000/api/screenr/screen?${new URLSearchParams({ path: "/titles/movie/42" })}`,
        { headers: { Cookie: cookie } },
      ),
      { params: Promise.resolve({ action: "screen" }) },
    );
    assert.equal(response.status, 200);
    return response.headers.get("Screenr-Request-Id");
  };
  const dates = { theatrical: ["2026-11-06"], digital: [] };
  await db.query(
    "UPDATE title SET release=$1, fetched_at=now()-interval '2 days' WHERE id='movie:42'",
    [JSON.stringify(dates)],
  );
  const requestIds = [];
  // A release_dates without its results list, then a US entry without its
  // own release_dates list.
  for (const [name, release_dates] of [
    ["Renamed Movie", { results: "Private Release Dates" }],
    [
      "Renamed Again",
      { results: [{ iso_3166_1: "US", release_dates: "Private US Dates" }] },
    ],
  ] as const) {
    details.body = {
      id: 42,
      title: name,
      overview: "Private Overview",
      release_dates,
      external_ids: externalIds,
    };
    await db.query("UPDATE title SET retry_after=now()-interval '1 second'");
    const requested = await databaseTime();
    requestIds.push(await page());
    // The details are stored, but the last dates stay, fetched_at doesn't
    // move, and the refresh waits five minutes after the store, which came
    // between `requested` and this read.
    assert.deepEqual(
      (
        await db.query(
          `SELECT name, release, fetched_at<now()-interval '1 day' AS stale,
            retry_after BETWEEN $1::timestamptz+interval '5 minutes'
              AND now()+interval '5 minutes' AS waiting
          FROM title WHERE id='movie:42'`,
          [requested],
        )
      ).rows,
      [{ name, release: dates, stale: true, waiting: true }],
    );
  }
  assert.deepEqual(
    failureLines(printed),
    requestIds.map((requestId) => ({
      event: "catalog response invalid",
      requestId,
      lookup: "details",
      part: "release_dates",
    })),
  );
  assertNotLogged(printed, [
    "Private Release Dates",
    "Private US Dates",
    "Private Overview",
  ]);
});

for (const [cache, table, read] of [
  ["title", "title", () => getTitleReleases(["movie:42"])],
  ["trailer", "title_trailer", () => getTitleTrailer("movie:42")],
  [
    "availability",
    "title_availability",
    () => getTitleAvailability("movie:42"),
  ],
] as const) {
  test(`an unreadable ${cache} cache logs its database error`, async (t) => {
    const printed = captureFailures(t);
    await db.query(`ALTER TABLE ${table} RENAME TO ${table}_hidden`);
    try {
      await read();
    } finally {
      await db.query(`ALTER TABLE ${table}_hidden RENAME TO ${table}`);
    }
    assert.deepEqual(failureLines(printed), [
      {
        event: "catalog cache failed",
        cache,
        error: "DatabaseError",
        code: "42P01",
      },
    ]);
    assert.deepEqual(requests, [], "No TMDB request was made");
  });
}

test("an unconfigured catalog makes a cold title and search unavailable", async () => {
  const testURL = process.env.SCREENR_TEST_TMDB_URL;
  delete process.env.SCREENR_TEST_TMDB_URL;
  delete process.env.TMDB_READ_TOKEN;
  try {
    const unconfigured = {
      status: 503,
      message: "The movie catalog is not configured yet.",
    };
    await assert.rejects(getTitle("movie:43"), unconfigured);
    await assert.rejects(searchTitles("night"), unconfigured);
    assert.deepEqual(lookups(), []);
  } finally {
    process.env.SCREENR_TEST_TMDB_URL = testURL;
    process.env.TMDB_READ_TOKEN = "catalog-test-token";
  }
});

for (const [kind, body] of [
  ["movie", null],
  ["movie", []],
  ["movie", { title: "Missing ID" }],
  ["movie", { id: 0, title: "Zero ID" }],
  ["movie", { id: -43, title: "Negative ID" }],
  ["movie", { id: 4.3, title: "Fractional ID" }],
  ["movie", { id: "43", title: "Text ID" }],
  ["movie", { id: 2 ** 53, title: "Unsafe ID" }],
  ["movie", { id: 43 }],
  ["movie", { id: 43, title: "" }],
  ["movie", { id: 43, title: 43 }],
  ["movie", { id: 43, name: "Show name only" }],
  ["tv", { id: 43, title: "Movie title only" }],
] as const) {
  test(`a cold ${kind} rejects and logs invalid TMDB details: ${JSON.stringify(body)}`, async (t) => {
    const printed = captureFailures(t);
    details.body = body;
    await assert.rejects(getTitle(`${kind}:43`), invalidTitle);
    assert.equal(await storedTitle(`${kind}:43`), undefined);
    assert.deepEqual(failureLines(printed), [invalidAnswer("details")]);
  });
}

test("cold title details for another TMDB ID store and update nothing", async (t) => {
  const printed = captureFailures(t);
  const titles = async () =>
    (await db.query("SELECT * FROM title ORDER BY id")).rows;
  const existing = await titles();
  details.body = { id: 42, title: "Other Movie", name: "Other Show" };
  for (const kind of ["movie", "tv"])
    await assert.rejects(getTitle(`${kind}:43`), invalidTitle);
  assert.deepEqual(await titles(), existing);
  assert.deepEqual(failureLines(printed), [
    invalidAnswer("details"),
    invalidAnswer("details"),
  ]);
});

// Clients identify a title by its ID, so a title carries no TMDB number;
// only the stored row keeps it.
test("cold title details keep each kind's fields and only text values", async () => {
  details.body = {
    id: 43,
    title: "Cold Movie",
    name: "Not the movie title",
    overview: 7,
    release_date: 2024,
    first_air_date: "2001-01-01",
    release_dates: releaseDates,
    external_ids: externalIds,
  };
  const movie = {
    id: "movie:43",
    kind: "movie",
    name: "Cold Movie",
    overview: "",
    poster_path: null,
    release_date: "",
  };
  assert.deepEqual(await getTitle("movie:43"), movie);
  assert.deepEqual(await storedTitle("movie:43"), { ...movie, tmdb_id: 43 });
  details.body = {
    id: 43,
    name: "Cold Show",
    title: "Not the show name",
    overview: "Plot",
    first_air_date: "2024-05-01",
    release_date: "1999-01-01",
    poster_path: "/show.jpg",
    content_ratings: contentRatings,
    external_ids: externalIds,
  };
  const show = {
    id: "tv:43",
    kind: "tv",
    name: "Cold Show",
    overview: "Plot",
    poster_path: "/show.jpg",
    release_date: "2024-05-01",
  };
  assert.deepEqual(await getTitle("tv:43"), show);
  assert.deepEqual(await storedTitle("tv:43"), { ...show, tmdb_id: 43 });
});

test("cold title details keep only a single-segment TMDB poster path", async () => {
  const posters: [unknown, string | null][] = [
    ["/Poster-1_a.jpg", "/Poster-1_a.jpg"],
    ["https://evil.example/poster.jpg", null],
    ["//evil.example/poster.jpg", null],
    ["/../poster.jpg", null],
    ["/w500/poster.jpg", null],
    ["/poster.jpg?size=original", null],
    ["/poster.jpg\n/evil.jpg", null],
    ["poster.jpg", null],
    ["/", null],
    [43, null],
  ];
  for (const [index, [poster_path, expected]] of posters.entries()) {
    const id = 100 + index;
    details.body = {
      id,
      title: "Poster",
      poster_path,
      release_dates: releaseDates,
      external_ids: externalIds,
    };
    assert.equal(
      (await getTitle(`movie:${id}`)).poster_path,
      expected,
      JSON.stringify(poster_path),
    );
    assert.equal((await storedTitle(`movie:${id}`)).poster_path, expected);
  }
});

test("search skips queries under two characters and rejects ones over 120", async () => {
  for (const query of ["", " ", "a", " a ", "\ta\n"])
    assert.deepEqual(await searchTitles(query), []);
  await assert.rejects(searchTitles("a".repeat(121)), {
    status: 400,
    message: "Use a shorter search.",
  });
  assert.deepEqual(lookups(), []);
  for (const query of ["ab", "a".repeat(120), "Tom & Jerry"])
    assert.deepEqual(await searchTitles(query), []);
  assert.deepEqual(lookups(), [
    "/search/multi?query=ab&include_adult=false",
    `/search/multi?query=${"a".repeat(120)}&include_adult=false`,
    "/search/multi?query=Tom%20%26%20Jerry&include_adult=false",
  ]);
});

test("search keeps valid movie and TV results and drops other media", async () => {
  search.body = {
    results: [
      { media_type: "person", id: 7, name: "An Actor" },
      {
        media_type: "movie",
        id: 43,
        title: "Found Movie",
        overview: "Plot",
        poster_path: "/movie.jpg",
        release_date: "2024-01-02",
        vote_average: 6.4,
        vote_count: 120,
      },
      { media_type: "collection", id: 8, name: "A Collection" },
      { id: 9, title: "No media type" },
      null,
      "movie",
      {
        media_type: "tv",
        id: 44,
        name: "Found Show",
        poster_path: "https://evil.example/show.jpg",
        first_air_date: "2023-03-04",
      },
    ],
  };
  assert.deepEqual(await searchTitles("found"), [
    {
      id: "movie:43",
      kind: "movie",
      name: "Found Movie",
      overview: "Plot",
      poster_path: "/movie.jpg",
      release_date: "2024-01-02",
      vote_average: 6.4,
      vote_count: 120,
    },
    {
      id: "tv:44",
      kind: "tv",
      name: "Found Show",
      overview: "",
      poster_path: null,
      release_date: "2023-03-04",
      vote_average: null,
      vote_count: null,
    },
  ]);
});

for (const body of [
  null,
  [],
  {},
  { results: null },
  { results: {} },
  { results: "movie" },
]) {
  test(`search rejects and logs invalid TMDB results: ${JSON.stringify(body)}`, async (t) => {
    const printed = captureFailures(t);
    search.body = body;
    await assert.rejects(searchTitles("night"), invalidResults);
    assert.deepEqual(failureLines(printed), [invalidAnswer("search")]);
  });
}

test("search rejects and logs an invalid movie or TV result", async (t) => {
  const printed = captureFailures(t);
  for (const result of [
    { media_type: "movie", id: 0, title: "Zero ID" },
    { media_type: "tv", id: 44, title: "Movie title only" },
  ]) {
    search.body = {
      results: [{ media_type: "movie", id: 43, title: "Valid" }, result],
    };
    await assert.rejects(searchTitles("night"), invalidTitle);
  }
  assert.deepEqual(failureLines(printed), [
    invalidAnswer("search"),
    invalidAnswer("search"),
  ]);
});

test("the search API returns catalog errors with their statuses", async (t) => {
  const printed = captureFailures(t);
  const cookie = await cookieFor("viewer");
  const find = async (q: string) => {
    const response = await GET(
      new Request(
        `http://localhost:3000/api/screenr/search?${new URLSearchParams({ q })}`,
        { headers: { Cookie: cookie } },
      ),
      { params: Promise.resolve({ action: "search" }) },
    );
    return { status: response.status, body: await response.json() };
  };
  assert.deepEqual(await find("a"), { status: 200, body: [] });
  assert.deepEqual(await find("a".repeat(121)), {
    status: 400,
    body: { error: "Use a shorter search." },
  });
  search.status = 503;
  assert.deepEqual(await find("night"), {
    status: 502,
    body: { error: unavailable.message },
  });
  search.status = 200;
  search.body = null;
  assert.deepEqual(await find("night"), {
    status: 502,
    body: { error: invalidResults.message },
  });
  // Only the outage and the invalid results log.
  assert.deepEqual(
    failureLines(printed).map(({ requestId, ...fields }) => fields),
    [outage, invalidAnswer("search")],
  );
});

// Holds every catalog reply until `count` requests are open at once, and
// resolves whether they were. Requests made one after another never are:
// each waits for a reply that only the next one's arrival would send. Then
// the bound sends the replies so the page can finish, and the test fails on
// the result. The hold ends with the test. The bound only ends a hang: on a
// loaded machine, one catalog request has reached the server well after
// another started (#624).
function holdReplies(t: TestContext, count: number) {
  const open = new Set<ServerResponse>();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const bound = setTimeout(() => resolve(false), hang);
  held = (response) => {
    open.add(response);
    response.on("close", () => open.delete(response));
    if (open.size === count) resolve(true);
    return promise;
  };
  void promise.then(() => {
    held = undefined;
    clearTimeout(bound);
  });
  t.after(() => resolve(false));
  return promise;
}

test("a cold title page requests details, trailer, and availability together", async (t) => {
  // The catalog's request timeouts run on the test's clock, so no held
  // request times out, however slow the machine, and only the hold's bound
  // ends the wait.
  const together = holdReplies(t, 3);
  details.delay = 300; // Optional metadata arrives before the title is stored.
  details.body = {
    id: 43,
    title: "Cold Movie",
    release_dates: releaseDates,
    external_ids: externalIds,
  };
  const [result, met] = await Promise.all([
    loadScreen("viewer", "/titles/movie/43"),
    together,
  ]);
  assert.ok(
    met,
    "Expected the details, trailer, and availability requests to be open at once",
  );
  if (result.kind !== "title") throw new Error("Expected a title screen");
  assert.equal(result.title.name, "Cold Movie");
  assert.equal(result.trailer?.key, official.key);
  assert.equal(result.availability.status, "ok");
  const count = requests.length + providerRequests;
  await loadScreen("viewer", "/titles/movie/43");
  assert.equal(requests.length + providerRequests, count);
});

test("a member's pages of titles never stored past a burst of 10 get 429 before any catalog request", async (t) => {
  // Date.now reads the catalog clock, which stands still unless the test
  // moves it.
  // Other tests' cold pages leave the viewer's bucket part spent, and this
  // one leaves it empty.
  refillRequestLimits();
  t.after(refillRequestLimits);
  await db.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
    VALUES('other','Other','other@example.test',true,now(),now())`);
  await db.query(
    "INSERT INTO profile(user_id,username,display_name) VALUES('other','other','Other')",
  );
  await agreeToTerms("other");
  const viewer = await cookieFor("viewer");
  const page = async (path: string, cookie = viewer) =>
    GET(
      new Request(
        `http://localhost:3000/api/screenr/screen?${new URLSearchParams({ path })}`,
        { headers: { Cookie: cookie } },
      ),
      { params: Promise.resolve({ action: "screen" }) },
    );
  const sent = () => requests.length + providerRequests;
  // TMDB has no such title, so each read looks it up again.
  details.status = 404;
  for (let read = 1; read <= 10; read++)
    assert.equal((await page("/titles/movie/43")).status, 404, `read ${read}`);
  const before = sent();
  const tooMany = "Too many tries. Wait a moment, then try again.";
  const refused = await page("/titles/movie/43");
  assert.equal(refused.status, 429);
  assert.deepEqual(await refused.json(), { error: tooMany });
  assert.equal(refused.headers.get("Retry-After"), "2");
  // The web's first page load reads the same screen.
  assert.deepEqual(await initialScreen("viewer", "/titles/tv/43"), {
    data: null,
    error: tooMany,
    status: 429,
  });
  assert.equal(sent(), before, "No catalog request was sent");
  // A stored title's page, and another member's, take no token from her.
  assert.equal((await page("/titles/movie/42")).status, 200);
  assert.equal(
    (await page("/titles/movie/43", await cookieFor("other"))).status,
    404,
  );

  clock.advanceTo(1999);
  assert.equal((await page("/titles/movie/43")).status, 429);
  clock.advanceTo(2000);
  assert.equal((await page("/titles/movie/43")).status, 404);
});

test("actions and comments on a stored title skip the catalog after TMDB drops it", async () => {
  await db.query("UPDATE title SET fetched_at=now()-interval '2 days'");
  details.status = 404;
  const cookie = await cookieFor("viewer");
  const post = (action: string, data: unknown) =>
    POST(
      new Request(`http://localhost:3000/api/screenr/${action}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: cookie,
        },
        body: JSON.stringify(data),
      }),
      { params: Promise.resolve({ action }) },
    );
  const removed = await post("activity", {
    title: "movie:42",
    field: "recommended",
    value: false,
  });
  assert.equal(removed.status, 200);
  assert.equal(
    (
      await db.query(
        "SELECT active FROM feed_item WHERE owner_id='viewer' AND title_id='movie:42' AND item_type='recommended'",
      )
    ).rows[0].active,
    false,
  );
  const comment = await post("title-comment", {
    title: "movie:42",
    body: "Still here",
    spoiler: false,
  });
  assert.equal(comment.status, 200);
  assert.equal(detailRequests(), 0);
  const missing = await post("activity", {
    title: "movie:43",
    field: "want_to_watch",
    value: true,
  });
  assert.equal(missing.status, 404);
  assert.deepEqual(
    requests.map((request) => request.path),
    [detailPath("movie:43")],
  );
});
