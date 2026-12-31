import { test, afterEach, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  person,
  friend,
  tallies,
  assertRouteError,
} from "./social-fixture";
import { makeKey, read, readAll, v1, withKey } from "./member-api-fixture";

// The member API's reads (docs/data-and-access.md#member-api-reads, issue #901):
// pages and cursors, `since` and `until` by each item's last edit, the app's
// access rules, and a read for every route the API declares.

const { v1Routes } = await import("../../src/server/api-v1");
const { itemSchemas } = await import("../../src/server/api-v1-items");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const {
  updateTitleActivity,
  updateWatchStatus,
  setFinishedDate,
  updateTopTen,
} = await import("../../src/server/title-actions");
const { saveReview } = await import("../../src/server/reviews");
const { createTitleComment, createDiscussionPost, addComment, removeComment } =
  await import("../../src/server/comments");
const { setReaction } = await import("../../src/server/reactions");
const { changeRelationship } = await import("../../src/server/relationships");
const { reportContent } = await import("../../src/server/reports");
const { createInvitation } = await import("../../src/server/invitations");
useDatabase();
afterEach(() => {
  mock.restoreAll();
  refillRequestLimits();
});

// Stored movies movie:1 through movie:`count`, named Movie 1 and so on,
// released in 2001 and on.
async function movies(count: number) {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release_date)
    SELECT 'movie:'||n,'movie',n,'Movie '||n,(2000+n)||'-06-01' FROM generate_series(1,$1) n`,
    [count],
  );
}
async function show(id: number) {
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name,release_date) VALUES($1,'tv',$2,$3,'2019-01-01')",
    [`tv:${id}`, id, `Show ${id}`],
  );
}
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
// Moves a row's times back, as if it was made and last changed `hours` ago.
async function age(table: string, id: string, hours: number, columns: string) {
  await db.query(
    `UPDATE ${table} SET ${columns
      .split(",")
      .map((column) => `${column}=$2`)
      .join(",")} WHERE id=$1`,
    [id, hoursAgo(hours)],
  );
}
const ids = (items: { id: string }[]) => items.map((item) => item.id);
const invalid = (message: string) => ({ status: 400, message });

test("a list pages newest first with a stable cursor, even as new items arrive", async () => {
  await movies(6);
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  const entries: string[] = [];
  for (let n = 1; n <= 5; n++)
    entries.push(
      await updateTitleActivity(alice, `movie:${n}`, "recommended", true),
    );
  // Movie 1 is oldest, and 2 and 3 share a time, which their IDs order.
  for (const [index, id] of entries.entries())
    await age("feed_item", id, 10 - index, "created_at,activity_at");
  await db.query(
    "UPDATE feed_item SET created_at=$2,activity_at=$2 WHERE id=ANY($1::uuid[])",
    [[entries[1], entries[2]], hoursAgo(8.5)],
  );
  const tied = [entries[1], entries[2]].sort().reverse();
  const newestFirst = [entries[4], entries[3], ...tied, entries[0]];
  assert.deepEqual(ids(await readAll(key, "/me/recommends", 2)), newestFirst);
  assert.deepEqual(ids(await readAll(key, "/me/recommends", 1)), newestFirst);

  const first = await read(key, "/me/recommends?limit=2");
  assert.deepEqual(ids(first.items), newestFirst.slice(0, 2));
  assert.equal(typeof first.nextCursor, "string");
  // A new Recommend comes first, so the next page is unchanged.
  const newest = await updateTitleActivity(
    alice,
    "movie:6",
    "recommended",
    true,
  );
  const second = await read(
    key,
    `/me/recommends?limit=2&cursor=${first.nextCursor}`,
  );
  assert.deepEqual(ids(second.items), newestFirst.slice(2, 4));
  const last = await read(
    key,
    `/me/recommends?limit=2&cursor=${second.nextCursor}`,
  );
  assert.deepEqual(ids(last.items), newestFirst.slice(4));
  assert.equal(last.nextCursor, null);
  // The whole list holds 50 by default.
  const all = await read(key, "/me/recommends");
  assert.deepEqual(ids(all.items), [newest, ...newestFirst]);
  assert.equal(all.nextCursor, null);

  for (const query of ["limit=0", "limit=201", "limit=1.5", "limit=ten"])
    await assertRouteError(
      await v1(`/me/recommends?${query}`, withKey(key)),
      invalid("Give limit as a whole number from 1 to 200."),
    );
  assert.equal((await read(key, "/me/recommends?limit=200")).items.length, 6);
  for (const cursor of ["nonsense!", "bm90IGpzb24", btoa('["x","y"]')])
    await assertRouteError(
      await v1(`/me/recommends?cursor=${cursor}`, withKey(key)),
      invalid("Invalid cursor. Use the nextCursor of a page."),
    );
});

test("since and until select items by their last edit, including edits to older items", async () => {
  await movies(4);
  await show(9);
  const alice = await person("alice");
  const ben = await person("ben");
  await friend(alice, ben);
  const { key } = await makeKey(alice);
  const old = await saveReview(alice, "movie:1", 4, "Good.", false);
  const older = await saveReview(alice, "movie:2", 3, null, false);
  await age("review", old, 48, "created_at,activity_at,updated_at");
  await age("review", older, 72, "created_at,activity_at,updated_at");
  const dayAgo = hoursAgo(24).toISOString();
  const twoDaysAgo = hoursAgo(60).toISOString();

  assert.deepEqual(
    ids((await read(key, `/me/reviews?since=${dayAgo}`)).items),
    [],
  );
  assert.deepEqual(
    ids((await read(key, `/me/reviews?since=${twoDaysAgo}`)).items),
    [old],
  );
  assert.deepEqual(
    ids((await read(key, `/me/reviews?until=${twoDaysAgo}`)).items),
    [older],
  );
  // Editing the older review moves it into a window after its creation.
  await saveReview(alice, "movie:2", 3, "Better than I said.", false);
  const [edited] = (await read(key, `/me/reviews?since=${dayAgo}`)).items;
  assert.equal(edited.id, older);
  assert.equal(edited.body, "Better than I said.");
  assert.ok(edited.createdAt < twoDaysAgo && edited.updatedAt > dayAgo);
  // `since` holds its time, and `until` stops before its own.
  const exact = edited.updatedAt;
  assert.deepEqual(ids((await read(key, `/me/reviews?since=${exact}`)).items), [
    older,
  ]);
  assert.deepEqual(
    ids(
      (await read(key, `/me/reviews?since=${twoDaysAgo}&until=${exact}`)).items,
    ),
    [old],
  );
  // Saving the same review again is no edit.
  await age("review", older, 30, "updated_at");
  await saveReview(alice, "movie:2", 3, "Better than I said.", false);
  assert.deepEqual(
    ids((await read(key, `/me/reviews?since=${dayAgo}`)).items),
    [],
  );

  // A finished date set on its own edits the status.
  const status = await updateWatchStatus(alice, "movie:3", "finished");
  await age("watch_progress", status!, 48, "created_at,activity_at,updated_at");
  assert.deepEqual(
    ids((await read(key, `/me/watch-statuses?since=${dayAgo}`)).items),
    [],
  );
  await setFinishedDate(alice, "movie:3", "2020-02-02");
  const [finished] = (await read(key, `/me/watch-statuses?since=${dayAgo}`))
    .items;
  assert.equal(finished.id, status);
  assert.equal(finished.status, "finished");
  assert.equal(finished.finishedOn, "2020-02-02");

  // A top 10 place changes when a title above it leaves.
  for (const n of [1, 2, 4]) await updateTopTen(alice, `movie:${n}`, "add");
  await db.query("UPDATE top_ten SET created_at=$1,updated_at=$1", [
    hoursAgo(48),
  ]);
  assert.deepEqual((await read(key, `/me/top-ten?since=${dayAgo}`)).items, []);
  await updateTopTen(alice, "movie:1", "remove");
  const moved = (await read(key, `/me/top-ten?since=${dayAgo}`)).items;
  assert.deepEqual(
    moved.map((place: { title: { id: string }; rank: number }) => [
      place.title.id,
      place.rank,
    ]),
    // Both moved at once, so their IDs order them.
    [
      ["movie:4", 2],
      ["movie:2", 1],
    ],
  );

  // A reaction changes with its kind.
  const bens = await createDiscussionPost(ben, "Hello", false);
  await setReaction(alice, bens, null, "like");
  await db.query("UPDATE reaction SET created_at=$1,updated_at=$1", [
    hoursAgo(72),
  ]);
  assert.deepEqual(
    (await read(key, `/me/reactions?since=${dayAgo}`)).items,
    [],
  );
  await setReaction(alice, bens, null, "love");
  const [reaction] = (await read(key, `/me/reactions?since=${dayAgo}`)).items;
  assert.equal(reaction.entryId, bens);
  assert.equal(reaction.kind, "love");
  assert.ok(reaction.createdAt < twoDaysAgo && reaction.updatedAt > dayAgo);

  for (const [name, value] of [
    ["since", "yesterday"],
    ["since", "2026-02-30"],
    ["until", "2026-12-01T10:00:00"],
  ])
    await assertRouteError(
      await v1(`/me/reviews?${name}=${value}`, withKey(key)),
      invalid(
        `Give ${name} as an ISO 8601 time, such as 2026-12-01T00:00:00Z.`,
      ),
    );
  // A date alone means midnight UTC, and an offset counts.
  assert.equal(
    (
      await v1(
        "/me/reviews?since=2026-12-01&until=2027-01-01T08:00:00%2B08:00",
        withKey(key),
      )
    ).status,
    200,
  );
});

test("reads follow the app's access rules as they run: blocks, unfriending, removal, and reports", async () => {
  await movies(2);
  const alice = await person("alice");
  const ben = await person("ben");
  const cam = await person("cam");
  await friend(alice, ben);
  await friend(ben, cam);
  const { key } = await makeKey(alice);
  const recommend = await updateTitleActivity(
    ben,
    "movie:1",
    "recommended",
    true,
  );
  const post = await createDiscussionPost(ben, "Movie night?", false);
  const comment = await createTitleComment(ben, "movie:2", "Loved it.", false);
  const camsReply = await addComment(cam, post, "Yes!", false);
  const bensReply = await addComment(ben, post, "Great.", false, camsReply);
  const alicesReply = await addComment(alice, recommend, "Agreed.", false);
  await setReaction(cam, post, null, "like");
  await setReaction(alice, post, null, "love");
  await setReaction(cam, post, bensReply, "haha");

  assert.deepEqual(
    new Set(ids(await readAll(key, "/feed"))),
    new Set([recommend, post, comment]),
  );
  assert.deepEqual(
    new Set(ids(await readAll(key, "/people/ben/entries"))),
    new Set([recommend, post, comment]),
  );
  const entry = await read(key, `/entries/${post}`);
  assert.equal(entry.commentCount, 2);
  assert.deepEqual(tallies(entry.reactions), [
    { kind: "like", count: 1, reacted: false },
    { kind: "love", count: 1, reacted: true },
  ]);
  // Each names who reacted, a friend of a friend included.
  const camPerson = { userId: cam, username: "cam", displayName: "cam" };
  assert.deepEqual(entry.reactions[0].people, [camPerson]);
  // A friend of a friend takes part in the discussion.
  const replies = await readAll(key, `/entries/${post}/comments`);
  assert.deepEqual(ids(replies), [bensReply, camsReply]);
  assert.equal(replies[0].rootId, camsReply);
  assert.equal(replies[0].addressedTo.username, "cam");
  assert.deepEqual(replies[0].reactions, [
    { kind: "haha", count: 1, reacted: false, people: [camPerson] },
  ]);

  // Blocking a friend of a friend hides their reply, reaction, and name.
  await changeRelationship(alice, cam, "block");
  const afterBlock = await readAll(key, `/entries/${post}/comments`);
  assert.deepEqual(ids(afterBlock), [bensReply]);
  assert.equal(afterBlock[0].addressedTo, null);
  assert.deepEqual(afterBlock[0].reactions, []);
  const blocked = await read(key, `/entries/${post}`);
  assert.equal(blocked.commentCount, 1);
  assert.deepEqual(tallies(blocked.reactions), [
    { kind: "love", count: 1, reacted: true },
  ]);
  await assertRouteError(await v1("/people/cam", withKey(key)), {
    status: 404,
    message: "Person not found.",
  });
  assert.deepEqual(
    (await readAll(key, "/me/blocks")).map((item) => item.person.username),
    ["cam"],
  );

  // A removed reply leaves the discussion and its author's own list.
  await removeComment(ben, bensReply);
  assert.deepEqual(await readAll(key, `/entries/${post}/comments`), []);

  // A reported entry leaves the reporter's reads.
  await reportContent(alice, { item: comment, reason: "spam" });
  assert.deepEqual(
    new Set(ids(await readAll(key, "/feed"))),
    new Set([recommend, post]),
  );
  await assertRouteError(await v1(`/entries/${comment}`, withKey(key)), {
    status: 404,
    message: "Entry not found.",
  });

  // Unfriending ends access to entries and their replies, alice's own too,
  // but not to the profile or its top 10 and friends.
  assert.deepEqual(ids(await readAll(key, "/me/comments")), [alicesReply]);
  await changeRelationship(ben, alice, "remove");
  assert.deepEqual(await readAll(key, "/feed"), []);
  assert.deepEqual(await readAll(key, "/me/comments"), []);
  assert.deepEqual(await readAll(key, "/me/reactions"), []);
  for (const path of [`/entries/${post}`, `/entries/${post}/comments`])
    await assertRouteError(await v1(path, withKey(key)), {
      status: 404,
      message: "Entry not found.",
    });
  await assertRouteError(await v1("/people/ben/entries", withKey(key)), {
    status: 403,
    message: "Only their friends can see this.",
  });
  const profile = await read(key, "/people/BEN");
  assert.deepEqual(
    { friendship: profile.friendship, canRead: profile.canRead },
    { friendship: "none", canRead: false },
  );
  assert.deepEqual(await readAll(key, "/people/ben/top-ten"), []);
  // Cam, whom alice blocked, leaves ben's friends as she sees them.
  assert.deepEqual(await readAll(key, "/people/ben/friends"), []);
  await assertRouteError(await v1("/people/nobody/friends", withKey(key)), {
    status: 404,
    message: "Person not found.",
  });
});

test("another member's top 10 and friends carry times only to their friends", async () => {
  await movies(3);
  const alice = await person("alice");
  const ben = await person("ben");
  const cam = await person("cam");
  const eve = await person("eve");
  await friend(alice, ben);
  await friend(alice, eve);
  await db.query(
    "UPDATE friendship SET accepted_at=$2 WHERE $1 IN (low_id,high_id) AND $3 IN (low_id,high_id)",
    [alice, hoursAgo(5), ben],
  );
  for (const n of [1, 2, 3]) await updateTopTen(alice, `movie:${n}`, "add");
  // Movie 3 moved last, so the dated list starts with it.
  await db.query(
    "UPDATE top_ten SET updated_at=updated_at+interval '1 minute' WHERE title_id='movie:3'",
  );
  const bens = (await makeKey(ben)).key;
  const cams = (await makeKey(cam)).key;

  // A friend reads the paged, dated lists, newest first.
  const dated = await read(bens, "/people/alice/top-ten?limit=1");
  assert.equal(dated.items[0].title.id, "movie:3");
  assert.ok(dated.items[0].createdAt && dated.items[0].updatedAt);
  assert.equal(typeof dated.nextCursor, "string");
  const friendsSince = await read(bens, "/people/alice/friends");
  assert.deepEqual(
    friendsSince.items.map((item: { person: { username: string } }) => [
      item.person.username,
      typeof (item as { createdAt?: string }).createdAt,
    ]),
    [
      ["eve", "string"],
      ["ben", "string"],
    ],
  );
  assert.deepEqual(
    (
      await read(
        bens,
        `/people/alice/friends?since=${hoursAgo(1).toISOString()}`,
      )
    ).items.map(
      (item: { person: { username: string } }) => item.person.username,
    ),
    ["eve"],
  );

  // Anyone else reads them whole, in the app's order, without times.
  const movie = (n: number) => ({
    id: `movie:${n}`,
    name: `Movie ${n}`,
    year: 2000 + n,
    kind: "movie",
    tmdbId: n,
  });
  assert.deepEqual(await read(cams, "/people/alice/top-ten?limit=1"), {
    items: [1, 2, 3].map((n) => ({ title: movie(n), rank: n })),
    nextCursor: null,
  });
  assert.deepEqual(await read(cams, "/people/alice/friends"), {
    items: [
      { person: { userId: ben, username: "ben", displayName: "ben" } },
      { person: { userId: eve, username: "eve", displayName: "eve" } },
    ],
    nextCursor: null,
  });
  for (const list of ["top-ten", "friends"]) {
    for (const query of [
      `since=${hoursAgo(1).toISOString()}`,
      "until=2030-01-01",
      `cursor=${dated.nextCursor}`,
    ])
      await assertRouteError(
        await v1(`/people/alice/${list}?${query}`, withKey(cams)),
        invalid(
          "Only the person's friends can page this list or read it by time.",
        ),
      );
    await assertRouteError(
      await v1(`/people/alice/${list}?limit=0`, withKey(cams)),
      invalid("Give limit as a whole number from 1 to 200."),
    );
  }
});

test("an entry that its author removed stays readable while it has replies", async () => {
  await movies(1);
  const alice = await person("alice");
  const ben = await person("ben");
  await friend(alice, ben);
  const { key } = await makeKey(alice);
  const comment = await createTitleComment(ben, "movie:1", "First!", false);
  await addComment(alice, comment, "Second.", false);
  await removeComment(ben, comment);
  assert.deepEqual(await readAll(key, "/people/ben/discussions"), []);
  const removed = await read(key, `/entries/${comment}`);
  assert.deepEqual(
    {
      active: removed.active,
      body: removed.body,
      commentCount: removed.commentCount,
    },
    { active: false, body: null, commentCount: 1 },
  );
});

test("a reaction stays in the member's list only while they can open its entry", async () => {
  await movies(2);
  const alice = await person("alice");
  const ben = await person("ben");
  await friend(alice, ben);
  const { key } = await makeKey(alice);
  const quiet = await updateTitleActivity(ben, "movie:1", "recommended", true);
  const discussed = await updateTitleActivity(
    ben,
    "movie:2",
    "recommended",
    true,
  );
  await setReaction(alice, quiet, null, "like");
  await setReaction(alice, discussed, null, "love");
  await addComment(alice, discussed, "Same.", false);
  for (const title of ["movie:1", "movie:2"])
    await updateTitleActivity(ben, title, "recommended", false);

  // A withdrawn Recommend without replies opens for no one, as in the app;
  // one with a reply stays open with its reactions.
  await assertRouteError(await v1(`/entries/${quiet}`, withKey(key)), {
    status: 404,
    message: "Entry not found.",
  });
  assert.equal((await read(key, `/entries/${discussed}`)).active, false);
  assert.deepEqual(
    (await readAll(key, "/me/reactions")).map((item) => item.entryId),
    [discussed],
  );
});

test("each kind of the member's own data has its list", async () => {
  await movies(3);
  await show(9);
  const alice = await person("alice");
  const ben = await person("ben");
  const cam = await person("cam");
  const dee = await person("dee");
  await friend(alice, ben);
  await changeRelationship(cam, alice, "request");
  await changeRelationship(alice, dee, "request");
  const { key } = await makeKey(alice);
  await updateWatchStatus(alice, "movie:1", "not_interested");
  await updateWatchStatus(alice, "movie:2", "want_to_watch");
  await updateWatchStatus(alice, "tv:9", "caught_up");
  const review = await saveReview(alice, "movie:3", 5, "Must see.", true);
  const bens = await createDiscussionPost(ben, "Ask alice", false, [
    { type: "member", start: 4, length: 5, userId: alice },
  ]);
  await addComment(ben, review, "Agreed.", false);
  const invitation = await createInvitation(alice);

  assert.deepEqual(
    (await readAll(key, "/me/not-interested")).map((item) => item.title),
    [{ id: "movie:1", name: "Movie 1", year: 2001, kind: "movie", tmdbId: 1 }],
  );
  assert.deepEqual(
    (await readAll(key, "/me/want-to-watch")).map((item) => item.title.id),
    ["movie:2"],
  );
  const [status] = await readAll(key, "/me/watch-statuses");
  assert.deepEqual(
    { type: status.type, status: status.status, title: status.title.id },
    { type: "progress", status: "caught_up", title: "tv:9" },
  );
  const [reviewed] = await readAll(key, "/me/reviews");
  assert.deepEqual(
    {
      rating: reviewed.rating,
      body: reviewed.body,
      spoiler: reviewed.spoiler,
      author: reviewed.author,
      commentCount: reviewed.commentCount,
    },
    {
      rating: 5,
      body: "Must see.",
      spoiler: true,
      author: { userId: alice, username: "alice", displayName: "alice" },
      commentCount: 1,
    },
  );
  const [mention] = await readAll(key, "/me/mentions");
  assert.deepEqual(
    {
      entryId: mention.entryId,
      commentId: mention.commentId,
      body: mention.body,
    },
    { entryId: bens, commentId: null, body: "Ask alice" },
  );
  assert.deepEqual(mention.mentions, [
    { type: "member", start: 4, length: 5, userId: alice, username: "alice" },
  ]);
  const notifications = await readAll(key, "/me/notifications");
  assert.deepEqual(
    notifications.map((item) => [item.kind, item.actor.username]),
    [
      ["comment", "ben"],
      ["mention", "ben"],
      ["friend_request", "cam"],
      ["friend_accepted", "ben"],
    ],
  );
  assert.deepEqual(
    {
      message: notifications[0].message,
      title: notifications[0].title.id,
      entryId: notifications[0].entryId,
      read: notifications[0].read,
    },
    {
      message: "ben commented on your post about Movie 3.",
      title: "movie:3",
      entryId: review,
      read: false,
    },
  );
  assert.deepEqual(
    (await readAll(key, "/me/friend-requests"))
      .map((item) => [item.person.username, item.direction])
      .sort(),
    [
      ["cam", "incoming"],
      ["dee", "outgoing"],
    ],
  );
  assert.deepEqual(
    (await readAll(key, "/me/friends")).map((item) => item.person.username),
    ["ben"],
  );
  const [invited] = await readAll(key, "/me/invitations");
  assert.deepEqual(
    { id: invited.id, maxUses: invited.maxUses, joined: invited.joined },
    { id: invitation.id, maxUses: 1, joined: [] },
  );
  assert.match(invited.url, /\/join\//);
  const settings = await read(key, "/me/settings");
  assert.equal(settings.email, "alice@example.test");
  assert.equal(settings.pushNotifications.mention, true);
  assert.deepEqual(settings.streamingServices, []);
});

test("title reads name each title by its TMDB details and draw on the catalog's limits", async (t: TestContext) => {
  await movies(1);
  await show(9);
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  await updateTitleActivity(alice, "movie:1", "recommended", true);
  await updateTopTen(alice, "movie:1", "add");
  assert.deepEqual(await read(key, "/titles/movie:1"), {
    id: "movie:1",
    name: "Movie 1",
    year: 2001,
    kind: "movie",
    tmdbId: 1,
    viewer: {
      status: null,
      finishedOn: null,
      recommended: true,
      topTenRank: 1,
    },
  });
  assert.equal((await readAll(key, "/titles/movie:1/entries")).length, 2);
  for (const path of [
    "/titles/film:1",
    "/titles/movie:0/entries",
    "/titles/x/mentions",
  ])
    await assertRouteError(await v1(path, withKey(key)), {
      status: 404,
      message: "Title not found.",
    });

  process.env.TMDB_READ_TOKEN = "member-api-token";
  t.after(() => delete process.env.TMDB_READ_TOKEN);
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/search/multi"))
      return Response.json({
        results: [
          {
            media_type: "movie",
            id: 949,
            title: "Heat",
            release_date: "1995-12-15",
          },
          { media_type: "person", id: 1, name: "Al Pacino" },
          { media_type: "tv", id: 9, name: "Show 9", first_air_date: "" },
        ],
      });
    if (url.pathname.endsWith("/season/1"))
      return Response.json({
        episodes: [{ episode_number: 1, name: "Pilot" }],
      });
    if (url.pathname.endsWith("/tv/9"))
      return Response.json({
        seasons: [
          { season_number: 0, name: "Specials" },
          { season_number: 1, name: "Season 1" },
        ],
      });
    return new Response("{}", { status: 404 });
  });
  assert.deepEqual(await read(key, "/search?q=heat"), {
    items: [
      { id: "movie:949", name: "Heat", year: 1995, kind: "movie", tmdbId: 949 },
      { id: "tv:9", name: "Show 9", year: null, kind: "tv", tmdbId: 9 },
    ],
  });
  assert.deepEqual(await read(key, "/titles/tv:9/seasons"), {
    items: [{ number: 1, name: "Season 1" }],
  });
  assert.deepEqual(await read(key, "/titles/tv:9/seasons/1/episodes"), {
    items: [{ number: 1, name: "Pilot" }],
  });
  await assertRouteError(
    await v1("/titles/tv:9/seasons/first/episodes", withKey(key)),
    invalid("Invalid season."),
  );
  // Each title page of a title never stored asks TMDB, and draws on the
  // member's limit for them; a stored title's doesn't. The clock stands still,
  // so the limit regains nothing.
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (let request = 1; request <= 10; request++)
    await assertRouteError(await v1("/titles/movie:404", withKey(key)), {
      status: 404,
      message: "Title not found.",
    });
  await assertRouteError(await v1("/titles/movie:404", withKey(key)), {
    status: 429,
    message: "Too many tries. Wait a moment, then try again.",
  });
  assert.equal((await v1("/titles/movie:1", withKey(key))).status, 200);
});

test("rankings, Watch together, and photos read as the app does", async () => {
  await movies(3);
  const alice = await person("alice");
  const ben = await person("ben");
  const cam = await person("cam");
  await friend(alice, ben);
  await friend(ben, cam);
  const { key } = await makeKey(alice);
  await updateTopTen(ben, "movie:1", "add");
  await updateWatchStatus(ben, "movie:2", "want_to_watch");
  await updateWatchStatus(alice, "movie:2", "want_to_watch");
  await updateWatchStatus(cam, "movie:3", "want_to_watch");

  const movie = (n: number) => ({
    id: `movie:${n}`,
    name: `Movie ${n}`,
    year: 2000 + n,
    kind: "movie",
    tmdbId: n,
  });
  const bens = { username: "ben", displayName: "ben" };
  assert.deepEqual(await read(key, "/me/friends-recommend"), {
    items: [{ title: movie(1), recommendedBy: [{ ...bens, rank: 1 }] }],
  });
  // Alice already wants Movie 2, and one friend of a friend names no one.
  assert.deepEqual(await read(key, "/me/title-suggestions"), {
    items: [
      {
        title: movie(1),
        recommendedBy: [{ ...bens, rank: 1 }],
        wantedBy: [],
        watchingBy: [],
        friendsOfFriends: { recommended: 0, wanted: 0, watching: 0 },
      },
    ],
  });
  assert.deepEqual(await read(key, "/me/people-suggestions"), {
    items: [
      {
        person: { userId: cam, username: "cam", displayName: "cam" },
        mutualFriends: [{ userId: ben, username: "ben", displayName: "ben" }],
      },
    ],
  });
  assert.deepEqual(await read(key, "/people/ben/watch-together"), {
    items: [movie(2)],
  });
  await assertRouteError(await v1("/people/cam/watch-together", withKey(key)), {
    status: 403,
    message: "Only their friends can see this.",
  });

  const image = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  await db.query(
    `INSERT INTO profile_photo(user_id,image,content_type,version,source)
    VALUES($1,$2,'image/jpeg','0123456789abcdef','upload')`,
    [cam, image],
  );
  // Any member who can see cam can read her photo.
  const photo = await v1("/people/cam/photo", withKey(key));
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get("Content-Type"), "image/jpeg");
  assert.equal(photo.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), image);
  await assertRouteError(await v1("/people/ben/photo", withKey(key)), {
    status: 404,
    message: "They have no photo.",
  });
  await changeRelationship(cam, alice, "block");
  await assertRouteError(await v1("/people/cam/photo", withKey(key)), {
    status: 404,
    message: "Person not found.",
  });
});

// A request for each route, with values that name something real.
const examples: Record<string, string> = {
  "/feed": "/feed",
  "/search": "/search?q=x",
  "/people/{username}": "/people/ben",
  "/entries/{entry}": "/entries/{entry}",
  "/entries/{entry}/comments": "/entries/{entry}/comments",
  "/titles/{title}": "/titles/movie:1",
  "/titles/{title}/entries": "/titles/movie:1/entries",
  "/titles/{title}/mentions": "/titles/movie:1/mentions",
  "/titles/{title}/seasons": "/titles/tv:9/seasons",
  "/titles/{title}/seasons/{season}/episodes":
    "/titles/tv:9/seasons/1/episodes",
};

test("every route answers a key's request with what it declares", async (t: TestContext) => {
  await movies(1);
  await show(9);
  const alice = await person("alice");
  const ben = await person("ben");
  await friend(alice, ben);
  const { key } = await makeKey(alice);
  const entry = await updateTitleActivity(ben, "movie:1", "recommended", true);
  process.env.TMDB_READ_TOKEN = "member-api-token";
  t.after(() => delete process.env.TMDB_READ_TOKEN);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ results: [], seasons: [], episodes: [] }),
  );
  await db.query(
    `INSERT INTO profile_photo(user_id,image,content_type,version,source)
    VALUES($1,'\\xffd8ff'::bytea,'image/png','0123456789abcdef','upload')`,
    [ben],
  );
  // tests/app/member-api-writes.test.ts sends each write.
  for (const route of v1Routes.filter((route) => route.method === "GET")) {
    refillRequestLimits();
    const example = (examples[route.path] ?? route.path)
      .replace("{username}", "ben")
      .replace("{entry}", entry);
    assert.doesNotMatch(example, /[{}]/, `${route.path} needs an example`);
    if (route.image) {
      const response = await v1(example, withKey(key));
      assert.equal(response.status, 200, route.path);
      assert.equal(response.headers.get("Content-Type"), "image/png");
      continue;
    }
    const body = await read(key, example);
    // A response that names a component answers the component's fields.
    const { $ref } = route.response as { $ref?: string };
    const schema = (
      $ref
        ? itemSchemas[$ref.replace("#/components/schemas/", "")]
        : route.response
    ) as { required?: string[] };
    assert.ok(schema, `${route.path} declares a known component`);
    for (const field of schema.required ?? [])
      assert.ok(field in body, `${route.path} answers ${field}`);
    // A list's request names a page.
    if (route.query?.some((parameter) => parameter.name === "cursor"))
      assert.ok(
        (
          await read(
            key,
            `${example}${example.includes("?") ? "&" : "?"}limit=1`,
          )
        ).items.length <= 1,
      );
  }
});
