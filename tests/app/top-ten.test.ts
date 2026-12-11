import { test } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  cookieFor,
  denied,
  friend,
  person,
} from "./social-fixture";
const { loadScreen } = await import("../../src/server/screens");
const { changeRelationship } = await import("../../src/server/relationships");
const { conversations } = await import("../../src/server/feed");
const { updateTitleActivity, updateWatchStatus, updateTopTen } =
  await import("../../src/server/title-actions");
const { addComment } = await import("../../src/server/comments");
const { POST } = await import("../../src/app/api/screenr/[action]/route");

// Profile top 10: docs/profile-top-ten.md
useDatabase();

// Twelve stored titles, movie:101 through movie:112, named "Pick 1" onward.
// Titles outlast each test, so these replace any stored details.
async function titles() {
  for (let index = 1; index <= 12; index++)
    await db.query(
      `INSERT INTO title(id,kind,tmdb_id,name,poster_path) VALUES($1,'movie',$2,$3,$4)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,poster_path=excluded.poster_path`,
      [
        `movie:${100 + index}`,
        100 + index,
        `Pick ${index}`,
        `/pick${index}.jpg`,
      ],
    );
}
const pick = (index: number) => `movie:${100 + index}`;
// The owner's list as title IDs in rank order, checking ranks have no gaps.
async function list(owner: string) {
  const { rows } = await db.query(
    "SELECT title_id,rank FROM top_ten WHERE owner_id=$1 ORDER BY rank",
    [owner],
  );
  assert.deepEqual(
    rows.map((row) => row.rank),
    rows.map((_, index) => index + 1),
  );
  return rows.map((row) => row.title_id as string);
}
// The owner's active Recommend and Want to watch actions for a title.
async function actions(owner: string, title: string) {
  return (
    await db.query(
      `SELECT item_type FROM feed_item WHERE owner_id=$1 AND title_id=$2 AND active
      ORDER BY item_type`,
      [owner, title],
    )
  ).rows.map((row) => row.item_type);
}
// Every feed entry, notification, and activity date, to check what changes
// add or move them.
async function activity() {
  return {
    entries: (
      await db.query("SELECT id,active,activity_at FROM feed_item ORDER BY id")
    ).rows,
    topTenEntries: (
      await db.query(
        "SELECT id,title_id,rank,active,activity_at FROM top_ten_entry ORDER BY id",
      )
    ).rows,
    notifications: (
      await db.query("SELECT count(*)::int AS count FROM notification")
    ).rows[0].count,
  };
}
async function fill(owner: string, count: number) {
  for (let index = 1; index <= count; index++)
    await updateTopTen(owner, pick(index), "add");
}

test("adding recommends the title, clears Want to watch, and takes the next rank", async () => {
  await titles();
  const alice = await person("alice");
  await updateTitleActivity(alice, pick(1), "want_to_watch", true);
  await updateWatchStatus(alice, pick(2), "watching");
  const before = await activity();

  await updateTopTen(alice, pick(1), "add");
  assert.deepEqual(await actions(alice, pick(1)), ["recommended"]);
  assert.deepEqual(await list(alice), [pick(1)]);
  // Adding uses the existing Recommend path and creates a top 10 entry.
  const after = await activity();
  assert.equal(after.entries.length, before.entries.length + 1);
  assert.equal(after.topTenEntries.length, before.topTenEntries.length + 1);
  assert.equal(after.notifications, before.notifications);

  // Recommend goes with a progress status, which stays current.
  await updateTopTen(alice, pick(2), "add");
  assert.deepEqual(await actions(alice, pick(2)), ["recommended"]);
  assert.equal(
    (
      await db.query(
        "SELECT status FROM watch_progress WHERE owner_id=$1 AND title_id=$2 AND active",
        [alice, pick(2)],
      )
    ).rows[0].status,
    "watching",
  );

  // A title already recommended keeps its Recommend entry and activity date,
  // gains its own top 10 entry, and adding an already-listed title changes
  // nothing.
  await updateTitleActivity(alice, pick(3), "recommended", true);
  const recommended = await activity();
  await updateTopTen(alice, pick(3), "add");
  const afterAdd3 = await activity();
  assert.deepEqual(afterAdd3.entries, recommended.entries);
  assert.equal(
    afterAdd3.topTenEntries.length,
    recommended.topTenEntries.length + 1,
  );
  await updateTopTen(alice, pick(1), "add");
  assert.deepEqual(await activity(), afterAdd3);
  assert.deepEqual(await list(alice), [pick(1), pick(2), pick(3)]);

  await assert.rejects(updateTopTen(alice, "movie:999", "add"), {
    status: 404,
    message: "Title not found.",
  });
  assert.deepEqual(await list(alice), [pick(1), pick(2), pick(3)]);
});

test("a full list adds only by removing a chosen entry, which stays recommended", async () => {
  await titles();
  const alice = await person("alice");
  await fill(alice, 10);
  const full = await list(alice);
  await assert.rejects(updateTopTen(alice, pick(11), "add"), {
    message: "Your top 10 is full. Choose a title to remove.",
  });
  // The refused addition changes nothing, including Recommend.
  assert.deepEqual(await list(alice), full);
  assert.deepEqual(await actions(alice, pick(11)), []);
  await assert.rejects(
    updateTopTen(alice, pick(11), "add", { replace: pick(12) }),
    {
      message: "Choose a title from your top 10 to remove.",
    },
  );
  assert.deepEqual(await actions(alice, pick(11)), []);

  const before = await activity();
  await updateTopTen(alice, pick(11), "add", { replace: pick(3) });
  // Entries below #3 move up and the new title joins at #10.
  assert.deepEqual(await list(alice), [
    pick(1),
    pick(2),
    pick(4),
    pick(5),
    pick(6),
    pick(7),
    pick(8),
    pick(9),
    pick(10),
    pick(11),
  ]);
  assert.deepEqual(await actions(alice, pick(3)), ["recommended"]);
  assert.deepEqual(await actions(alice, pick(11)), ["recommended"]);
  const after = await activity();
  assert.equal(after.entries.length, before.entries.length + 1);
  assert.equal(after.notifications, before.notifications);
  // Replacing withdraws the replaced title's top 10 entry, adds one at #10
  // for the new title, and leaves shifted titles' entries unchanged.
  const replacedEntry = after.topTenEntries.find(
    (row) => row.title_id === pick(3),
  );
  const addedEntry = after.topTenEntries.find(
    (row) => row.title_id === pick(11),
  );
  assert.equal(replacedEntry?.active, false);
  assert.deepEqual(
    replacedEntry?.activity_at,
    before.topTenEntries.find((row) => row.title_id === pick(3))?.activity_at,
  );
  assert.equal(addedEntry?.active, true);
  assert.equal(addedEntry?.rank, 10);
  for (let index = 4; index <= 10; index++)
    assert.deepEqual(
      after.topTenEntries.find((row) => row.title_id === pick(index)),
      before.topTenEntries.find((row) => row.title_id === pick(index)),
    );
});

test("moving and removing keep ranks contiguous, keep Recommend, and update only the moved title's entry", async () => {
  await titles();
  const alice = await person("alice");
  await fill(alice, 4);
  const before = await activity();
  const entry = (state: Awaited<ReturnType<typeof activity>>, index: number) =>
    state.topTenEntries.find((row) => row.title_id === pick(index))!;

  await updateTopTen(alice, pick(3), "up");
  assert.deepEqual(await list(alice), [pick(1), pick(3), pick(2), pick(4)]);
  const afterUp = await activity();
  assert.equal(entry(afterUp, 3).rank, 2);
  assert.equal(entry(afterUp, 3).id, entry(before, 3).id);
  // Shifted pick(2) keeps its entry unchanged.
  assert.deepEqual(entry(afterUp, 2), entry(before, 2));

  await updateTopTen(alice, pick(1), "down");
  assert.deepEqual(await list(alice), [pick(3), pick(1), pick(2), pick(4)]);
  const afterDown = await activity();
  assert.equal(entry(afterDown, 1).rank, 2);
  assert.deepEqual(entry(afterDown, 3), entry(afterUp, 3));

  // Moving past either end changes nothing.
  await updateTopTen(alice, pick(3), "up");
  await updateTopTen(alice, pick(4), "down");
  assert.deepEqual(await list(alice), [pick(3), pick(1), pick(2), pick(4)]);
  assert.deepEqual(await activity(), afterDown);

  await updateTopTen(alice, pick(1), "remove");
  assert.deepEqual(await list(alice), [pick(3), pick(2), pick(4)]);
  assert.deepEqual(await actions(alice, pick(1)), ["recommended"]);
  const afterRemove = await activity();
  assert.equal(entry(afterRemove, 1).active, false);
  assert.deepEqual(
    entry(afterRemove, 1).activity_at,
    entry(afterDown, 1).activity_at,
  );
  assert.deepEqual(entry(afterRemove, 2), entry(afterDown, 2));
  assert.deepEqual(entry(afterRemove, 4), entry(afterDown, 4));
  // Removing a title that is not listed changes nothing.
  await updateTopTen(alice, pick(1), "remove");
  await assert.rejects(updateTopTen(alice, pick(1), "up"), {
    message: "That title is not in your top 10.",
  });
  assert.deepEqual(await list(alice), [pick(3), pick(2), pick(4)]);
  assert.deepEqual(await activity(), afterRemove);
  assert.deepEqual(afterRemove.entries, before.entries);
  assert.equal(afterRemove.notifications, before.notifications);
});

test("moving to a rank shifts the entries between by one, keeps Recommend, and updates only the moved title's entry", async () => {
  await titles();
  const alice = await person("alice");
  await fill(alice, 6);
  const before = await activity();
  const move = (index: number, rank: unknown) =>
    updateTopTen(alice, pick(index), "move", { rank });
  const order = (...indexes: number[]) => indexes.map((index) => pick(index));
  const entry = (state: Awaited<ReturnType<typeof activity>>, index: number) =>
    state.topTenEntries.find((row) => row.title_id === pick(index))!;

  // Moving down moves the entries between up one, and moving up moves them
  // down one; neither swaps. Only the moved title updates its entry.
  await move(2, 5);
  assert.deepEqual(await list(alice), order(1, 3, 4, 5, 2, 6));
  const after1 = await activity();
  assert.equal(entry(after1, 2).rank, 5);
  for (const shifted of [1, 3, 4, 5, 6])
    assert.deepEqual(entry(after1, shifted), entry(before, shifted));

  await move(6, 2);
  assert.deepEqual(await list(alice), order(1, 6, 3, 4, 5, 2));
  const after2 = await activity();
  assert.equal(entry(after2, 6).rank, 2);
  for (const shifted of [1, 2, 3, 4, 5])
    assert.deepEqual(entry(after2, shifted), entry(after1, shifted));

  // To either end.
  await move(1, 6);
  assert.deepEqual(await list(alice), order(6, 3, 4, 5, 2, 1));
  await move(2, 1);
  assert.deepEqual(await list(alice), order(2, 6, 3, 4, 5, 1));
  // The same rank changes nothing.
  const beforeNoop = await activity();
  await move(3, 3);
  assert.deepEqual(await list(alice), order(2, 6, 3, 4, 5, 1));
  assert.deepEqual(await activity(), beforeNoop);

  // A rank outside the list, a title not in it, or a rank that is not a
  // whole number changes nothing.
  for (const rank of [0, -1, 7, 10, 11])
    await assert.rejects(move(4, rank), {
      message: "Choose a rank in your top 10.",
    });
  await assert.rejects(move(7, 1), {
    message: "That title is not in your top 10.",
  });
  for (const rank of [undefined, null, 1.5, "2"])
    await assert.rejects(move(4, rank), {
      message: "Invalid top 10 change.",
    });
  assert.deepEqual(await list(alice), order(2, 6, 3, 4, 5, 1));
  for (let index = 1; index <= 6; index++)
    assert.deepEqual(await actions(alice, pick(index)), ["recommended"]);
  assert.deepEqual(await activity(), beforeNoop);
});

test("withdrawing Recommend or switching to Want to watch removes the entry for good", async () => {
  await titles();
  const alice = await person("alice");
  await fill(alice, 5);
  const before = await activity();

  await updateTitleActivity(alice, pick(2), "recommended", false);
  assert.deepEqual(await list(alice), [pick(1), pick(3), pick(4), pick(5)]);
  await updateTitleActivity(alice, pick(3), "want_to_watch", true);
  assert.deepEqual(await list(alice), [pick(1), pick(4), pick(5)]);
  await updateWatchStatus(alice, pick(4), "want_to_watch");
  assert.deepEqual(await list(alice), [pick(1), pick(5)]);
  // Progress statuses go with Recommend, so the entry stays.
  for (const status of ["watching", "finished", "stopped", null])
    await updateWatchStatus(alice, pick(5), status);
  assert.deepEqual(await list(alice), [pick(1), pick(5)]);
  // Recommending again does not restore the place.
  await updateTitleActivity(alice, pick(2), "recommended", true);
  assert.deepEqual(await list(alice), [pick(1), pick(5)]);
  // Only the Recommend changes add activity.
  assert.equal((await activity()).notifications, before.notifications);
});

// Migration 026 dropped the database guard, so Recommend writes keep the
// list valid themselves.
test("Recommend withdrawals and switches keep the list contiguous without a database trigger", async () => {
  await titles();
  const alice = await person("alice");
  assert.deepEqual(
    (
      await db.query(
        // Only the screen change mark (db/040-screen-changes.sql) and the
        // rollback guard that ends Not interested (db/047-not-interested.sql)
        // remain.
        `SELECT tgname FROM pg_trigger WHERE tgrelid='feed_item'::regclass AND NOT tgisinternal
        AND tgfoid NOT IN ('screenr_screen_changed'::regproc,'screenr_end_not_interested'::regproc)`,
      )
    ).rows,
    [],
  );
  await fill(alice, 5);
  // The first, a middle, and the last entry, each through another path.
  await updateWatchStatus(alice, pick(1), "want_to_watch");
  assert.deepEqual(await list(alice), [pick(2), pick(3), pick(4), pick(5)]);
  await updateTitleActivity(alice, pick(3), "recommended", false);
  assert.deepEqual(await list(alice), [pick(2), pick(4), pick(5)]);
  await updateTitleActivity(alice, pick(5), "want_to_watch", true);
  assert.deepEqual(await list(alice), [pick(2), pick(4)]);
  // Adding after a removal takes the next rank.
  await updateTopTen(alice, pick(6), "add");
  assert.deepEqual(await list(alice), [pick(2), pick(4), pick(6)]);
});

test("migration 025 stores one entry per title and per rank, ranks 1 through 10", async () => {
  await titles();
  const alice = await person("alice");
  await fill(alice, 3);
  const insert = (title: string, rank: number) =>
    db.query("INSERT INTO top_ten(owner_id,title_id,rank) VALUES($1,$2,$3)", [
      alice,
      title,
      rank,
    ]);
  await assert.rejects(insert(pick(1), 4), { code: "23505" });
  await assert.rejects(insert(pick(4), 3), { code: "23505" });
  for (const rank of [0, 11])
    await assert.rejects(insert(pick(4), rank), { code: "23514" });
  await assert.rejects(insert("movie:999", 4), { code: "23503" });
  assert.deepEqual(await list(alice), [pick(1), pick(2), pick(3)]);
});

test("any signed-in, unblocked member sees a profile's top 10 without its Recommend entries", async () => {
  await titles();
  const [alice, ben, cam, dee] = [
    await person("alice"),
    await person("ben"),
    await person("cam"),
    await person("dee"),
  ];
  await friend(alice, ben);
  await fill(alice, 2);
  const entries = (
    await db.query(
      "SELECT id::text FROM feed_item WHERE owner_id=$1 AND item_type='recommended'",
      [alice],
    )
  ).rows.map((row) => row.id as string);
  await addComment(ben, entries[0], "Friends-only discussion", false);
  const expected = [
    { id: pick(1), name: "Pick 1", poster_path: "/pick1.jpg", rank: 1 },
    { id: pick(2), name: "Pick 2", poster_path: "/pick2.jpg", rank: 2 },
  ];
  const profile = async (viewer: string) => {
    const screen = await loadScreen(viewer, "/people/alice");
    assert.ok(screen.kind === "profile");
    return screen;
  };

  for (const viewer of [alice, ben, cam]) {
    const screen = await profile(viewer);
    assert.deepEqual(screen.topTen, expected);
  }
  const topTenEntries = (
    await db.query("SELECT id::text FROM top_ten_entry WHERE owner_id=$1", [
      alice,
    ])
  ).rows.map((row) => row.id as string);
  // A non-friend gets the list but no entry IDs, discussions, or activity.
  const nonFriend = await profile(cam);
  assert.deepEqual(nonFriend.conversations, []);
  const data = JSON.stringify(nonFriend);
  for (const hidden of [
    ...entries,
    ...topTenEntries,
    "Friends-only discussion",
  ])
    assert.ok(!data.includes(hidden), hidden);
  // The friend's activity is unchanged.
  assert.ok((await profile(ben)).conversations.length >= 2);
  // Another member with no entries shows an empty list.
  const empty = await loadScreen(alice, "/people/dee");
  assert.ok(empty.kind === "profile");
  assert.deepEqual(empty.topTen, []);

  // Blocking in either direction hides the profile and its list. Neither
  // blocking nor unfriending changes the list.
  await changeRelationship(alice, dee, "block");
  await assert.rejects(loadScreen(dee, "/people/alice"), denied.person);
  await changeRelationship(cam, alice, "block");
  await assert.rejects(loadScreen(cam, "/people/alice"), denied.person);
  await changeRelationship(ben, alice, "remove");
  await changeRelationship(alice, dee, "unblock");
  assert.deepEqual((await profile(dee)).topTen, expected);
  assert.deepEqual((await profile(ben)).topTen, expected);
  assert.deepEqual(await list(alice), [pick(1), pick(2)]);
});

test("title pages and feed entries carry the reader's own top 10", async () => {
  await titles();
  const [alice, ben] = [await person("alice"), await person("ben")];
  await friend(alice, ben);
  await fill(alice, 3);
  await updateTitleActivity(ben, pick(2), "recommended", true);
  await updateTitleActivity(ben, pick(5), "recommended", true);

  const page = await loadScreen(alice, `/titles/movie/${100 + 2}`);
  assert.ok(page.kind === "title");
  assert.deepEqual(
    page.topTen.map((entry) => [entry.id, entry.rank]),
    [
      [pick(1), 1],
      [pick(2), 2],
      [pick(3), 3],
    ],
  );
  // Each entry carries the reader's rank for its title, for the confirmation
  // before withdrawing; titles outside the list carry none.
  const ranks = Object.fromEntries(
    (await conversations(alice, { owner: ben })).map((item) => [
      item.title_id,
      item.viewer_top_ten_rank,
    ]),
  );
  assert.deepEqual(ranks, { [pick(2)]: 2, [pick(5)]: null });
  // Ben's own list is empty, so Alice's entries carry no rank for him.
  for (const item of await conversations(ben, { owner: alice }))
    assert.equal(item.viewer_top_ten_rank, null);
});

test("top 10 changes validate their input through the action route", async () => {
  await titles();
  const alice = await person("alice");
  const cookie = await cookieFor(alice);
  const post = (data: unknown) =>
    POST(
      new Request("http://localhost:3000/api/screenr/top-ten", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: cookie,
        },
        body: JSON.stringify(data),
      }),
      { params: Promise.resolve({ action: "top-ten" }) },
    );
  for (const change of ["Add", "move", 3, null, undefined]) {
    const response = await post({ title: pick(1), change });
    assert.equal(response.status, 400, JSON.stringify(change));
    assert.deepEqual(await response.json(), {
      error: "Invalid top 10 change.",
    });
  }
  assert.deepEqual(await list(alice), []);
  for (const index of [1, 2]) {
    const added = await post({ title: pick(index), change: "add" });
    assert.equal(added.status, 200);
    assert.deepEqual(await added.json(), { ok: true });
  }
  assert.equal((await post({ title: pick(2), change: "up" })).status, 200);
  assert.deepEqual(await list(alice), [pick(2), pick(1)]);
  // Moving to a rank needs a whole-number rank.
  for (const rank of ["1", 1.5, undefined]) {
    const response = await post({ title: pick(1), change: "move", rank });
    assert.equal(response.status, 400, JSON.stringify(rank));
  }
  assert.equal(
    (await post({ title: pick(1), change: "move", rank: 1 })).status,
    200,
  );
  assert.deepEqual(await list(alice), [pick(1), pick(2)]);
  assert.equal((await post({ title: pick(2), change: "remove" })).status, 200);
  assert.deepEqual(await list(alice), [pick(1)]);
  assert.deepEqual(await actions(alice, pick(2)), ["recommended"]);
  await fill(alice, 10);
  const replaced = await post({
    title: pick(11),
    change: "add",
    replace: pick(1),
  });
  assert.equal(replaced.status, 200);
  assert.equal((await list(alice)).at(-1), pick(11));
});

test("top 10 entries track added vs moved, keep their rank after shifts, and follow the withdrawn-entry lifecycle", async () => {
  await titles();
  const [alice, ben] = [await person("alice"), await person("ben")];
  await friend(alice, ben);

  // Adding a title that wasn't recommended combines Recommend and top 10 in
  // one card, held by Recommend, on the friends feed, profile, and title page.
  await updateTopTen(alice, pick(1), "add");
  await updateTopTen(alice, pick(2), "add");
  for (const path of [
    "/?before=now",
    "/people/alice?before=now",
    `/titles/movie/${100 + 2}`,
  ]) {
    const screen = (await loadScreen(ben, path)) as unknown as {
      conversations: Awaited<ReturnType<typeof conversations>>;
    };
    const card = screen.conversations.find((c) => c.title_id === pick(2))!;
    assert.equal(card.item_type, "recommended");
    assert.equal(card.combined.length, 1);
    assert.equal(card.combined[0].item_type, "top_ten");
    assert.equal(card.combined[0].top_ten_rank, 2);
    assert.equal(card.combined[0].top_ten_added, true);
  }

  // Moving right after adding updates the same entry's rank and stays "added".
  const firstEntryId = (
    await db.query<{ id: string }>(
      "SELECT id::text FROM top_ten_entry WHERE owner_id=$1 AND title_id=$2",
      [alice, pick(2)],
    )
  ).rows[0].id;
  await updateTopTen(alice, pick(2), "up");
  let feed = await conversations(ben, { owner: alice });
  const movedEarly = feed.find((c) => c.title_id === pick(2))!;
  assert.equal(movedEarly.combined[0].id, firstEntryId);
  assert.equal(movedEarly.combined[0].top_ten_rank, 1);
  assert.equal(movedEarly.combined[0].top_ten_added, true);
  // Shifted pick(1) keeps its recorded rank (#1), though the list now has it at #2.
  const shifted = feed.find((c) => c.title_id === pick(1))!;
  assert.equal(shifted.combined[0].top_ten_rank, 1);

  // Moving more than 24 hours after adding reuses the entry as "moved", alone
  // apart from the older Recommend.
  await db.query(
    `UPDATE feed_item SET activity_at=activity_at-interval '3 days',created_at=created_at-interval '3 days'
     WHERE owner_id=$1`,
    [alice],
  );
  await db.query(
    `UPDATE top_ten_entry SET activity_at=activity_at-interval '3 days',
       added_at=added_at-interval '3 days',created_at=created_at-interval '3 days'
     WHERE owner_id=$1`,
    [alice],
  );
  await updateTopTen(alice, pick(1), "up");
  feed = await conversations(ben, { title: pick(1) });
  const standalone = feed.find((c) => c.item_type === "top_ten")!;
  assert.equal(standalone.top_ten_rank, 1);
  assert.equal(standalone.top_ten_added, false);
  assert.deepEqual(standalone.combined, []);

  // Moving a pre-existing list entry (no top_ten_entry row yet) creates a
  // "moved" entry.
  await updateTitleActivity(alice, pick(3), "recommended", true);
  await db.query(
    "INSERT INTO top_ten(owner_id,title_id,rank) VALUES($1,$2,3)",
    [alice, pick(3)],
  );
  await db.query(
    "UPDATE feed_item SET activity_at=activity_at-interval '3 days' WHERE owner_id=$1 AND title_id=$2",
    [alice, pick(3)],
  );
  await updateTopTen(alice, pick(3), "move", { rank: 1 });
  const preExisting = (await conversations(ben, { title: pick(3) })).find(
    (c) => c.item_type === "top_ten",
  )!;
  assert.equal(preExisting.top_ten_rank, 1);
  assert.equal(preExisting.top_ten_added, false);

  // Removing a title withdraws its top 10 entry: hidden without replies, kept
  // without moving up when it has replies, and reused on a later add.
  await updateTopTen(alice, pick(3), "remove");
  assert.equal(
    (await conversations(ben, { title: pick(3) })).some(
      (c) => c.item_type === "top_ten",
    ),
    false,
  );
  const reply = await addComment(ben, standalone.id, "Great pick!", false);
  const beforeRemove = (
    await db.query<{ activity_at: Date }>(
      "SELECT activity_at FROM top_ten_entry WHERE id=$1",
      [standalone.id],
    )
  ).rows[0].activity_at;
  await updateTopTen(alice, pick(1), "remove");
  const withdrawn = (await conversations(ben, { title: pick(1) })).find(
    (c) => c.id === standalone.id,
  )!;
  assert.equal(withdrawn.active, false);
  assert.equal(withdrawn.comments[0].id, reply);
  assert.deepEqual(
    (
      await db.query<{ activity_at: Date }>(
        "SELECT activity_at FROM top_ten_entry WHERE id=$1",
        [standalone.id],
      )
    ).rows[0].activity_at,
    beforeRemove,
  );
  // Re-adding reuses the same entry with its reply and marks it added.
  await updateTopTen(alice, pick(1), "add");
  const restored = (await conversations(ben, { title: pick(1) })).find(
    (c) => c.id === standalone.id,
  )!;
  assert.equal(restored.active, true);
  assert.equal(restored.top_ten_added, true);
  assert.equal(restored.top_ten_rank, 2);
  assert.equal(restored.comments[0].id, reply);

  // Withdrawing Recommend or switching to Want to watch withdraws the top 10
  // entry too.
  await updateTitleActivity(alice, pick(1), "recommended", false);
  const afterWithdraw = (await conversations(ben, { title: pick(1) })).find(
    (c) => c.id === standalone.id,
  )!;
  assert.equal(afterWithdraw.active, false);
  await updateTopTen(alice, pick(1), "add");
  await updateTitleActivity(alice, pick(1), "want_to_watch", true);
  const afterSwitch = (await conversations(ben, { title: pick(1) })).find(
    (c) => c.id === standalone.id,
  )!;
  assert.equal(afterSwitch.active, false);
});
