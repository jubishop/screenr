import { test, beforeEach, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  useDatabase,
  db,
  denied,
  friend,
  person,
  setup,
  captureFailures,
  failureEvents,
} from "./social-fixture";
import { catalogClock } from "./catalog-clock";
const { loadScreen } = await import("../../src/server/screens");
const { changeRelationship } = await import("../../src/server/relationships");
const { updateTitleActivity, updateTopTen, updateWatchStatus } =
  await import("../../src/server/title-actions");
const { saveServices } = await import("../../src/server/streaming-services");

// A TMDB stand-in that answers each title's US watch providers. A title
// without offers fails, so its availability is unknown.
type Offer = { provider_id: number; provider_name: string; logo_path: null };
let offers: Record<string, Partial<Record<string, Offer[]>>> = {};
let providerRequests: string[] = [];
const catalog = createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  const match = /^\/(movie|tv)\/(\d+)\/watch\/providers$/.exec(
    request.url ?? "",
  );
  if (!match) {
    response.writeHead(404).end();
    return;
  }
  providerRequests.push(request.url!);
  const listed = offers[`${match[1]}:${match[2]}`];
  if (!listed) {
    response.writeHead(503).end();
    return;
  }
  response.end(
    JSON.stringify({ id: Number(match[2]), results: { US: listed } }),
  );
});
useDatabase({
  setUp: async () => {
    await new Promise<void>((resolve) =>
      catalog.listen(0, "127.0.0.1", resolve),
    );
    process.env.SCREENR_TEST_TMDB_URL = `http://127.0.0.1:${(catalog.address() as AddressInfo).port}`;
    process.env.TMDB_READ_TOKEN = "want-to-watch-test-token";
  },
});
// Each test runs the catalog's deadlines on a clock that only it moves, so
// load that holds a fake reply never times out a request or ends a list's
// refresh budget before the viewing options it expects are stored (#855).
// Date.now reads that clock, which stands still from the test's start while
// the database's now() runs on, so tests expire cached viewing options at
// the epoch, never a moment before now().
beforeEach(async (t) => {
  offers = {};
  providerRequests = [];
  catalogClock(t as TestContext);
});
after(async () => {
  catalog.closeAllConnections();
  await new Promise<void>((resolve) => catalog.close(() => resolve()));
});

const offer = (provider_id: number, provider_name: string): Offer => ({
  provider_id,
  provider_name,
  logo_path: null,
});
const netflix = offer(1796, "Netflix with ads"),
  amcChannel = offer(528, "AMC+ Amazon Channel"),
  tubi = offer(73, "Tubi TV");

async function title(id: string, name: string, listed?: (typeof offers)[0]) {
  const [kind, tmdbId] = id.split(":");
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name) VALUES($1,$2,$3,$4)",
    [id, kind, tmdbId, name],
  );
  if (listed) offers[id] = listed;
  return id;
}

// Saves Want to watch for each title, the first newest.
async function want(owner: string, titles: string[]) {
  for (const id of titles)
    await updateTitleActivity(owner, id, "want_to_watch", true);
  await db.query(
    `UPDATE feed_item f SET activity_at='2026-10-01'::timestamptz-(o.n||' hours')::interval
    FROM unnest($2::text[]) WITH ORDINALITY o(title_id,n)
    WHERE f.owner_id=$1 AND f.title_id=o.title_id AND f.item_type='want_to_watch'`,
    [owner, titles],
  );
}

// Sets each title's progress status, the first newest.
async function progress(
  owner: string,
  statuses: [string, "watching" | "caught_up" | "finished" | "stopped"][],
) {
  for (const [id, status] of statuses)
    await updateWatchStatus(owner, id, status);
  await db.query(
    `UPDATE watch_progress w SET activity_at='2026-10-01'::timestamptz-(o.n||' hours')::interval
    FROM unnest($2::text[]) WITH ORDINALITY o(title_id,n)
    WHERE w.owner_id=$1 AND w.title_id=o.title_id`,
    [owner, statuses.map(([id]) => id)],
  );
}

// Recommends each title, the first newest.
async function recommend(owner: string, titles: string[]) {
  for (const id of titles)
    await updateTitleActivity(owner, id, "recommended", true);
  await db.query(
    `UPDATE feed_item f SET activity_at='2026-10-01'::timestamptz-(o.n||' hours')::interval
    FROM unnest($2::text[]) WITH ORDINALITY o(title_id,n)
    WHERE f.owner_id=$1 AND f.title_id=o.title_id AND f.item_type='recommended'`,
    [owner, titles],
  );
}

async function page(viewer: string, username: string) {
  const screen = await loadScreen(viewer, `/people/${username}/want-to-watch`);
  if (screen.kind !== "want-to-watch" || "mode" in screen)
    throw new Error("Expected Want to watch");
  return screen;
}
async function watchingPage(viewer: string, username: string) {
  const screen = await loadScreen(viewer, `/people/${username}/watching`);
  if (screen.kind !== "watching") throw new Error("Expected Watching");
  return screen;
}
async function recommendsPage(viewer: string, username: string) {
  const screen = await loadScreen(viewer, `/people/${username}/recommends`);
  if (screen.kind !== "recommends") throw new Error("Expected Recommends");
  return screen;
}
const listed = (screen: { titles: { id: string; access: string }[] }) =>
  screen.titles.map((t) => [t.id, t.access]);
const ids = (screen: { titles: { id: string }[] }) =>
  screen.titles.map((t) => t.id);

test("a friend's Want to watch page lists every title newest first with the viewer's access to it, and never reveals the owner's services", async (t) => {
  // Each failed provider request logs a failure line, which this test reads.
  const printed = captureFailures(t);
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await saveServices(alice, { serviceIds: ["service:netflix"] });
  await saveServices(ben, { serviceIds: ["service:amc-plus", "service:hulu"] });
  const free = await title("tv:2", "Free Show", { ads: [tubi] });
  const subscription = await title("movie:8", "Netflix Movie", {
    flatrate: [netflix],
  });
  const ownersService = await title("movie:3", "AMC Movie", {
    flatrate: [amcChannel],
  });
  const rental = await title("movie:4", "Rental Movie", {
    rent: [offer(8, "Netflix")],
    buy: [offer(526, "AMC+")],
  });
  const unknown = await title("tv:5", "Unknown Show");
  const stale = await title("movie:6", "Older Free Movie");
  await db.query(
    `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
    VALUES($1,'US',$2,now()-interval '2 days','epoch')`,
    [stale, { link: null, providers: { free: [tubi] } }],
  );
  const alicesOnly = await title("movie:7", "Alice Only", { ads: [tubi] });
  await want(alice, [alicesOnly]);
  await want(ben, [free, ownersService, subscription, rental, unknown, stale]);

  const screen = await page(alice, "ben");
  assert.equal(screen.owner.username, "ben");
  assert.equal(screen.owner.user_id, ben);
  // Titles on the owner's services only, or only to rent or buy, are
  // listed for the viewer's My services filter to leave out.
  assert.deepEqual(listed(screen), [
    [free, "available"],
    [ownersService, "unmatched"],
    [subscription, "available"],
    [rental, "unmatched"],
    [unknown, "unknown"],
    [stale, "available"],
  ]);
  const byId = Object.fromEntries(screen.titles.map((t) => [t.id, t]));
  assert.deepEqual(byId[subscription].matchingServiceIds, ["service:netflix"]);
  assert.equal(
    byId[subscription].viewing.sections[0].services[0].name,
    "Netflix",
  );
  assert.deepEqual(byId[free].matchingServiceIds, []);
  assert.deepEqual(byId[ownersService].matchingServiceIds, []);
  assert.equal(
    byId[ownersService].viewing.sections[0].services[0].name,
    "AMC+",
  );
  assert.equal(byId[free].viewing.sections[0].key, "free");
  assert.equal(byId[stale].viewing.status, "stale");
  assert.equal(byId[unknown].viewing.status, "unavailable");
  assert.equal(screen.viewerHasServices, true);
  assert.equal(screen.hasWantToWatch, true);

  // The owner's saved services never reach the viewer: Hulu, which only the
  // owner saved and no title lists, appears nowhere, and the response is the
  // same whatever the owner saves.
  assert.equal(JSON.stringify(screen).includes("service:hulu"), false);
  await saveServices(ben, { serviceIds: ["service:netflix"] });
  assert.deepEqual(await page(alice, "ben"), screen);
  await saveServices(ben, { serviceIds: [] });
  assert.deepEqual(await page(alice, "ben"), screen);

  // On their own page, the owner's services decide.
  await saveServices(ben, { serviceIds: ["service:amc-plus"] });
  const own = await page(ben, "ben");
  assert.equal(own.owner.username, "ben");
  assert.deepEqual(listed(own), [
    [free, "available"],
    [ownersService, "available"],
    [subscription, "unmatched"],
    [rental, "unmatched"],
    [unknown, "unknown"],
    [stale, "available"],
  ]);
  assert.deepEqual(
    own.titles.find((t) => t.id === ownersService)?.matchingServiceIds,
    ["service:amc-plus"],
  );

  // Without saved services, only free options count, and the page says so.
  await saveServices(alice, { serviceIds: [] });
  const unsaved = await page(alice, "ben");
  assert.equal(unsaved.viewerHasServices, false);
  assert.deepEqual(listed(unsaved), [
    [free, "available"],
    [ownersService, "unmatched"],
    [subscription, "unmatched"],
    [rental, "unmatched"],
    [unknown, "unknown"],
    [stale, "available"],
  ]);
  assert.deepEqual(failureEvents(printed), [
    "catalog request failed",
    "catalog request failed",
  ]);
});

test("titles moved off Want to watch drop out on the next read, and a new save puts a title first", async () => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  const titles = [
    await title("movie:11", "First", { free: [tubi] }),
    await title("tv:12", "Second", { ads: [tubi] }),
    await title("movie:13", "Third", { free: [tubi] }),
    await title("tv:14", "Fourth", { free: [tubi] }),
  ];
  await want(ben, titles);
  assert.deepEqual(
    (await page(alice, "ben")).titles.map((t) => t.id),
    titles,
  );
  await updateTitleActivity(ben, "movie:11", "want_to_watch", false);
  await updateTitleActivity(ben, "tv:12", "recommended", true);
  await updateWatchStatus(ben, "movie:13", "watching");
  assert.deepEqual(
    (await page(alice, "ben")).titles.map((t) => t.id),
    ["tv:14"],
  );
  await updateTitleActivity(ben, "movie:11", "want_to_watch", true);
  const restored = await page(alice, "ben");
  assert.deepEqual(
    restored.titles.map((t) => t.id),
    ["movie:11", "tv:14"],
  );
  assert.equal(restored.hasWantToWatch, true);
});

test("a page with nothing watchable lists its titles as unmatched", async () => {
  const alice = await person("alice");
  const empty = await page(alice, "alice");
  assert.deepEqual(empty.titles, []);
  assert.equal(empty.hasWantToWatch, false);
  assert.equal(empty.viewerHasServices, false);
  await want(alice, [
    await title("movie:21", "Subscription Only", { flatrate: [netflix] }),
    await title("movie:22", "Rental Only", { rent: [offer(8, "Netflix")] }),
  ]);
  const unwatchable = await page(alice, "alice");
  assert.deepEqual(listed(unwatchable), [
    ["movie:21", "unmatched"],
    ["movie:22", "unmatched"],
  ]);
  assert.equal(unwatchable.hasWantToWatch, true);
});

test("a Watching page lists Watching titles and Caught up shows together, newest first, each with its status", async (t) => {
  // Unknown Movie's failed provider request logs a failure line.
  const printed = captureFailures(t);
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await saveServices(alice, { serviceIds: ["service:netflix"] });
  const caughtUp = await title("tv:41", "Caught Up Show", { ads: [tubi] });
  const watched = await title("movie:42", "Watching Movie", {
    flatrate: [netflix],
  });
  const elsewhere = await title("tv:43", "AMC Show", {
    flatrate: [amcChannel],
  });
  const unknown = await title("movie:44", "Unknown Movie");
  const finished = await title("movie:45", "Finished Movie", { ads: [tubi] });
  const stopped = await title("tv:46", "Stopped Show", { ads: [tubi] });
  const wanted = await title("movie:47", "Wanted Movie", { ads: [tubi] });
  await progress(ben, [
    [caughtUp, "caught_up"],
    [finished, "finished"],
    [watched, "watching"],
    [elsewhere, "watching"],
    [stopped, "stopped"],
    [unknown, "watching"],
  ]);
  await want(ben, [wanted]);
  // A Recommend leaves the status alone, so the title stays listed.
  await updateTitleActivity(ben, watched, "recommended", true);

  const screen = await watchingPage(alice, "ben");
  assert.equal(screen.owner.username, "ben");
  assert.equal(screen.hasWatching, true);
  assert.equal(screen.viewerHasServices, true);
  assert.deepEqual(
    screen.titles.map((t) => [t.id, t.status, t.access]),
    [
      [caughtUp, "caught_up", "available"],
      [watched, "watching", "available"],
      [elsewhere, "watching", "unmatched"],
      [unknown, "watching", "unknown"],
    ],
  );
  const byId = Object.fromEntries(screen.titles.map((t) => [t.id, t]));
  assert.deepEqual(byId[watched].matchingServiceIds, ["service:netflix"]);
  assert.equal(byId[unknown].viewing.status, "unavailable");

  // Titles that entered their status together sort by name, then ID.
  await db.query(
    "UPDATE watch_progress SET activity_at='2026-11-01' WHERE owner_id=$1 AND title_id = ANY($2)",
    [ben, [watched, elsewhere]],
  );
  assert.deepEqual(ids(await watchingPage(alice, "ben")), [
    elsewhere,
    watched,
    caughtUp,
    unknown,
  ]);

  // A new status moves a title first or off the page on the next read.
  await updateWatchStatus(ben, unknown, "finished");
  await updateWatchStatus(ben, finished, "watching");
  await updateWatchStatus(ben, caughtUp, "watching");
  await updateTitleActivity(ben, elsewhere, "want_to_watch", true);
  const moved = await watchingPage(alice, "ben");
  assert.deepEqual(
    moved.titles.map((t) => [t.id, t.status]),
    [
      [caughtUp, "watching"],
      [finished, "watching"],
      [watched, "watching"],
    ],
  );
  await updateWatchStatus(ben, caughtUp, null);
  assert.deepEqual(ids(await watchingPage(alice, "ben")), [finished, watched]);

  // An owner with none says so.
  const empty = await watchingPage(alice, "alice");
  assert.deepEqual(empty.titles, []);
  assert.equal(empty.hasWatching, false);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
});

test("a Recommends page lists current Recommends newest first, including top 10 entries", async (t) => {
  // The failed provider requests of Unknown Recommend and the setup's Test
  // Movie log failure lines.
  const printed = captureFailures(t);
  const { alice, ben } = await setup();
  await friend(alice, ben);
  const free = await title("movie:51", "Free Recommend", { free: [tubi] });
  const elsewhere = await title("tv:52", "AMC Recommend", {
    flatrate: [amcChannel],
  });
  const unknown = await title("movie:53", "Unknown Recommend");
  const withdrawn = await title("tv:54", "Withdrawn Recommend", {
    ads: [tubi],
  });
  const switched = await title("movie:55", "Switched Recommend", {
    ads: [tubi],
  });
  await recommend(ben, [free, elsewhere, unknown, withdrawn, switched]);
  await updateTopTen(ben, unknown, "add");
  // Watching leaves a Recommend in place.
  await updateWatchStatus(ben, free, "watching");
  await updateTitleActivity(ben, withdrawn, "recommended", false);
  await updateTitleActivity(ben, switched, "want_to_watch", true);

  const screen = await recommendsPage(alice, "ben");
  assert.equal(screen.owner.username, "ben");
  assert.equal(screen.hasRecommends, true);
  assert.equal(screen.viewerHasServices, false);
  // The top 10 entry keeps its place by when it was recommended.
  assert.deepEqual(listed(screen), [
    [free, "available"],
    [elsewhere, "unmatched"],
    [unknown, "unknown"],
  ]);

  // Recommending again puts a title first.
  await updateTitleActivity(ben, withdrawn, "recommended", true);
  assert.deepEqual(ids(await recommendsPage(alice, "ben")), [
    withdrawn,
    free,
    elsewhere,
    unknown,
  ]);
  // The setup's own Recommend, then none.
  assert.deepEqual(ids(await recommendsPage(ben, "alice")), ["movie:1"]);
  await updateTitleActivity(alice, "movie:1", "recommended", false);
  const empty = await recommendsPage(ben, "alice");
  assert.deepEqual(empty.titles, []);
  assert.equal(empty.hasRecommends, false);
  assert.deepEqual(failureEvents(printed), [
    "catalog request failed",
    "catalog request failed",
  ]);
});

test("profile title lists read cached availability in one query and reuse it", async (t) => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  const titles: string[] = [];
  for (let n = 100; n < 160; n++)
    titles.push(await title(`tv:${n}`, `Free ${n}`, { free: [tubi] }));
  await want(ben, titles.slice(0, 20));
  await progress(
    ben,
    titles.slice(20, 40).map((id) => [id, "watching"]),
  );
  await recommend(ben, titles.slice(40));
  const query = t.mock.method(db, "query");
  const cacheReads = () =>
    query.mock.calls.filter((call) =>
      /\bFROM title_availability\b/.test(String(call.arguments[0])),
    ).length;
  for (const [read, listed] of [
    [page, titles.slice(0, 20)],
    [watchingPage, titles.slice(20, 40)],
    [recommendsPage, titles.slice(40)],
  ] as const) {
    query.mock.resetCalls();
    const requested = providerRequests.length;
    const first = await read(alice, "ben");
    // Every title appears, with no feed-sized cutoff.
    assert.deepEqual(ids(first), listed);
    assert.equal(cacheReads(), 1);
    assert.equal(providerRequests.length, requested + 20);
    query.mock.resetCalls();
    assert.deepEqual(await read(alice, "BEN"), first);
    assert.equal(cacheReads(), 1);
    assert.equal(providerRequests.length, requested + 20);
  }
});

for (const [list, name, refused] of [
  ["want-to-watch", "Want to watch", denied.wantToWatch],
  ["watching", "Watching", denied.watching],
  ["recommends", "Recommends", denied.recommends],
] as const)
  test(`${name} pages follow the friendship and blocking rules`, async () => {
    const { alice, ben, cam, outsider } = await setup();
    const movie = await title("movie:31", "Free Movie", { free: [tubi] });
    if (list === "want-to-watch") await want(ben, [movie]);
    if (list === "watching") await progress(ben, [[movie, "watching"]]);
    if (list === "recommends") await recommend(ben, [movie]);
    const path = (username: string) => `/people/${username}/${list}`;
    const titles = async (viewer: string) => {
      const screen = await loadScreen(viewer, path("ben"));
      assert.equal(screen.kind, list);
      return "titles" in screen ? ids(screen) : [];
    };
    // Each member can open their own page.
    assert.deepEqual(await titles(ben), [movie]);
    await assert.rejects(loadScreen(alice, path("ben")), refused);
    await changeRelationship(alice, ben, "request");
    await assert.rejects(loadScreen(alice, path("ben")), refused);
    await assert.rejects(loadScreen(ben, path("alice")), refused);
    await changeRelationship(ben, alice, "accept");
    assert.deepEqual(await titles(alice), [movie]);
    // Friends of friends and missing members get nothing.
    await friend(ben, cam);
    await assert.rejects(loadScreen(cam, path("alice")), refused);
    await assert.rejects(loadScreen(outsider, path("ben")), refused);
    await assert.rejects(loadScreen(alice, path("missing")), refused);
    await changeRelationship(ben, alice, "remove");
    await assert.rejects(loadScreen(alice, path("ben")), refused);
    await friend(alice, ben);
    assert.deepEqual(await titles(alice), [movie]);
    await changeRelationship(ben, alice, "block");
    await assert.rejects(loadScreen(alice, path("ben")), refused);
    await assert.rejects(loadScreen(ben, path("alice")), refused);
  });
