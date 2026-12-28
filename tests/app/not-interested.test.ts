import { test } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  bearerFor,
  friend,
  person,
  setup,
} from "./social-fixture";
import { memberPath, type MemberRoute } from "../../src/member-routes";
const { loadScreen } = await import("../../src/server/screens");
const { conversations, thread } = await import("../../src/server/feed");
const {
  updateTitleActivity,
  updateTopTen,
  updateWatchStatus,
  setFinishedDate,
  watchStatus,
} = await import("../../src/server/title-actions");
const { topTen } = await import("../../src/server/top-ten");
const { addComment } = await import("../../src/server/comments");
const { notifications } = await import("../../src/server/notifications");
const { saveActivityNotifications } =
  await import("../../src/server/friend-activity");
const { GET } = await import("../../src/app/api/screenr/[action]/route");
const { notInterestedBuild } = await import("../../src/server/api-route");

// The private Not interested status
// (docs/product-brief.md#not-interested--2026-12-07).
useDatabase();

async function titles() {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name) VALUES
      ('movie:2','movie',2,'Movie Two'),('movie:3','movie',3,'Movie Three'),
      ('tv:8','tv',8,'Show Eight') ON CONFLICT DO NOTHING`,
  );
}
// The member's active entries for a title, with those a card combines.
const active = async (viewer: string, title: string) =>
  (await conversations(viewer, { title, owner: viewer }))
    .filter((entry) => entry.active)
    .flatMap((entry) => [
      entry.item_type,
      ...entry.combined.map((other) => other.item_type),
    ]);
const stored = async () =>
  (
    await db.query(
      "SELECT user_id,title_id FROM not_interested ORDER BY user_id,title_id",
    )
  ).rows;

test("Not interested replaces Want to watch, any progress status, and Recommend with its top 10 place", async () => {
  const { alice, ben } = await setup(); // alice recommends movie:1
  await titles();
  await friend(alice, ben);

  // Want to watch is switched off under its lifecycle, keeping its replies.
  const wanted = await updateWatchStatus(alice, "movie:2", "want_to_watch");
  assert.ok(wanted);
  const reply = await addComment(ben, wanted, "Saved it too", false);
  assert.equal(
    await updateWatchStatus(alice, "movie:2", "not_interested"),
    null,
  );
  assert.deepEqual(await watchStatus(alice, "movie:2"), {
    status: "not_interested",
    finished_on: null,
  });
  assert.deepEqual(await active(alice, "movie:2"), []);
  const withdrawn = await thread(ben, wanted);
  assert.equal(withdrawn.conversation.active, false);
  assert.equal(withdrawn.comments[0].id, reply);

  // Each progress status follows the removal rule, and its last-finished
  // date goes with it.
  for (const status of ["finished", "watching", "caught_up", "stopped"]) {
    const progress = await updateWatchStatus(
      alice,
      "tv:8",
      status,
      status === "finished" ? "2026-10-01" : undefined,
    );
    assert.ok(progress);
    await updateWatchStatus(alice, "tv:8", "not_interested");
    assert.deepEqual(await watchStatus(alice, "tv:8"), {
      status: "not_interested",
      finished_on: null,
    });
    assert.deepEqual(await active(alice, "tv:8"), []);
    assert.deepEqual(
      (
        await db.query(
          "SELECT active,finished_on FROM watch_progress WHERE id=$1",
          [progress],
        )
      ).rows,
      [{ active: false, finished_on: null }],
    );
  }
  // Only Finished takes a date, and none can be saved without a progress
  // status.
  await assert.rejects(
    updateWatchStatus(alice, "tv:8", "not_interested", "2026-10-02"),
    { message: "Only Finished takes a finished date." },
  );
  await assert.rejects(setFinishedDate(alice, "tv:8", "2026-10-03"), {
    message: "Choose a watch status before adding a finished date.",
  });
  assert.deepEqual(await watchStatus(alice, "tv:8"), {
    status: "not_interested",
    finished_on: null,
  });

  // Recommend goes, and with it the title's top 10 place, closing the gap.
  await updateTopTen(alice, "movie:1", "add");
  await updateTopTen(alice, "movie:3", "add");
  await updateWatchStatus(alice, "movie:1", "not_interested");
  assert.equal((await watchStatus(alice, "movie:1")).status, "not_interested");
  assert.deepEqual(await active(alice, "movie:1"), []);
  assert.deepEqual(
    (await topTen(alice)).map(({ id, rank }) => [id, rank]),
    [["movie:3", 1]],
  );
  // Choosing it again changes nothing.
  assert.equal(
    await updateWatchStatus(alice, "movie:1", "not_interested"),
    null,
  );
  assert.deepEqual(await stored(), [
    { user_id: alice, title_id: "movie:1" },
    { user_id: alice, title_id: "movie:2" },
    { user_id: alice, title_id: "tv:8" },
  ]);
});

test("any other status, Recommend, a top 10 place, or Clear status ends Not interested", async () => {
  const { alice } = await setup();
  await titles();
  const choices = {
    clear: () => updateWatchStatus(alice, "movie:2", null),
    wantToWatch: () => updateWatchStatus(alice, "movie:2", "want_to_watch"),
    saveWantToWatch: () =>
      updateTitleActivity(alice, "movie:2", "want_to_watch", true, "title"),
    watching: () => updateWatchStatus(alice, "movie:2", "watching"),
    finished: () => updateWatchStatus(alice, "movie:2", "finished"),
    stopped: () => updateWatchStatus(alice, "movie:2", "stopped"),
    recommend: () => updateTitleActivity(alice, "movie:2", "recommended", true),
    topTen: () => updateTopTen(alice, "movie:2", "add"),
  };
  for (const [name, choose] of Object.entries(choices)) {
    await updateWatchStatus(alice, "movie:2", "not_interested");
    assert.equal(
      (await watchStatus(alice, "movie:2")).status,
      "not_interested",
      name,
    );
    await choose();
    assert.notEqual(
      (await watchStatus(alice, "movie:2")).status,
      "not_interested",
      name,
    );
    assert.deepEqual(await stored(), [], name);
  }
  // Turning Want to watch or Recommend off, which are already off, keeps it.
  await updateWatchStatus(alice, "movie:2", "not_interested");
  await updateTitleActivity(alice, "movie:2", "want_to_watch", false);
  await updateTitleActivity(alice, "movie:2", "recommended", false);
  assert.equal((await watchStatus(alice, "movie:2")).status, "not_interested");
});

test("Not interested notifies no one and marks no earlier save as followed through", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  await db.query("UPDATE profile SET activity_email=true");
  await saveActivityNotifications(ben, alice, true);
  await updateTitleActivity(alice, "movie:2", "want_to_watch", true, "title");
  const created = async () =>
    (await db.query("SELECT count(*)::int AS n FROM notification")).rows[0]
      .n as number;
  const before = await created();
  await updateWatchStatus(alice, "movie:2", "not_interested");
  await updateWatchStatus(alice, "movie:3", "not_interested");
  assert.equal(await created(), before);
  assert.deepEqual(
    (
      await db.query(
        "SELECT title_id,followed_through FROM want_to_watch_save WHERE user_id=$1",
        [alice],
      )
    ).rows,
    [{ title_id: "movie:2", followed_through: false }],
  );
  // It needs no conversation, the anchor of entries and their links.
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM conversation WHERE owner_id=$1 AND title_id='movie:3'",
        [alice],
      )
    ).rows[0].n,
    0,
  );
});

// Every screen a member reads, as JSON. Title pages also read catalog data
// that may change between reads, so only their social parts count.
async function screens(viewer: string, paths: MemberRoute[]) {
  const read: Record<string, unknown> = {};
  for (const route of paths) {
    const path = memberPath(route);
    const screen = await loadScreen(viewer, path);
    read[path] =
      screen.kind === "title"
        ? {
            watch: screen.watch,
            topTen: screen.topTen,
            conversations: screen.conversations,
            friends: screen.friends,
          }
        : screen;
  }
  return JSON.parse(JSON.stringify(read));
}

test("only its owner sees Not interested, and friends' entries about the title stay in their feeds", async () => {
  const { alice, ben, cam } = await setup(); // alice recommends movie:1
  await titles();
  await friend(alice, ben);
  await friend(ben, cam);
  await db.query("UPDATE profile SET activity_email=true");
  await saveActivityNotifications(ben, alice, true);
  // Ben recommends and watches titles alice rules out; cam is a friend of a
  // friend.
  const recommended = await updateTitleActivity(
    ben,
    "movie:2",
    "recommended",
    true,
  );
  const watching = await updateWatchStatus(ben, "tv:8", "watching");
  const others: [string, MemberRoute[]][] = [
    [
      ben,
      [
        { kind: "feed" },
        { kind: "profile", username: "alice" },
        { kind: "want-to-watch", username: "alice" },
        { kind: "watching", username: "alice" },
        { kind: "recommends", username: "alice" },
        { kind: "watch-together", with: ["alice"] },
        { kind: "search" },
        { kind: "title", id: "movie:2" },
        { kind: "title", id: "movie:3" },
        { kind: "title", id: "tv:8" },
      ],
    ],
    [cam, [{ kind: "search" }, { kind: "profile", username: "ben" }]],
  ];
  const seen = async () =>
    Promise.all(
      others.map(async ([viewer, paths]) => ({
        screens: await screens(viewer, paths),
        notifications: await notifications(viewer),
      })),
    );
  const before = await seen();

  for (const title of ["movie:2", "movie:3", "tv:8"])
    await updateWatchStatus(alice, title, "not_interested");
  // Nothing anyone else reads changes: no entry, friend line, profile or
  // list, notification, or suggestion, and nothing names the status.
  const after = await seen();
  assert.deepEqual(after, before);
  assert.doesNotMatch(JSON.stringify(after), /not_interested/);

  // The owner's own title pages and the entries they read show it, and
  // friends' entries about the title stay.
  const own = await screens(alice, [
    { kind: "feed" },
    { kind: "profile", username: "ben" },
    { kind: "title", id: "movie:2" },
    { kind: "title", id: "tv:8" },
  ]);
  assert.deepEqual(own["/titles/movie/2"].watch, {
    status: "not_interested",
    finished_on: null,
  });
  for (const path of ["/", "/people/ben", "/titles/movie/2", "/titles/tv/8"]) {
    const entries = own[path].conversations as {
      id: string;
      viewer_status: string | null;
    }[];
    const shown = entries.filter((entry) =>
      [recommended, watching].includes(entry.id),
    );
    assert.ok(shown.length > 0, path);
    for (const entry of shown)
      assert.equal(entry.viewer_status, "not_interested", path);
  }
  assert.deepEqual(
    own["/titles/movie/2"].friends.recommended.map(
      (friend: { item: string }) => friend.item,
    ),
    [recommended],
  );
});

test("Not interested keeps a title out of the owner's suggestions and Friends recommend, before the cap and its counts", async () => {
  const [viewer, maya] = [await person("viewer"), await person("maya")];
  await friend(viewer, maya);
  // 51 recommended titles; movie:1 ranks first with a newer recommendation.
  for (let id = 1; id <= 51; id++) {
    await db.query(
      "INSERT INTO title(id,kind,tmdb_id,name) VALUES($1,'movie',$2,$3)",
      [`movie:${id}`, id, `Movie ${id}`],
    );
    const item = await updateTitleActivity(
      maya,
      `movie:${id}`,
      "recommended",
      true,
    );
    await db.query("UPDATE feed_item SET activity_at=$2 WHERE id=$1", [
      item,
      new Date(Date.UTC(2026, 0, 1) + (52 - id) * 60_000),
    ]);
  }
  const find = async (finished?: "hidden") => {
    const screen = await loadScreen(
      viewer,
      memberPath({ kind: "search", tab: "friends-recommend", finished }),
    );
    assert.ok(screen.kind === "search");
    return screen;
  };
  let screen = await find();
  assert.equal(screen.recommendations[0].id, "movie:1");
  assert.equal(screen.recommendations.length, 50);
  assert.equal(screen.recommendationCount, 51);
  assert.ok(screen.suggestions.some((title) => title.id === "movie:1"));

  await updateWatchStatus(viewer, "movie:1", "not_interested");
  await updateWatchStatus(viewer, "movie:2", "finished");
  for (const finished of [undefined, "hidden"] as const) {
    screen = await find(finished);
    const ids = screen.recommendations.map((title) => title.id);
    assert.ok(!ids.includes("movie:1"), finished);
    assert.ok(!screen.suggestions.some((title) => title.id === "movie:1"));
    if (finished) {
      // Finished movie:2 is hidden and counted; Not interested isn't.
      assert.equal(ids.length, 49);
      assert.equal(screen.recommendationCount, 49);
      assert.equal(screen.finishedRecommendations, 1);
    } else {
      // The title past the cap takes the freed place.
      assert.equal(ids.length, 50);
      assert.equal(ids.at(-1), "movie:51");
      assert.equal(screen.recommendationCount, 50);
    }
  }
  // Clearing the status brings it back.
  await updateWatchStatus(viewer, "movie:1", null);
  screen = await find();
  assert.equal(screen.recommendations[0].id, "movie:1");
  assert.ok(screen.suggestions.some((title) => title.id === "movie:1"));
});

test("iPhone builds before the first that shows Not interested read it as no status, and every client's suggestions leave it out", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  const entry = await updateTitleActivity(ben, "movie:2", "recommended", true);
  await updateWatchStatus(ben, "tv:8", "watching");
  await updateWatchStatus(alice, "movie:2", "not_interested");
  await updateWatchStatus(alice, "movie:3", "not_interested");
  const web = { Authorization: `Bearer ${await bearerFor(alice)}` };
  const bearer = `Bearer ${await bearerFor(alice)}`;
  const build = (number: number) => ({
    Authorization: bearer,
    "Screenr-Client": `ios/1.0.1/${number}`,
  });
  const app = build(notInterestedBuild - 1);
  const read = async (headers: Record<string, string>, path: string) => {
    const response = await GET(
      new Request(
        `http://localhost:3000/api/screenr/screen?path=${encodeURIComponent(path)}`,
        { headers },
      ),
      { params: Promise.resolve({ action: "screen" }) },
    );
    assert.equal(response.status, 200, path);
    return response.json();
  };
  for (const [headers, status] of [
    [web, "not_interested"],
    [build(notInterestedBuild), "not_interested"],
    [build(notInterestedBuild + 1), "not_interested"],
    [app, null],
  ] as const) {
    const title = await read(headers, "/titles/movie/2");
    assert.equal(title.watch.status, status);
    assert.equal((await read(headers, "/titles/movie/3")).watch.status, status);
    for (const path of ["/", "/people/ben", "/titles/movie/2"]) {
      const shown = (await read(headers, path)).conversations.find(
        (item: { id: string }) => item.id === entry,
      );
      assert.equal(shown.viewer_status, status, path);
    }
    const search = await read(headers, "/search?tab=friends-recommend");
    assert.deepEqual(
      search.suggestions.map((title: { id: string }) => title.id),
      ["tv:8"],
    );
    assert.deepEqual(search.recommendations, []);
  }
  // Other statuses reach the app as before.
  await updateWatchStatus(alice, "movie:3", "watching");
  assert.equal((await read(app, "/titles/movie/3")).watch.status, "watching");
});
