import { test, beforeEach, after, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  useDatabase,
  db,
  person,
  captureFailures,
  failureEvents,
} from "./social-fixture";
import { failureRecord } from "../../scripts/failure-lines";
import { catalogClock } from "./catalog-clock";
const { loadScreen } = await import("../../src/server/screens");
const { addRecommendations } = await import("../../src/server/recommendations");
const { releaseCalendar } = await import("../../src/server/title-release");

// Trailers arrive with the details that title pages and lists already request
// (docs/title-catalog.md#title-trailers), and waiting For you cards carry the
// stored ones (docs/for-you.md#the-poster-plays-the-trailer--2026-12-26).
// tests/app/catalog.test.ts covers which of TMDB's videos is chosen, and a
// title page's own request for a title stored without one.
mock.method(releaseCalendar, "today", () => "2026-12-26");

const first = { key: "First_12345", name: "First trailer" };
const second = { key: "Second_1234", name: "Second trailer" };
const video = (trailer: { key: string; name: string }) => ({
  site: "YouTube",
  type: "Trailer",
  official: true,
  ...trailer,
});
const listing = (...trailers: { key: string; name: string }[]) => ({
  results: trailers.map(video),
});
function details(id: string, videos: unknown, name = `Title ${id}`) {
  const [kind, tmdbId] = id.split(":");
  return {
    id: Number(tmdbId),
    external_ids: { wikidata_id: null },
    credits: { cast: [], crew: [] },
    videos,
    ...(kind === "movie"
      ? {
          title: name,
          release_date: "2024-01-01",
          release_dates: { results: [] },
        }
      : {
          name,
          first_air_date: "2023-01-01",
          networks: [],
          seasons: [],
          content_ratings: { results: [] },
          created_by: [],
        }),
  };
}

// The fake catalog answers details from `catalog`, by path, or never while
// `slow`, and a title page's own trailer request with `videos`, or 503 without
// any. A missing entry answers 404. Every title is offered to rent, so it has
// current viewing options once a page or list reads it.
let catalog: Record<string, unknown>;
let videos: unknown;
let slow: boolean;
let requests: string[];
const server = createServer((request, response) => {
  const url = new URL(request.url!, "http://catalog");
  requests.push(request.url!);
  response.setHeader("Content-Type", "application/json");
  if (url.pathname.endsWith("/watch/providers")) {
    const rental = { provider_id: 2, provider_name: "Apple TV Store" };
    response.end(
      JSON.stringify({
        id: Number(url.pathname.split("/")[2]),
        results: { US: { rent: [rental] } },
      }),
    );
    return;
  }
  if (url.pathname.endsWith("/videos")) {
    if (videos) response.end(JSON.stringify(videos));
    else response.writeHead(503).end("{}");
    return;
  }
  if (slow) return; // Unanswered until the test's clock times it out.
  const body = catalog[url.pathname];
  if (body) response.end(JSON.stringify(body));
  else response.writeHead(404).end("{}");
});
useDatabase({
  setUp: async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    process.env.SCREENR_TEST_TMDB_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.TMDB_READ_TOKEN = "trailer-test-token";
  },
});
// Each test runs the catalog's deadlines on a clock that only it moves (#820).
let clock: ReturnType<typeof catalogClock>;
let viewer: string;
beforeEach(async (t) => {
  catalog = {};
  videos = undefined;
  slow = false;
  requests = [];
  viewer = await person("viewer");
  clock = catalogClock(t as TestContext);
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const path = (id: string) => `/${id.replace(":", "/")}`;
const detailsRequest = (id: string) =>
  `${path(id)}?append_to_response=${id.startsWith("movie") ? "release_dates" : "content_ratings"},external_ids,credits,videos`;
const providersRequest = (id: string) => `${path(id)}/watch/providers`;
const videosRequest = (id: string) => `${path(id)}/videos`;
// The requests that `read` makes, in order of path.
async function requested(read: () => Promise<unknown>) {
  requests = [];
  await read();
  return requests.sort();
}
async function titlePage(id: string) {
  const screen = await loadScreen(viewer, `/titles${path(id)}`);
  if (screen.kind !== "title") throw new Error("Expected a title screen");
  return screen;
}
async function waiting() {
  const screen = await loadScreen(viewer, "/search?tab=for-you");
  if (screen.kind !== "search") throw new Error("Expected Find a title");
  return screen.forYou.waiting;
}
const trailers = async () =>
  (await waiting()).map(({ title, trailer }) => [title.id, trailer]);
const recommend = (...ids: string[]) =>
  addRecommendations(
    viewer,
    ids.map((title) => ({ title })),
  );
// The title's details expire, and so does its trailer, as a day after both
// were stored.
async function expire(id: string) {
  await db.query(
    "UPDATE title SET fetched_at=now()-interval '2 days',retry_after=NULL WHERE id=$1",
    [id],
  );
  await expireTrailer(id);
}
const expireTrailer = (id: string) =>
  db.query(
    "UPDATE title_trailer SET expires_at=now()-interval '1 second' WHERE title_id=$1",
    [id],
  );

test("a title page's trailer arrives with its details, so the page never asks for it alone", async () => {
  for (const id of ["movie:901", "tv:902"]) {
    catalog[path(id)] = details(id, listing(first));
    assert.deepEqual(await requested(() => titlePage(id)), [
      providersRequest(id),
      detailsRequest(id),
    ]);
    assert.deepEqual((await titlePage(id)).trailer, first);

    // Both expire together, and one request replaces both.
    await expire(id);
    catalog[path(id)] = details(id, listing(second));
    assert.deepEqual(await requested(() => titlePage(id)), [
      detailsRequest(id),
    ]);
    assert.deepEqual((await titlePage(id)).trailer, second);

    // A title that lost its trailer loses its player.
    await expire(id);
    catalog[path(id)] = details(id, listing());
    assert.equal((await titlePage(id)).trailer, null);
    assert.deepEqual(await requested(() => titlePage(id)), []);
  }
});

test("a For you read brings stored trailers, adds no request to its daily ones, and never waits for a missing one", async () => {
  const ids = ["movie:903", "tv:904", "movie:905"];
  catalog = {
    [path(ids[0])]: details(ids[0], listing(first)),
    [path(ids[1])]: details(ids[1], listing()),
    [path(ids[2])]: details(ids[2], listing(first)),
  };
  await recommend(...ids);
  // The third was stored before its details brought a trailer.
  await db.query("DELETE FROM title_trailer WHERE title_id=$1", [ids[2]]);
  assert.deepEqual(
    await requested(async () =>
      assert.deepEqual(await trailers(), [
        [ids[0], first],
        [ids[1], null],
        [ids[2], null],
      ]),
    ),
    ids.map(providersRequest).sort(),
  );
  assert.deepEqual(await requested(trailers), []);

  // The daily refresh asks for each title's details alone, as before, and
  // the read it runs in keeps the last trailers.
  for (const id of ids) {
    await expire(id);
    catalog[path(id)] = details(id, listing(second));
  }
  assert.deepEqual(
    await requested(async () =>
      assert.deepEqual(await trailers(), [
        [ids[0], first],
        [ids[1], null],
        [ids[2], null],
      ]),
    ),
    ids.map(detailsRequest).sort(),
  );
  assert.deepEqual(
    await trailers(),
    ids.map((id) => [id, second]),
  );
  // A title page opened from the list then has nothing left to ask for.
  for (const id of ids)
    assert.deepEqual(
      await requested(async () =>
        assert.deepEqual((await titlePage(id)).trailer, second),
      ),
      [],
    );
});

test("details with missing or malformed videos keep the last trailer, fail nothing else, and are logged once without their values", async (t) => {
  const id = "movie:906";
  catalog[path(id)] = details(id, listing(first));
  await recommend(id);
  await waiting();
  const printed = captureFailures(t);
  const unusable = [undefined, null, [], {}, { results: "Private Video" }];
  for (const [index, answer] of unusable.entries()) {
    await expire(id);
    const name = `Renamed ${index}`;
    catalog[path(id)] = details(id, answer, name);
    assert.deepEqual(await requested(waiting), [detailsRequest(id)]);
    const [item] = await waiting();
    assert.equal(item.title.name, name);
    assert.deepEqual(item.trailer, first, name);
  }
  assert.deepEqual(
    printed.map((line) => failureRecord(line)),
    unusable.map(() => ({
      event: "catalog response invalid",
      lookup: "details",
      part: "videos",
    })),
  );
});

test("a title page asks for a trailer alone only when its details left no current one, and a failure keeps the last for five minutes", async (t) => {
  const id = "movie:907";
  catalog[path(id)] = details(id, listing(first));
  await titlePage(id);
  await expireTrailer(id);
  const printed = captureFailures(t);
  assert.deepEqual(
    await requested(async () =>
      assert.deepEqual((await titlePage(id)).trailer, first),
    ),
    [videosRequest(id)],
  );
  assert.deepEqual(await requested(() => titlePage(id)), []);
  const { rows } = await db.query(
    `SELECT expires_at BETWEEN now()+interval '4 minutes' AND now()+interval '5 minutes' AS waiting
    FROM title_trailer WHERE title_id=$1`,
    [id],
  );
  assert.deepEqual(rows, [{ waiting: true }]);

  videos = listing(second);
  await expireTrailer(id);
  assert.deepEqual((await titlePage(id)).trailer, second);
  assert.deepEqual(
    printed.map((line) => failureRecord(line)),
    [{ event: "catalog request failed", status: 503 }],
  );
});

test("a title page whose details use up its time shows the last trailer and asks for the next on its next read", async (t) => {
  const id = "movie:908";
  catalog[path(id)] = details(id, listing(first));
  await titlePage(id);
  await expire(id);
  const printed = captureFailures(t);
  slow = true;
  videos = listing(second);
  requests = [];
  const reading = titlePage(id);
  await clock.until(() => requests.length > 0, "the details request");
  clock.advanceTo(2000);
  assert.deepEqual((await reading).trailer, first);
  assert.deepEqual(requests, [detailsRequest(id)]);
  assert.deepEqual((await titlePage(id)).trailer, second);
  assert.deepEqual(requests, [detailsRequest(id), videosRequest(id)]);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
});
