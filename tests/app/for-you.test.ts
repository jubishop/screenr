import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { useDatabase, db, friend as befriend, person } from "./social-fixture";
import { memberPath, type FindFilters } from "../../src/member-routes";
const { loadScreen } = await import("../../src/server/screens");
const {
  addRecommendations,
  dismissRecommendation,
  openRecommendations,
  saveRecommendationNote,
  withdrawRecommendation,
} = await import("../../src/server/recommendations");
const { changeRelationship } = await import("../../src/server/relationships");
const { removeReview, saveReview } = await import("../../src/server/reviews");
const { updateDisplayName } = await import("../../src/server/profiles");
const { saveServices } = await import("../../src/server/streaming-services");
const { updateTopTen, updateWatchStatus } =
  await import("../../src/server/title-actions");

// Find a title's For you tab, as the app reads it
// (docs/data-and-access.md#recommendations-in-find-a-title).
// tests/app/recommendations.test.ts covers what the agent and the member's
// answers change.

useDatabase();
afterEach(() => mock.restoreAll());

// A viewer, with stored movies and shows 1 to `count`.
async function viewer(count: number) {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release_date)
    SELECT kind||':'||n,kind,n,initcap(kind)||' '||n,'2020-01-01'
    FROM generate_series(1,$1) n, unnest(ARRAY['movie','tv']) kind`,
    [count],
  );
  return person("viewer");
}
// The viewer's agent recommends each title in turn, a minute apart, the last
// of them now.
async function recommend(id: string, ...titles: string[]) {
  for (const title of titles) {
    await db.query(
      "UPDATE recommendation SET created_at=created_at-interval '1 minute' WHERE user_id=$1",
      [id],
    );
    const [{ result }] = await addRecommendations(id, [
      { title, reason: `Because of ${title}.` },
    ]);
    assert.equal(result, "added");
  }
}
async function forYou(id: string, filters: FindFilters = {}) {
  const read = await loadScreen(
    id,
    memberPath({ kind: "search", tab: "for-you", ...filters }),
  );
  assert.ok(read.kind === "search");
  // As the response's JSON gives it to the app.
  return JSON.parse(JSON.stringify(read.forYou)) as typeof read.forYou;
}
// The ID of the viewer's waiting recommendation of `title`.
async function waiting(id: string, title: string) {
  const item = (await forYou(id)).waiting.find(
    (item) => item.title.id === title,
  );
  assert.ok(item, title);
  return item.id;
}
const titles = (items: { title: { id: string } }[]) =>
  items.map((item) => item.title.id);

test("every waiting recommendation is listed oldest first, and stays after its title gets any status", async () => {
  const id = await viewer(3);
  await recommend(id, "tv:2", "movie:1", "movie:3", "movie:2");
  const order = ["tv:2", "movie:1", "movie:3", "movie:2"];
  const { waiting: listed, ...rest } = await forYou(id);
  assert.deepEqual(titles(listed), order);
  assert.deepEqual(rest, {
    past: [],
    pastCount: 0,
    setupPrompt:
      "Read http://localhost:3000/docs/recommendations and set up Screenr recommendations for me.",
  });
  const { title, ...first } = listed[0];
  assert.deepEqual(
    { ...first, id: "", createdAt: "" },
    {
      id: "",
      trailer: null,
      reason: "Because of tv:2.",
      note: null,
      createdAt: "",
      isNew: true,
      viewerStatus: null,
      viewerFinishedOn: null,
      viewerRecommended: false,
      viewerTopTenRank: null,
      viewerReview: null,
    },
  );
  assert.ok(!Number.isNaN(Date.parse(first.createdAt)));
  // It is a title as the other tabs list it, with the viewer's access.
  assert.equal(title.name, "Tv 2");
  assert.equal(title.viewing.status, "unavailable");
  assert.equal(title.access, "unknown");

  // Neither a status, Not interested included, a Recommend, nor a note takes
  // one out of the list.
  await updateWatchStatus(id, "tv:2", "finished", "2026-01-02");
  await updateWatchStatus(id, "movie:1", "not_interested");
  await updateTopTen(id, "movie:3", "add");
  await updateWatchStatus(id, "movie:2", "want_to_watch");
  await saveRecommendationNote(id, await waiting(id, "movie:2"), "Soon.");
  assert.deepEqual(
    (await forYou(id)).waiting.map((item) => [
      item.title.id,
      item.viewerStatus,
      item.viewerFinishedOn,
      item.viewerRecommended,
      item.viewerTopTenRank,
      item.note,
    ]),
    [
      ["tv:2", "finished", "2026-01-02", false, null, null],
      ["movie:1", "not_interested", null, false, null, null],
      ["movie:3", null, null, true, 1, null],
      ["movie:2", "want_to_watch", null, false, null, "Soon."],
    ],
  );

  // Another member sees none of them.
  const other = await person("other");
  const { waiting: theirs, pastCount } = await forYou(other);
  assert.deepEqual([theirs, pastCount], [[], 0]);
});

test("a recommendation is new until the member opens the tab", async () => {
  const id = await viewer(3);
  const added = async () =>
    titles((await forYou(id)).waiting.filter((item) => item.isNew));
  await recommend(id, "movie:1", "movie:2");
  assert.deepEqual(await added(), ["movie:1", "movie:2"]);
  // Another member's opening changes nothing.
  await openRecommendations(await person("other"));
  assert.deepEqual(await added(), ["movie:1", "movie:2"]);
  await openRecommendations(id);
  assert.deepEqual(await added(), []);
  await recommend(id, "movie:3");
  assert.deepEqual(await added(), ["movie:3"]);
  // A new reason for one already seen doesn't make it new again.
  await addRecommendations(id, [{ title: "movie:1", reason: "A sequel." }]);
  assert.deepEqual(await added(), ["movie:3"]);
});

test("past recommendations come only when asked for, last ended first and as many as asked", async () => {
  const id = await viewer(5);
  await recommend(id, "movie:1", "movie:2", "movie:3", "movie:4", "movie:5");
  // The order they end in, not the order they were added in.
  for (const title of ["movie:4", "movie:1", "movie:5"])
    await dismissRecommendation(id, await waiting(id, title));
  await withdrawRecommendation(id, await waiting(id, "movie:2"));
  const closed = await forYou(id);
  assert.deepEqual(titles(closed.waiting), ["movie:3"]);
  assert.deepEqual([closed.past, closed.pastCount], [[], 4]);

  const page = await forYou(id, { past: 3 });
  assert.equal(page.pastCount, 4);
  assert.deepEqual(
    page.past.map((item) => [item.title.id, item.state]),
    [
      ["movie:2", "withdrawn"],
      ["movie:5", "dismissed"],
      ["movie:1", "dismissed"],
    ],
  );
  const all = (await forYou(id, { past: 6 })).past;
  assert.deepEqual(titles(all), ["movie:2", "movie:5", "movie:1", "movie:4"]);

  // Each has its reason, the member's current choices for its title, and
  // their note, which they can still write.
  const oldest = all[3];
  await saveRecommendationNote(id, oldest.id, "Too long.");
  await updateTopTen(id, "movie:4", "add");
  await updateWatchStatus(id, "movie:4", "stopped");
  // The same title can wait again beside its past recommendation.
  await recommend(id, "movie:4");
  const { past, waiting: again } = await forYou(id, { past: 6 });
  assert.deepEqual(titles(again), ["movie:3", "movie:4"]);
  const { title, ...last } = past[3];
  assert.deepEqual(last, {
    id: oldest.id,
    reason: "Because of movie:4.",
    note: "Too long.",
    state: "dismissed",
    endedAt: oldest.endedAt,
    viewerStatus: "stopped",
    viewerRecommended: true,
    viewerTopTenRank: 1,
    viewerReview: null,
  });
  assert.deepEqual(title, {
    id: "movie:4",
    kind: "movie",
    name: "Movie 4",
    overview: "",
    poster_path: null,
    release_date: "2020-01-01",
  });
});

test("waiting and past recommendations bring the member's own review of the title", async () => {
  const id = await viewer(2);
  const friend = await person("friend");
  await befriend(id, friend);
  await recommend(id, "movie:1", "movie:2");
  await dismissRecommendation(id, await waiting(id, "movie:2"));
  const reviews = async () => {
    const { waiting, past } = await forYou(id, { past: 1 });
    return [...waiting, ...past].map((item) => item.viewerReview);
  };
  // Only the member's own review counts.
  await saveReview(friend, "movie:1", 1, "Not for me.", false);
  assert.deepEqual(await reviews(), [null, null]);

  // Each has the rating, the text, and the spoiler flag. A mention shows the
  // friend's current name.
  const body = "As friend said, it holds up.";
  const [start, length] = [body.indexOf("friend"), "friend".length];
  await saveReview(id, "movie:1", 4, body, true, [
    { type: "member", start, length, userId: friend },
  ]);
  await saveReview(id, "movie:2", null, "Too long.", false);
  await updateDisplayName(friend, "Maya Chen");
  assert.deepEqual(await reviews(), [
    {
      rating: 4,
      body: "As Maya Chen said, it holds up.",
      spoiler: true,
      mentions: [
        {
          type: "member",
          start,
          length: "Maya Chen".length,
          userId: friend,
          username: "friend",
        },
      ],
    },
    { rating: null, body: "Too long.", spoiler: false, mentions: [] },
  ]);

  // A blocked friend's keeps the name it was written with, as plain text.
  await changeRelationship(id, friend, "block");
  assert.deepEqual((await reviews())[0], {
    rating: 4,
    body,
    spoiler: true,
    mentions: [],
  });

  // Neither a review nor its removal takes the title out of its list.
  await removeReview(id, "movie:1");
  assert.deepEqual(await reviews(), [
    null,
    { rating: null, body: "Too long.", spoiler: false, mentions: [] },
  ]);
});
