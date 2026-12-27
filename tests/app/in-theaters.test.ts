import { test, beforeEach, after, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ReleaseTitle } from "../../src/shared";
import {
  useDatabase,
  db,
  denied,
  friend,
  setup,
  captureFailures,
  failureEvents,
} from "./social-fixture";
import { catalogClock } from "./catalog-clock";
const { loadScreen } = await import("../../src/server/screens");
const { changeRelationship } = await import("../../src/server/relationships");
const { updateTitleActivity } = await import("../../src/server/title-actions");
const { changePick } = await import("../../src/server/picks");
const { saveServices } = await import("../../src/server/streaming-services");
const { releaseCalendar } = await import("../../src/server/title-release");

// In theaters on Want to watch pages and Watch together
// (docs/want-to-watch.md#in-theaters, docs/watch-together.md): movies whose
// release status says In theaters, and movies whose release data cannot be
// loaded. At home on both pages leaves out the movies only in theaters. Each
// test fixes the US date, so the window's edges never depend on when the
// suite runs.
let today: string;
mock.method(releaseCalendar, "today", () => today);

// A TMDB stand-in that answers movie and show details from `details`, by
// path. A missing entry, or any title while `failing`, answers 503, so its
// release data cannot be loaded. Watch provider requests are recorded:
// In theaters reads none. Each answers the title's US offers from `offers`,
// by ID, or no offer at all; a null entry answers 503, so the title's viewing
// options cannot be loaded.
let details: Record<string, unknown>;
let offers: Record<string, Record<string, unknown> | null>;
let failing: boolean;
let providerRequests: string[];
const catalog = createServer((request, response) => {
  const url = new URL(request.url!, "http://catalog");
  response.setHeader("Content-Type", "application/json");
  if (url.pathname.endsWith("/watch/providers")) {
    providerRequests.push(url.pathname);
    const [, kind, id] = url.pathname.split("/");
    const listed = offers[`${kind}:${id}`];
    if (listed === null) response.writeHead(503).end("{}");
    else
      response.end(
        JSON.stringify({ id: Number(id), results: { US: listed ?? {} } }),
      );
    return;
  }
  const body = details[url.pathname];
  if (failing || !body) response.writeHead(503).end("{}");
  else response.end(JSON.stringify(body));
});
useDatabase({
  setUp: async () => {
    await new Promise<void>((resolve) =>
      catalog.listen(0, "127.0.0.1", resolve),
    );
    process.env.SCREENR_TEST_TMDB_URL = `http://127.0.0.1:${(catalog.address() as AddressInfo).port}`;
    process.env.TMDB_READ_TOKEN = "in-theaters-test-token";
  },
});
// Each test runs the catalog's deadlines on a clock that only it moves, so
// load that holds a fake reply never times out a details request or ends a
// list's refresh budget before the release data it expects is stored (#855).
beforeEach(async (t) => {
  today = "2026-10-25";
  details = {};
  offers = {};
  failing = false;
  providerRequests = [];
  catalogClock(t as TestContext);
});
after(async () => {
  catalog.closeAllConnections();
  await new Promise<void>((resolve) => catalog.close(() => resolve()));
});

// Stores a title as due for a refresh, so the first list that shows it reads
// its details from the catalog. The details match the stored ones, so only
// the release data changes. TMDB release types: 2 limited theatrical,
// 3 theatrical, 4 digital. Without releases, the catalog fails for it.
async function title(
  id: string,
  name: string,
  releases?: [type: number, date: string][],
) {
  const [kind, tmdbId] = id.split(":");
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name,fetched_at) VALUES($1,$2,$3,$4,'epoch')",
    [id, kind, tmdbId, name],
  );
  if (releases)
    details[`/${kind}/${tmdbId}`] =
      kind === "movie"
        ? {
            id: Number(tmdbId),
            title: name,
            release_date: "",
            release_dates: {
              results: [
                {
                  iso_3166_1: "US",
                  release_dates: releases.map(([type, date]) => ({
                    type,
                    release_date: `${date}T00:00:00.000Z`,
                  })),
                },
              ],
            },
            external_ids: { wikidata_id: null },
            credits: { cast: [], crew: [] },
            videos: { results: [] },
          }
        : {
            id: Number(tmdbId),
            name,
            first_air_date: releases[0]?.[1] ?? "",
            networks: [{ id: 1, name: "Netflix", origin_country: "" }],
            content_ratings: { results: [] },
            external_ids: { wikidata_id: null },
            created_by: [],
            credits: { cast: [], crew: [] },
            videos: { results: [] },
          };
  return id;
}

// Saves Want to watch for each title, the first newest, an hour apart
// before `start`.
async function want(owner: string, titles: string[], start = "2026-10-01") {
  for (const id of titles)
    await updateTitleActivity(owner, id, "want_to_watch", true);
  await db.query(
    `UPDATE feed_item f SET activity_at=$3::timestamptz-(o.n||' hours')::interval
    FROM unnest($2::text[]) WITH ORDINALITY o(title_id,n)
    WHERE f.owner_id=$1 AND f.title_id=o.title_id AND f.item_type='want_to_watch'`,
    [owner, titles, start],
  );
}

async function wantToWatch(viewer: string, username: string) {
  const screen = await loadScreen(
    viewer,
    `/people/${username}/want-to-watch?mode=theaters`,
  );
  if (screen.kind !== "want-to-watch" || !("mode" in screen))
    throw new Error("Expected In theaters on a Want to watch page");
  return screen;
}
async function together(viewer: string, username: string) {
  const screen = await loadScreen(
    viewer,
    `/watch-together?with=${username}&mode=theaters`,
  );
  if (screen.kind !== "watch-together" || !("mode" in screen))
    throw new Error("Expected In theaters on Watch together");
  return screen;
}
async function wantToWatchAtHome(viewer: string, username: string) {
  const screen = await loadScreen(viewer, `/people/${username}/want-to-watch`);
  if (screen.kind !== "want-to-watch" || "mode" in screen)
    throw new Error("Expected At home on a Want to watch page");
  return screen;
}
async function togetherAtHome(viewer: string, username: string) {
  const screen = await loadScreen(viewer, `/watch-together?with=${username}`);
  if (screen.kind !== "watch-together" || "mode" in screen)
    throw new Error("Expected At home on Watch together");
  return screen;
}
const ids = (screen: { titles: { id: string }[] }) =>
  screen.titles.map((t) => t.id);
// Each listed movie, and whether it is in theaters or its release data is
// unavailable.
const listed = (screen: { titles: ReleaseTitle[] }) =>
  screen.titles.map(({ id, release }) => [
    id,
    release.in_theaters ? "in theaters" : release.status,
  ]);

test("In theaters on a Want to watch page lists the owner's Want to watch movies in US theaters, newest first, whatever services the viewer saved", async (t) => {
  // Each title without details logs a failed catalog request, which this test
  // reads.
  const printed = captureFailures(t);
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await saveServices(alice, { serviceIds: ["service:netflix"] });
  // The window runs from the latest US theatrical date through the 44 days
  // after it.
  const opening = await title("movie:11", "Opening Today", [[3, today]]);
  const lastDay = await title("movie:12", "Last Day", [[3, "2026-09-11"]]);
  const ended = await title("movie:13", "Ended Yesterday", [[3, "2026-09-10"]]);
  const tomorrow = await title("movie:14", "Opens Tomorrow", [
    [3, "2026-10-26"],
  ]);
  const limited = await title("movie:15", "Limited Run", [
    [2, "2026-10-10"],
    [4, "2026-11-20"],
  ]);
  const digital = await title("movie:16", "Digital Only", [[4, "2026-10-20"]]);
  const unknown = await title("movie:17", "Release Unknown");
  const show = await title("tv:18", "Premiering Show", [[0, "2026-10-20"]]);
  const unknownShow = await title("tv:19", "Unknown Show");
  const alicesOnly = await title("movie:20", "Alice Only", [[3, today]]);
  await want(alice, [alicesOnly]);
  await want(ben, [
    show,
    opening,
    unknownShow,
    ended,
    lastDay,
    tomorrow,
    unknown,
    digital,
    limited,
  ]);

  const screen = await wantToWatch(alice, "ben");
  assert.equal(screen.mode, "theaters");
  assert.equal(screen.owner.username, "ben");
  assert.equal(screen.hasWantToWatch, true);
  assert.deepEqual(listed(screen), [
    [opening, "in theaters"],
    [lastDay, "in theaters"],
    [unknown, "unavailable"],
    [limited, "in theaters"],
  ]);
  // Cards show the release status as #310 derives it, and no viewing options.
  const byId = Object.fromEntries(screen.titles.map((t) => [t.id, t]));
  assert.deepEqual(byId[limited].release, {
    status: "ok",
    in_theaters: true,
    upcoming: [
      { kind: "digital", date: "2026-11-20", label: "Digital Nov 20" },
    ],
  });
  assert.equal(byId[opening].name, "Opening Today");
  assert.equal("viewing" in byId[opening], false);
  assert.equal("viewerHasServices" in screen, false);
  assert.deepEqual(providerRequests, []);

  // The viewer's services never change it, and the owner's own page lists
  // the same movies.
  await saveServices(alice, { serviceIds: [] });
  await saveServices(ben, { serviceIds: ["service:amc-plus"] });
  assert.deepEqual(await wantToWatch(alice, "ben"), screen);
  assert.deepEqual((await wantToWatch(ben, "ben")).titles, screen.titles);

  // At home is unchanged without the mode.
  const home = await loadScreen(alice, "/people/ben/want-to-watch");
  assert.equal(home.kind, "want-to-watch");
  assert.equal("mode" in home, false);
  assert.equal("viewerHasServices" in home, true);
  providerRequests = [];

  // A movie leaves on the next read after its Want to watch is removed, or
  // when its window ends.
  await updateTitleActivity(ben, opening, "want_to_watch", false);
  assert.deepEqual(listed(await wantToWatch(alice, "ben")), [
    [lastDay, "in theaters"],
    [unknown, "unavailable"],
    [limited, "in theaters"],
  ]);
  today = "2026-10-26";
  assert.deepEqual(listed(await wantToWatch(alice, "ben")), [
    [tomorrow, "in theaters"],
    [unknown, "unavailable"],
    [limited, "in theaters"],
  ]);
  assert.deepEqual(providerRequests, []);
  assert.deepEqual(failureEvents(printed), [
    "catalog request failed",
    "catalog request failed",
  ]);
});

test("In theaters on Watch together lists only movies in theaters that both people want, newest shared first", async (t) => {
  // The movie without details logs a failed catalog request, which this test
  // reads.
  const printed = captureFailures(t);
  const { alice, ben, cam } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  await saveServices(alice, { serviceIds: ["service:netflix"] });
  const first = await title("movie:31", "Shared First", [[3, "2026-10-20"]]);
  const second = await title("movie:32", "Shared Second", [[2, "2026-10-01"]]);
  const unknown = await title("movie:33", "Shared Unknown");
  const old = await title("movie:34", "Shared Old", [[3, "2026-01-01"]]);
  const show = await title("tv:35", "Shared Show", [[0, "2026-10-01"]]);
  const alicesOnly = await title("movie:36", "Only Alice", [[3, today]]);
  const bensOnly = await title("movie:37", "Only Ben", [[3, today]]);
  const camsToo = await title("movie:38", "Alice and Cam", [[3, today]]);
  await want(alice, [second, first, unknown, old, show, alicesOnly, camsToo]);
  await want(ben, [first], "2026-10-02");
  await want(ben, [show, old, unknown, second, bensOnly], "2026-09-01");
  await want(cam, [camsToo]);

  // The later of the two additions orders shared movies, so Ben's newer
  // choice puts the first movie ahead of Alice's newer one.
  const screen = await together(alice, "ben");
  assert.equal(screen.mode, "theaters");
  assert.deepEqual(
    screen.participants.map((p) => p.username),
    ["alice", "ben"],
  );
  assert.deepEqual(listed(screen), [
    [first, "in theaters"],
    [second, "in theaters"],
    [unknown, "unavailable"],
  ]);
  assert.equal("viewing" in screen.titles[0], false);
  assert.equal("viewerHasServices" in screen, false);
  assert.deepEqual((await together(ben, "alice")).titles, screen.titles);
  assert.deepEqual(listed(await together(alice, "cam")), [
    [camsToo, "in theaters"],
  ]);
  assert.deepEqual(providerRequests, []);

  // At home, without the mode, lists every other shared title, leaving out
  // the movies in theaters, which no one offers at home.
  assert.deepEqual(ids(await togetherAtHome(alice, "ben")), [
    unknown,
    old,
    show,
  ]);
  providerRequests = [];

  // Removing either person's Want to watch removes the movie on the next
  // read.
  await updateTitleActivity(ben, first, "want_to_watch", false);
  assert.deepEqual(listed(await together(alice, "ben")), [
    [second, "in theaters"],
    [unknown, "unavailable"],
  ]);
  await updateTitleActivity(alice, second, "want_to_watch", false);
  assert.deepEqual(listed(await together(alice, "ben")), [
    [unknown, "unavailable"],
  ]);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
});

test("At home on a Want to watch page and Watch together leaves out movies in theaters that no one offers at home", async (t) => {
  // The movie whose viewing options cannot be loaded, and the one whose
  // release data cannot, each log a failed catalog request, which this test
  // reads.
  const printed = captureFailures(t);
  const { alice, ben } = await setup();
  await friend(alice, ben);
  const theatersOnly = await title("movie:61", "Theaters Only", [[3, today]]);
  // Any offer keeps a movie in theaters at home, a rental alone included.
  const rental = await title("movie:62", "Also to Rent", [[3, today]]);
  offers[rental] = {
    rent: [
      { provider_id: 2, provider_name: "Apple TV Store", logo_path: null },
    ],
  };
  // Nothing shows that a movie is only in theaters when its viewing options
  // or its release data could not be loaded.
  const viewingUnknown = await title("movie:63", "Viewing Unknown", [
    [3, today],
  ]);
  offers[viewingUnknown] = null;
  const releaseUnknown = await title("movie:64", "Release Unknown");
  // Movies out of theaters or not yet released, and shows, stay too.
  const ended = await title("movie:65", "Left Theaters", [[3, "2026-01-01"]]);
  const upcoming = await title("movie:66", "Opens Later", [[3, "2026-11-20"]]);
  const show = await title("tv:67", "Premieres Later", [[0, "2026-11-04"]]);
  const home = [rental, viewingUnknown, releaseUnknown, ended, upcoming, show];
  await want(ben, [theatersOnly, ...home]);
  await want(alice, [theatersOnly, ...home]);

  const page = await wantToWatchAtHome(alice, "ben");
  assert.deepEqual(ids(page), home);
  assert.equal(page.hasWantToWatch, true);
  const byId = Object.fromEntries(page.titles.map((t) => [t.id, t]));
  assert.equal(byId[rental].release.in_theaters, true);
  assert.equal(byId[viewingUnknown].viewing.status, "unavailable");
  assert.equal(byId[releaseUnknown].release.status, "unavailable");
  assert.deepEqual(ids(await wantToWatchAtHome(ben, "ben")), home);
  const shared = await togetherAtHome(alice, "ben");
  assert.deepEqual(ids(shared), home);
  assert.equal(shared.hasSharedTitles, true);

  // In theaters still lists the movie only in theaters, beside the others.
  assert.deepEqual(listed(await wantToWatch(alice, "ben")), [
    [theatersOnly, "in theaters"],
    [rental, "in theaters"],
    [viewingUnknown, "in theaters"],
    [releaseUnknown, "unavailable"],
  ]);
  assert.deepEqual(ids(await together(alice, "ben")), [
    theatersOnly,
    rental,
    viewingUnknown,
    releaseUnknown,
  ]);

  // When every title is only in theaters, At home lists none, while the
  // owner still wants to watch them and the pair still shares them.
  for (const id of home)
    await updateTitleActivity(ben, id, "want_to_watch", false);
  const theatersOnlyPage = await wantToWatchAtHome(alice, "ben");
  assert.deepEqual(theatersOnlyPage.titles, []);
  assert.equal(theatersOnlyPage.hasWantToWatch, true);
  const theatersOnlyShared = await togetherAtHome(alice, "ben");
  assert.deepEqual(theatersOnlyShared.titles, []);
  assert.equal(theatersOnlyShared.hasSharedTitles, true);

  // Without that movie, neither has anything.
  await updateTitleActivity(ben, theatersOnly, "want_to_watch", false);
  assert.equal((await wantToWatchAtHome(alice, "ben")).hasWantToWatch, false);
  assert.equal((await togetherAtHome(alice, "ben")).hasSharedTitles, false);
  assert.deepEqual(failureEvents(printed), [
    "catalog request failed",
    "catalog request failed",
  ]);
});

test("a pair's picks all stay At home, movies only in theaters included, and In theaters lists the movies there now", async (t) => {
  // The movie without details logs a failed catalog request, which this test
  // reads.
  const printed = captureFailures(t);
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await saveServices(ben, { serviceIds: ["service:netflix"] });
  const theatersOnly = await title("movie:71", "Theaters Only", [[3, today]]);
  const unknown = await title("movie:72", "Release Unknown");
  const ended = await title("movie:73", "Left Theaters", [[3, "2026-01-01"]]);
  const show = await title("tv:74", "Old Show", [[0, "2020-01-01"]]);
  offers[show] = {
    flatrate: [{ provider_id: 8, provider_name: "Netflix", logo_path: null }],
  };
  // The movie only in theaters is also one both want to watch.
  await want(alice, [theatersOnly]);
  await want(ben, [theatersOnly]);
  const picks = [show, ended, unknown, theatersOnly];
  for (const id of picks.toReversed()) await changePick(alice, id, ben, "save");

  // Newest first, each with its viewing options, the viewer's access to
  // them, and its release status.
  const home = await togetherAtHome(ben, "alice");
  assert.deepEqual(
    home.picks.map(({ id, access }) => [id, access]),
    [
      [show, "available"],
      [ended, "unmatched"],
      [unknown, "unmatched"],
      [theatersOnly, "unmatched"],
    ],
  );
  assert.equal(home.picks[3].release.in_theaters, true);
  // The rule for shared titles is unchanged.
  assert.deepEqual(home.titles, []);
  assert.equal(home.hasSharedTitles, true);
  providerRequests = [];

  const theaters = await together(ben, "alice");
  assert.deepEqual(listed({ titles: theaters.picks }), [
    [unknown, "unavailable"],
    [theatersOnly, "in theaters"],
  ]);
  assert.ok(theaters.picks.every(({ addedBy }) => addedBy === alice));
  assert.deepEqual(listed(theaters), [[theatersOnly, "in theaters"]]);
  assert.deepEqual(providerRequests, []);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
});

test("In theaters keeps empty pages and lists every movie under unknown release data when the catalog fails", async (t) => {
  // Each failed catalog request logs a failure line, which this test reads.
  const printed = captureFailures(t);
  const { alice, ben } = await setup();
  await friend(alice, ben);
  const empty = await wantToWatch(alice, "alice");
  assert.deepEqual(empty.titles, []);
  assert.equal(empty.hasWantToWatch, false);
  assert.deepEqual((await together(alice, "ben")).titles, []);

  // Shows alone leave In theaters empty while the owner still has Want to
  // watch titles.
  const show = await title("tv:41", "Only a Show", [[0, "2026-10-01"]]);
  await want(alice, [show]);
  const showsOnly = await wantToWatch(alice, "alice");
  assert.deepEqual(showsOnly.titles, []);
  assert.equal(showsOnly.hasWantToWatch, true);

  failing = true;
  const movies = [
    await title("movie:42", "Outage One", [[3, today]]),
    await title("movie:43", "Outage Two", [[3, today]]),
  ];
  await want(alice, movies);
  await want(ben, movies);
  for (const screen of [
    await wantToWatch(alice, "alice"),
    await wantToWatch(ben, "alice"),
    await together(alice, "ben"),
  ])
    assert.deepEqual(listed(screen), [
      [movies[0], "unavailable"],
      [movies[1], "unavailable"],
    ]);

  // Once the catalog answers again, the movies return to the list.
  failing = false;
  await db.query("UPDATE title SET retry_after=NULL");
  assert.deepEqual(listed(await together(alice, "ben")), [
    [movies[0], "in theaters"],
    [movies[1], "in theaters"],
  ]);
  assert.deepEqual(failureEvents(printed), [
    "catalog request failed",
    "catalog request failed",
  ]);
});

test("In theaters follows the friendship and blocking rules on both pages", async () => {
  const { alice, ben, cam, outsider } = await setup();
  const movie = await title("movie:51", "Now Showing", [[3, today]]);
  await want(ben, [movie]);
  await want(alice, [movie]);
  const page = "/people/ben/want-to-watch?mode=theaters";
  const pair = "/watch-together?with=ben&mode=theaters";
  assert.deepEqual(listed(await wantToWatch(ben, "ben")), [
    [movie, "in theaters"],
  ]);
  await assert.rejects(loadScreen(alice, page), denied.wantToWatch);
  await assert.rejects(loadScreen(alice, pair), denied.watchTogether);
  await changeRelationship(alice, ben, "request");
  await assert.rejects(loadScreen(alice, page), denied.wantToWatch);
  await assert.rejects(loadScreen(alice, pair), denied.watchTogether);
  await changeRelationship(ben, alice, "accept");
  assert.deepEqual(listed(await wantToWatch(alice, "ben")), [
    [movie, "in theaters"],
  ]);
  assert.deepEqual(listed(await together(alice, "ben")), [
    [movie, "in theaters"],
  ]);
  // Friends of friends, outsiders, yourself, and missing members get nothing.
  await friend(ben, cam);
  await assert.rejects(
    loadScreen(cam, "/people/alice/want-to-watch?mode=theaters"),
    denied.wantToWatch,
  );
  await assert.rejects(
    loadScreen(cam, "/watch-together?with=alice&mode=theaters"),
    denied.watchTogether,
  );
  await assert.rejects(loadScreen(outsider, page), denied.wantToWatch);
  await assert.rejects(
    loadScreen(alice, "/watch-together?with=alice&mode=theaters"),
    denied.watchTogether,
  );
  await assert.rejects(loadScreen(alice, "/watch-together?mode=theaters"), {
    status: 400,
    message: "Choose one friend from their profile.",
  });
  await assert.rejects(
    loadScreen(alice, "/people/missing/want-to-watch?mode=theaters"),
    denied.wantToWatch,
  );
  // Unfriending or blocking ends access on the next read.
  await changeRelationship(ben, alice, "remove");
  await assert.rejects(loadScreen(alice, page), denied.wantToWatch);
  await assert.rejects(loadScreen(alice, pair), denied.watchTogether);
  await friend(alice, ben);
  assert.equal((await together(alice, "ben")).titles.length, 1);
  await changeRelationship(ben, alice, "block");
  await assert.rejects(loadScreen(alice, page), denied.wantToWatch);
  await assert.rejects(loadScreen(alice, pair), denied.watchTogether);
  await assert.rejects(
    loadScreen(ben, "/people/alice/want-to-watch?mode=theaters"),
    denied.wantToWatch,
  );
  await assert.rejects(
    loadScreen(ben, "/watch-together?with=alice&mode=theaters"),
    denied.watchTogether,
  );
  // Each member can still open their own page.
  assert.equal((await wantToWatch(alice, "alice")).titles.length, 1);
});

test("In theaters reads release data for the list's movies in one query", async (t) => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  const movies: string[] = [];
  for (let n = 100; n < 130; n++)
    movies.push(await title(`movie:${n}`, `Showing ${n}`, [[3, today]]));
  await want(ben, [...movies, await title("tv:130", "Show", [[0, today]])]);
  const query = t.mock.method(db, "query");
  const releaseReads = () =>
    query.mock.calls.filter((call) =>
      /FROM title WHERE id=ANY/.test(String(call.arguments[0])),
    ).length;
  const first = await wantToWatch(alice, "ben");
  // Every movie appears, with no feed-sized cutoff.
  assert.equal(first.titles.length, 30);
  assert.equal(releaseReads(), 1);
  query.mock.resetCalls();
  assert.deepEqual(await wantToWatch(alice, "BEN"), first);
  assert.equal(releaseReads(), 1);
});
