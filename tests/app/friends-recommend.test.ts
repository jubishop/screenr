import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useDatabase, db, friend, person } from "./social-fixture";
import type { TitleKindFilter } from "../../src/components/title-kind-filter";
import { screenPath, type FindFilters } from "../../src/member-routes";
const { loadScreen } = await import("../../src/server/screens");
const { FriendsRecommend } =
  await import("../../src/components/friends-recommend");
const { myServicesPlace } = await import("../../src/components/title-services");
const { changeRelationship } = await import("../../src/server/relationships");
const { saveServices } = await import("../../src/server/streaming-services");
const { updateTitleActivity, updateWatchStatus, updateTopTen } =
  await import("../../src/server/title-actions");
const { addComment, createTitleComment } =
  await import("../../src/server/comments");

useDatabase();

async function titles(count: number) {
  for (let id = 1; id <= count; id++)
    for (const kind of ["movie", "tv"])
      await db.query(
        `INSERT INTO title(id,kind,tmdb_id,name) VALUES($1,$2,$3,$4)
        ON CONFLICT DO NOTHING`,
        [
          `${kind}:${id}`,
          kind,
          id,
          `${kind === "tv" ? "Show" : "Movie"} ${id}`,
        ],
      );
}
async function people(...names: string[]) {
  const ids: string[] = [];
  for (const name of names) ids.push(await person(name));
  return ids;
}
async function recommend(owner: string, title: string, at?: string) {
  const item = await updateTitleActivity(owner, title, "recommended", true);
  if (at)
    await db.query("UPDATE feed_item SET activity_at=$2 WHERE id=$1", [
      item,
      at,
    ]);
  return item;
}
// The viewer's Friends recommend tab on Find a title, read with `filters`
// as the web reads it, or with none, as installed iPhone builds do.
async function screen(viewer: string, filters: FindFilters = {}) {
  const read = await loadScreen(
    viewer,
    screenPath("/search?tab=friends-recommend", filters),
  );
  assert.ok(read.kind === "search");
  return read;
}
async function recommendations(viewer: string, filters?: FindFilters) {
  return (await screen(viewer, filters)).recommendations;
}
// Each listed title with its recommending friends' display names.
async function listed(viewer: string) {
  return (await recommendations(viewer)).map((title) => [
    title.id,
    title.recommended_by.map((friend) => friend.display_name),
  ]);
}

test("Friends recommend sorts by recommending friends, then the most recent recommendation, naming friends newest first", async () => {
  await titles(6);
  const [viewer, maya, sam, theo, ana] = await people(
    "viewer",
    "maya",
    "sam",
    "theo",
    "ana",
  );
  for (const id of [maya, sam, theo, ana]) await friend(viewer, id);
  assert.deepEqual(await listed(viewer), []);

  // More friends outrank a newer recommendation.
  for (const id of [theo, ana, maya]) await recommend(id, "tv:3", "2026-01-01");
  await recommend(maya, "movie:1", "2026-01-02");
  await recommend(sam, "movie:1", "2026-01-04");
  await recommend(theo, "movie:2", "2026-01-06");
  // Equal counts and dates fall back to the title name, then its ID.
  await db.query(
    "UPDATE title SET name=CASE id WHEN 'movie:6' THEN 'Alpha' ELSE 'alpha' END WHERE id IN ('movie:4','movie:5','movie:6')",
  );
  await recommend(ana, "movie:6", "2026-01-03");
  await recommend(sam, "movie:5", "2026-01-03");
  await recommend(theo, "movie:4", "2026-01-03");

  assert.deepEqual(await listed(viewer), [
    ["tv:3", ["ana", "maya", "theo"]],
    ["movie:1", ["sam", "maya"]],
    ["movie:2", ["theo"]],
    ["movie:4", ["theo"]],
    ["movie:5", ["sam"]],
    ["movie:6", ["ana"]],
  ]);
  const [show] = await recommendations(viewer);
  assert.deepEqual(
    { ...show, recommended_by: show.recommended_by.slice(0, 1) },
    {
      id: "tv:3",
      kind: "tv",
      name: "Show 3",
      overview: "",
      poster_path: null,
      release_date: "",
      recommended_by: [{ username: "ana", display_name: "ana", rank: null }],
      viewer_status: null,
      viewer_recommended: false,
      viewing: show.viewing,
      release: show.release,
      tmdb_score: null,
      comingServices: [],
      // No stored viewing options, so the viewer's access is unknown.
      access: "unknown",
      matchingServiceIds: [],
    },
  );

  // Recommending again after withdrawing moves the title by its new date.
  await updateTitleActivity(theo, "movie:4", "recommended", false);
  await updateTitleActivity(theo, "movie:4", "recommended", true);
  assert.deepEqual((await listed(viewer)).slice(0, 4), [
    ["tv:3", ["ana", "maya", "theo"]],
    ["movie:1", ["sam", "maya"]],
    ["movie:4", ["theo"]],
    ["movie:2", ["theo"]],
  ]);
});

// Recommends a title and stores its rank in the owner's top 10 directly, so
// a test can pick any rank. tests/app/top-ten.test.ts covers the list rules.
async function rankIn(owner: string, title: string, rank: number) {
  await recommend(owner, title);
  await db.query(
    "INSERT INTO top_ten(owner_id,title_id,rank) VALUES($1,$2,$3)",
    [owner, title, rank],
  );
}

test("Friends recommend sums top 10 weights, then the most recent recommendation, naming top 10 friends first by rank", async () => {
  await titles(8);
  const [viewer, maya, sam, theo, ana, kai] = await people(
    "viewer",
    "maya",
    "sam",
    "theo",
    "ana",
    "kai",
  );
  for (const id of [maya, sam, theo, ana, kai]) await friend(viewer, id);
  // In twentieths: a plain Recommend is 20 and #N in a top 10 is 40 - N.
  await rankIn(theo, "movie:2", 1);
  await rankIn(ana, "movie:2", 10);
  await recommend(sam, "movie:2"); // 39 + 30 + 20 = 89
  for (const id of [maya, sam, kai]) await recommend(id, "movie:3"); // 60
  for (const id of [maya, sam]) await recommend(id, "movie:1"); // 40
  await rankIn(kai, "movie:4", 1); // 39
  await rankIn(maya, "movie:5", 10); // 30
  await recommend(sam, "movie:6"); // 20
  await rankIn(theo, "movie:7", 5); // 35
  await rankIn(kai, "movie:8", 5); // 35, and newer
  await db.query(
    `UPDATE feed_item SET activity_at=CASE WHEN title_id='movie:8'
      THEN '2026-01-05'::timestamptz ELSE '2026-01-01'::timestamptz END`,
  );
  await db.query(
    "UPDATE feed_item SET activity_at='2026-01-03' WHERE owner_id=$1 AND title_id='movie:2'",
    [sam],
  );

  // Two top 10 picks outrank three plain Recommends, #1 outranks #10, and a
  // plain Recommend comes last; equal sums fall back to the newer one.
  assert.deepEqual(
    (await recommendations(viewer)).map((title) => [
      title.id,
      title.recommended_by.map((friend) => [friend.display_name, friend.rank]),
    ]),
    [
      [
        "movie:2",
        [
          ["theo", 1],
          ["ana", 10],
          ["sam", null],
        ],
      ],
      [
        "movie:3",
        [
          ["kai", null],
          ["maya", null],
          ["sam", null],
        ],
      ],
      [
        "movie:1",
        [
          ["maya", null],
          ["sam", null],
        ],
      ],
      ["movie:4", [["kai", 1]]],
      ["movie:8", [["kai", 5]]],
      ["movie:7", [["theo", 5]]],
      ["movie:5", [["maya", 10]]],
      ["movie:6", [["sam", null]]],
    ],
  );
  // A rank leaves with its place in the list.
  await updateTopTen(theo, "movie:2", "remove");
  const [first] = await recommendations(viewer);
  assert.deepEqual(
    first.recommended_by.map((friend) => [friend.display_name, friend.rank]),
    [
      ["ana", 10],
      ["sam", null],
      ["theo", null],
    ],
  );
  // No ranking score is returned; TMDB's user score is public title data.
  assert.ok(
    !JSON.stringify(await recommendations(viewer))
      .replaceAll('"tmdb_score"', "")
      .includes("score"),
  );
});

test("Friends recommend counts only current, unblocked direct friends", async () => {
  await titles(2);
  const [viewer, maya, pat, ozzy, fofi, uma, bob, bea, rex, rae] = await people(
    "viewer",
    "maya",
    "pat",
    "ozzy",
    "fofi",
    "uma",
    "bob",
    "bea",
    "rex",
    "rae",
  );
  for (const id of [maya, uma, bob, bea, rex, rae]) await friend(viewer, id);
  await friend(maya, fofi);
  await changeRelationship(pat, viewer, "request");
  await changeRelationship(viewer, uma, "remove");
  await changeRelationship(viewer, bob, "block");
  await changeRelationship(bea, viewer, "block");
  // A block hides a friend even while the accepted friendship remains.
  await db.query(
    "INSERT INTO block(blocker_id,blocked_id) VALUES($1,$2),($3,$1)",
    [viewer, rex, rae],
  );
  const excluded = [pat, ozzy, fofi, uma, bob, bea, rex, rae];
  await recommend(maya, "movie:1", "2026-01-01");
  for (const id of excluded) {
    await recommend(id, "movie:1");
    await recommend(id, "movie:2");
  }
  assert.deepEqual(await listed(viewer), [["movie:1", ["maya"]]]);
  const payload = JSON.stringify(await recommendations(viewer));
  for (const name of ["pat", "ozzy", "fofi", "uma", "bob", "bea", "rex", "rae"])
    assert.ok(!payload.includes(`"${name}"`), name);

  // Current relationships decide each read.
  await changeRelationship(viewer, pat, "accept");
  await db.query("DELETE FROM block WHERE blocker_id=$1 AND blocked_id=$2", [
    viewer,
    rex,
  ]);
  await changeRelationship(viewer, maya, "remove");
  assert.deepEqual(
    (await listed(viewer)).map(([id, names]) => [id, [...names].sort()]),
    // Each friend recommended movie:2 last.
    [
      ["movie:2", ["pat", "rex"]],
      ["movie:1", ["pat", "rex"]],
    ],
  );
});

test("Friends recommend lists only active Recommends, not other actions or the viewer's own", async () => {
  await titles(7);
  const [viewer, maya] = await people("viewer", "maya");
  await friend(viewer, maya);
  // A withdrawn Recommend keeps its discussion but no longer counts.
  const withdrawn = await recommend(maya, "movie:1");
  await addComment(viewer, withdrawn, "Still worth it?", false);
  await updateTitleActivity(maya, "movie:1", "recommended", false);
  // Switching to Want to watch withdraws the Recommend.
  await recommend(maya, "movie:2");
  await updateTitleActivity(maya, "movie:2", "want_to_watch", true);
  await updateTitleActivity(maya, "movie:3", "want_to_watch", true);
  await updateWatchStatus(maya, "tv:4", "watching");
  await updateWatchStatus(maya, "movie:5", "finished");
  await createTitleComment(maya, "movie:6", "Loved it", false);
  await recommend(viewer, "movie:7");
  assert.deepEqual(await listed(viewer), []);

  // Recommend goes with any status except Want to watch.
  await recommend(maya, "tv:4");
  await recommend(maya, "movie:1");
  assert.deepEqual(
    (await listed(viewer)).map(([id]) => id),
    ["movie:1", "tv:4"],
  );
});

test("each title carries the viewer's own status and Recommend, and none hides it", async () => {
  await titles(4);
  const [viewer, maya] = await people("viewer", "maya");
  await friend(viewer, maya);
  for (const [title, at] of [
    ["movie:1", "2026-01-04"],
    ["movie:2", "2026-01-03"],
    ["tv:3", "2026-01-02"],
    ["movie:4", "2026-01-01"],
  ])
    await recommend(maya, title, at);
  await updateTitleActivity(viewer, "movie:1", "want_to_watch", true);
  await updateWatchStatus(viewer, "movie:2", "finished");
  await recommend(viewer, "tv:3");
  await recommend(viewer, "movie:4");
  await updateWatchStatus(viewer, "movie:4", "watching");

  assert.deepEqual(
    (await recommendations(viewer)).map((title) => [
      title.id,
      title.recommended_by.map((friend) => friend.username),
      title.viewer_status,
      title.viewer_recommended,
    ]),
    [
      ["movie:1", ["maya"], "want_to_watch", false],
      ["movie:2", ["maya"], "finished", false],
      ["tv:3", ["maya"], null, true],
      ["movie:4", ["maya"], "watching", true],
    ],
  );
});

// The viewer's Friends recommend view as the web shows it with the Finished
// switch off, its default, or on, after reading the screen with the same
// filters: the listed title IDs and any empty-list message.
async function view(
  viewer: string,
  {
    showFinished = false,
    kind = "all",
    myServices = false,
  }: {
    showFinished?: boolean;
    kind?: TitleKindFilter;
    myServices?: boolean;
  } = {},
) {
  const read = await screen(viewer, {
    services: myServices ? "mine" : undefined,
    type: kind === "all" ? undefined : kind,
    finished: showFinished ? undefined : "hidden",
  });
  const markup = renderToStaticMarkup(
    createElement(FriendsRecommend, {
      recommendations: read.recommendations,
      hiddenFinished: read.finishedRecommendations ?? 0,
      kind,
      setKind: () => {},
      showFinished,
      setShowFinished: () => {},
      included: (title) => !myServices || title.access === "available",
      myServices,
      place: myServicesPlace(read.countFreeServices),
      activity: async () => {},
      busy: false,
    }),
  );
  return {
    ids: [
      ...markup.matchAll(/class="search-result" href="\/titles\/(\w+)\/(\d+)/g),
    ].map(([, kind, id]) => `${kind}:${id}`),
    empty: /<p class="empty">([^<]*)<\/p>/.exec(markup)?.[1],
    card: /<h2>(No recommendations yet\.)<\/h2>/.exec(markup)?.[1],
  };
}
// Stores current viewing options for `title`: free, a Netflix subscription,
// or neither.
async function viewing(title: string, offer: "free" | "netflix" | "none") {
  const providers = {
    free: { free: [{ provider_id: 73, provider_name: "Tubi TV" }] },
    netflix: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] },
    none: {},
  }[offer];
  await db.query(
    `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
    VALUES($1,'US',$2,now(),now()+interval '1 day')
    ON CONFLICT(title_id,country) DO UPDATE SET availability=excluded.availability,
      fetched_at=excluded.fetched_at,refresh_after=excluded.refresh_after`,
    [title, { link: null, providers }],
  );
}

test("the view hides titles the viewer marked Finished until its switch shows them", async () => {
  await titles(3);
  const [viewer, maya, sam] = await people("viewer", "maya", "sam");
  for (const id of [maya, sam]) await friend(viewer, id);
  const statuses = [
    ["movie:1", "finished"],
    ["tv:1", "caught_up"],
    ["movie:2", "stopped"],
    ["tv:2", "watching"],
    ["movie:3", "finished"],
    ["tv:3", null],
  ] as const;
  for (const [index, [title, status]] of statuses.entries()) {
    await recommend(maya, title, `2026-01-0${9 - index}`);
    if (status) await updateWatchStatus(viewer, title, status);
  }
  // The viewer's own Recommend doesn't keep a Finished title listed, and a
  // friend's Finished status doesn't hide one.
  await recommend(viewer, "movie:3");
  await updateWatchStatus(sam, "tv:3", "finished");
  // Only movie:2 is free; the others have no option the viewer can use.
  for (const [title] of statuses)
    await viewing(title, title === "movie:2" ? "free" : "none");

  assert.deepEqual(await view(viewer), {
    ids: ["tv:1", "movie:2", "tv:2", "tv:3"],
    empty: undefined,
    card: undefined,
  });
  assert.deepEqual((await view(viewer, { showFinished: true })).ids, [
    "movie:1",
    "tv:1",
    "movie:2",
    "tv:2",
    "movie:3",
    "tv:3",
  ]);
  assert.deepEqual((await view(viewer, { kind: "movie" })).ids, ["movie:2"]);

  // An empty list says how many titles the switch would show.
  await updateWatchStatus(viewer, "movie:2", "finished");
  assert.deepEqual(await view(viewer, { kind: "movie" }), {
    ids: [],
    empty:
      "You finished all 3 movie recommendations. Turn on Show finished to see them.",
    card: undefined,
  });
  assert.deepEqual(await view(viewer, { kind: "movie", myServices: true }), {
    ids: [],
    empty:
      "You finished the only movie recommendation on your services or free. Turn on Show finished to see it.",
    card: undefined,
  });
  assert.deepEqual(
    (await view(viewer, { kind: "movie", showFinished: true })).ids,
    ["movie:1", "movie:2", "movie:3"],
  );
  // A filter that leaves nothing keeps the filters on screen.
  await updateWatchStatus(viewer, "movie:2", null);
  assert.deepEqual(await view(viewer, { kind: "tv", myServices: true }), {
    ids: [],
    empty:
      "No TV recommendations on your services or free. Turn off My services to see all TV recommendations.",
    card: undefined,
  });
  // With free services left out, Tubi's free movie:2 no longer counts, and
  // the message names only the viewer's services.
  assert.deepEqual((await view(viewer, { myServices: true })).ids, ["movie:2"]);
  await saveServices(viewer, { countFreeServices: false });
  assert.deepEqual(await view(viewer, { myServices: true }), {
    ids: [],
    empty:
      "No recommendations on your services. Turn off My services to see all recommendations.",
    card: undefined,
  });
  await saveServices(viewer, { countFreeServices: true });

  // Clearing Finished lists the title again.
  await updateWatchStatus(viewer, "movie:1", null);
  assert.deepEqual((await view(viewer, { kind: "movie" })).ids, [
    "movie:1",
    "movie:2",
  ]);
  // Without any recommendations, the view says so instead.
  for (const [title] of statuses)
    await updateTitleActivity(maya, title, "recommended", false);
  assert.deepEqual(await view(viewer), {
    ids: [],
    empty: undefined,
    card: "No recommendations yet.",
  });
});

// Find a title lists the top 50 of each list, filtered first
// (docs/title-suggestions.md#show-all-eligible-titles--2026-09-07), and
// counts every title that passes the filters, so Siri's answer can say how
// many remain past the cap.
test("Friends recommend lists the 50 highest-ranked titles that pass its filters and counts them all", async () => {
  await titles(60);
  const [viewer, maya] = await people("viewer", "maya");
  await friend(viewer, maya);
  // Movies and shows alternate from newest to oldest: movie:1, tv:1, movie:2…
  for (let n = 1; n <= 60; n++)
    for (const [kind, offset] of [
      ["movie", 0],
      ["tv", 1],
    ] as const)
      await recommend(
        maya,
        `${kind}:${n}`,
        new Date(
          Date.UTC(2026, 0, 1) - (2 * n + offset) * 60_000,
        ).toISOString(),
      );
  // The viewer finished the first ten movies, and only even-numbered titles
  // are on Netflix, the viewer's one service.
  for (let n = 1; n <= 10; n++)
    await updateWatchStatus(viewer, `movie:${n}`, "finished");
  for (let n = 1; n <= 60; n++)
    for (const kind of ["movie", "tv"])
      await viewing(`${kind}:${n}`, n % 2 ? "none" : "netflix");
  await db.query(
    "INSERT INTO member_streaming_service(user_id,service_id) VALUES($1,'service:netflix')",
    [viewer],
  );
  const ids = (list: { id: string }[]) => list.map((title) => title.id);
  const titlesFrom = (kinds: string[], numbers: number[]) =>
    numbers.flatMap((n) => kinds.map((kind) => `${kind}:${n}`));
  const range = (from: number, to: number, step = 1) =>
    Array.from(
      { length: Math.floor((to - from) / step) + 1 },
      (_, n) => from + n * step,
    );

  // Installed iPhone builds read without filters: the top 50 of all 120,
  // finished titles included, and no finished count.
  const unfiltered = await screen(viewer);
  assert.deepEqual(
    ids(unfiltered.recommendations),
    titlesFrom(["movie", "tv"], range(1, 25)),
  );
  assert.equal(unfiltered.recommendationCount, 120);
  assert.equal("finishedRecommendations" in unfiltered, false);

  // Each filter applies before the cap, so the list still fills to 50, and
  // before the count.
  const shows = await screen(viewer, { type: "tv" });
  assert.deepEqual(
    ids(shows.recommendations),
    titlesFrom(["tv"], range(1, 50)),
  );
  assert.equal(shows.recommendationCount, 60);
  const unfinished = await screen(viewer, { finished: "hidden" });
  assert.deepEqual(ids(unfinished.recommendations), [
    ...titlesFrom(["tv"], range(1, 10)),
    ...titlesFrom(["movie", "tv"], range(11, 30)),
  ]);
  assert.equal(unfinished.recommendationCount, 110);
  assert.equal(unfinished.finishedRecommendations, 10);
  const movies = await screen(viewer, {
    type: "movie",
    services: "mine",
    finished: "hidden",
  });
  // Below the cap, the list holds every title the count counts.
  assert.deepEqual(
    ids(movies.recommendations),
    titlesFrom(["movie"], range(12, 60, 2)),
  );
  assert.equal(movies.recommendationCount, 25);
  // Five of the finished movies are on Netflix.
  assert.equal(movies.finishedRecommendations, 5);
  const mine = await screen(viewer, { services: "mine" });
  assert.deepEqual(
    ids(mine.recommendations),
    titlesFrom(["movie", "tv"], range(2, 50, 2)),
  );
  assert.equal(mine.recommendationCount, 60);
});

test("Friends recommend data names friends without entry or account IDs", async () => {
  await titles(1);
  const [viewer, maya] = await people("viewer", "maya");
  await friend(viewer, maya);
  const item = await recommend(maya, "movie:1");
  const payload = JSON.stringify(await recommendations(viewer));
  assert.ok(payload.includes('"maya"'));
  for (const id of [item, maya, viewer]) assert.ok(!payload.includes(id), id);
});
