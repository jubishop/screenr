import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  person,
  friend,
  bearerFor,
  assertRouteError,
} from "./social-fixture";
import {
  action,
  makeKey,
  read,
  readAll,
  send,
  v1,
  withKey,
} from "./member-api-fixture";

// The two member API reads that keep a script's own copy of what the member
// can see (docs/data-and-access.md#activity-reads, issue #936): everything new
// or edited since a time, and the IDs of everything visible now.

const { activityIdLimit, activityOverlap } =
  await import("../../src/server/api-v1-activity");
const { openApiDocument } = await import("../../src/server/api-v1");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const { updateTitleActivity, updateWatchStatus, updateTopTen } =
  await import("../../src/server/title-actions");
const { saveReview } = await import("../../src/server/reviews");
const { createTitleComment, createDiscussionPost, addComment, removeComment } =
  await import("../../src/server/comments");
const { setReaction } = await import("../../src/server/reactions");
const { changeRelationship } = await import("../../src/server/relationships");
useDatabase();
afterEach(refillRequestLimits);

type Named = { kind: string; id: string; updatedAt: string };
type Item = Named & { item: any };
type Activity = { items: Item[]; nextCursor: string | null; nextSince: string };

async function movies(count: number) {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release_date)
    SELECT 'movie:'||n,'movie',n,'Movie '||n,(2000+n)||'-06-01' FROM generate_series(1,$1) n`,
    [count],
  );
}
// Moves everything made so far back by `days`, well before any read's
// overlap, so `since` leaves it out.
async function age(days: number) {
  await db.query("ALTER TABLE recommendation DISABLE TRIGGER USER");
  for (const [table, columns] of Object.entries({
    feed_item: ["created_at", "activity_at"],
    title_comment: ["created_at"],
    watch_progress: ["created_at", "activity_at", "updated_at"],
    review: ["created_at", "activity_at", "updated_at"],
    discussion_post: ["created_at"],
    top_ten_entry: ["created_at", "activity_at", "added_at"],
    comment: ["created_at"],
    reaction: ["created_at", "updated_at"],
    friendship: ["created_at", "accepted_at"],
    not_interested: ["created_at"],
    recommendation: ["created_at", "updated_at", "ended_at"],
  }))
    await db.query(
      `UPDATE ${table} SET ${columns
        .map((column) => `${column}=${column}-$1*interval '1 day'`)
        .join(",")}`,
      [days],
    );
  await db.query("ALTER TABLE recommendation ENABLE TRIGGER USER");
}
const names = (items: Named[]) =>
  items.map((item) => `${item.kind} ${item.id}`).sort();
// Every page of the activity at `query`, with the time to read since next,
// which every page gives.
async function readActivity(key: string, query = "", limit = 3) {
  const items: Item[] = [];
  let cursor: string | null = null;
  let nextSince: string | null = null;
  do {
    refillRequestLimits();
    const page: Activity = await read(
      key,
      `/activity?limit=${limit}${query}${cursor ? `&cursor=${cursor}` : ""}`,
    );
    nextSince ??= page.nextSince;
    assert.equal(page.nextSince, nextSince);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return { items, nextSince: nextSince! };
}

// A script's copy, kept with the two reads alone, as /docs/api describes.
function keepCopy(key: string) {
  const items = new Map<string, Item>();
  const at = ({ kind, id }: Named) => `${kind} ${id}`;
  const keep = (read: Item[]) => {
    for (const item of read) items.set(at(item), item);
  };
  let since: string | null = null;
  return {
    items: () => [...items.values()],
    async update() {
      const recent = await readActivity(key, since ? `&since=${since}` : "");
      keep(recent.items);
      since = recent.nextSince;
      const visible = await readAll<Named>(key, "/activity/ids", 4);
      const listed = new Set(visible.map(at));
      const removed = [...items.keys()].filter((name) => !listed.has(name));
      for (const name of removed) items.delete(name);
      const lacking = visible.filter(
        (item) => items.get(at(item))?.updatedAt !== item.updatedAt,
      );
      if (lacking.length) {
        const [oldest] = lacking.map((item) => item.updatedAt).sort();
        keep((await readActivity(key, `&since=${oldest}`)).items);
      }
      return {
        recent: names(recent.items),
        removed: removed.sort(),
        lacking: names(lacking),
      };
    },
  };
}
// Items without what they tell of other things as of their read: counts,
// reactions, and the member's own answers to a recommended title.
const settled = (items: Item[]) =>
  items
    .map(({ item, ...named }) => {
      const { commentCount, reactions, viewer, ...own } = item;
      return { ...named, item: own };
    })
    .sort((a, b) => (`${a.kind} ${a.id}` < `${b.kind} ${b.id}` ? -1 : 1));

// Alice, her friend Ben, his friend Cam, and Dee, whom no one knows yet, with
// each kind of item among them.
async function circle() {
  await movies(9);
  const [alice, ben, cam, dee] = await Promise.all(
    ["alice", "ben", "cam", "dee"].map((name) => person(name)),
  );
  await friend(alice, ben);
  await friend(ben, cam);
  const token = await bearerFor(alice);
  const { key } = await makeKey(alice, token);
  const post = await createDiscussionPost(ben, "Movie night?", false);
  const review = await saveReview(ben, "movie:1", 4, "Good.", false);
  const own = await updateTitleActivity(alice, "movie:2", "recommended", true);
  await updateWatchStatus(alice, "movie:3", "want_to_watch");
  await updateWatchStatus(ben, "movie:3", "watching");
  await updateTopTen(ben, "movie:4", "add");
  await createTitleComment(ben, "movie:5", "First!", false);
  const cams = await addComment(cam, post, "Yes!", false);
  const bens = await addComment(ben, post, "Friday.", false);
  await addComment(alice, review, "Agreed.", false);
  await setReaction(alice, post, null, "love");
  await setReaction(alice, post, cams, "like");
  await updateWatchStatus(alice, "movie:6", "not_interested");
  await send(key, "POST", "/me/recommendations", {
    recommendations: [{ title: "movie:7", reason: "You liked Movie 2." }],
  });
  // What alice can't see: a friend's private answers and own reactions, and
  // the entries and friendships of people she isn't friends with.
  await updateWatchStatus(ben, "movie:7", "not_interested");
  await setReaction(ben, own, null, "wow");
  await createDiscussionPost(cam, "Only ben sees this.", false);
  const dees = await createDiscussionPost(dee, "Hi, anyone?", false);
  return {
    alice,
    ben,
    cam,
    dee,
    token,
    key,
    post,
    review,
    bens,
    cams,
    dees,
  };
}

test("activity holds every kind the member can see, as its own list gives it", async () => {
  const { key, post, cams, ben } = await circle();
  const { items } = await readActivity(key);
  const entries = await readAll(key, "/feed");
  const replies: any[] = [];
  for (const entry of entries)
    replies.push(...(await read(key, `/entries/${entry.id}/comments`)).items);
  const lists = {
    entry: entries,
    reply: replies,
    reaction: await readAll(key, "/me/reactions"),
    friendship: await readAll(key, "/me/friends"),
    not_interested: await readAll(key, "/me/not-interested"),
    recommendation: await readAll(key, "/me/recommendations"),
  };
  const id = {
    entry: (item: any) => item.id,
    reply: (item: any) => item.id,
    reaction: (item: any) => item.commentId ?? item.entryId,
    friendship: (item: any) => item.person.userId,
    not_interested: (item: any) => item.title.id,
    recommendation: (item: any) => item.id,
  };
  const byName = (a: Named, b: Named) =>
    `${a.kind} ${a.id}` < `${b.kind} ${b.id}` ? -1 : 1;
  assert.deepEqual(
    [...items].sort(byName),
    Object.entries(lists)
      .flatMap(([kind, listed]) =>
        listed.map((item) => ({
          kind,
          id: id[kind as keyof typeof id](item),
          updatedAt: item.updatedAt ?? item.createdAt,
          item,
        })),
      )
      .sort(byName),
  );
  assert.deepEqual(
    Object.entries(lists).map(([kind, listed]) => [kind, listed.length]),
    [
      ["entry", 8],
      ["reply", 3],
      ["reaction", 2],
      ["friendship", 1],
      ["not_interested", 1],
      ["recommendation", 1],
    ],
  );
  assert.ok(names(items).includes(`reaction ${post}`));
  assert.ok(names(items).includes(`reaction ${cams}`));
  assert.ok(names(items).includes(`friendship ${ben}`));

  // Newest first, whatever the page size.
  const times = items.map((item) => item.updatedAt);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.deepEqual((await readActivity(key, "", 200)).items, items);
  // The IDs name the same items with the same times, by kind and ID.
  const visible = await readAll<Named>(key, "/activity/ids", 4);
  assert.deepEqual(
    visible,
    [...items]
      .map(({ kind, id, updatedAt }) => ({ kind, id, updatedAt }))
      .sort((a, b) => (`${a.kind}:${a.id}` < `${b.kind}:${b.id}` ? -1 : 1)),
  );
  assert.deepEqual((await read(key, "/activity/ids")).items, visible);
});

// A generated client can take the first shape an item fits, and an entry or a
// recommendation has every field that a Not interested title needs too.
test("each item's own shape is the first it fits in the API description", async () => {
  const { key } = await circle();
  const document = openApiDocument() as any;
  const page =
    document.paths["/activity"].get.responses["200"].content["application/json"]
      .schema;
  const { kind, item } = page.properties.items.items.properties;
  const shapes = item.anyOf.map((shape: any) =>
    shape.$ref
      ? document.components.schemas[shape.$ref.split("/").at(-1)]
      : shape,
  );
  const { items } = await readActivity(key);
  assert.deepEqual(new Set(items.map((read) => read.kind)), new Set(kind.enum));
  for (const read of items) {
    const fits = shapes.findIndex((shape: any) =>
      shape.required.every((field: string) => field in read.item),
    );
    assert.equal(kind.enum[fits], read.kind);
  }
});

test("a copy kept with the two reads matches a full read after each change", async () => {
  const { alice, ben, cam, dee, token, key, post, review, bens, cams, dees } =
    await circle();
  const old = await saveReview(dee, "movie:8", 5, "A classic.", false);
  const reply = await addComment(dee, old, "Still is.", false);
  await age(30);
  const copy = keepCopy(key);
  const matches = async () =>
    assert.deepEqual(
      settled(copy.items()),
      settled((await readActivity(key)).items),
    );
  // The first update reads everything, and one with nothing new, nothing.
  assert.equal((await copy.update()).recent.length, 16);
  await matches();
  assert.deepEqual(await copy.update(), {
    recent: [],
    removed: [],
    lacking: [],
  });

  // A new item, and one that comes with it.
  const recommend = await updateTitleActivity(
    ben,
    "movie:9",
    "recommended",
    true,
  );
  const seen = await addComment(cam, recommend, "Seen it.", false);
  assert.deepEqual((await copy.update()).recent, [
    `entry ${recommend}`,
    `reply ${seen}`,
  ]);
  await matches();

  // Edits to old items: a review, a reaction, and a note in the app.
  await saveReview(ben, "movie:1", 5, "Better than good.", false);
  await setReaction(alice, post, null, "wow");
  const [recommendation] = await readAll(key, "/me/recommendations");
  const noted = await action("recommendation-note", token, {
    id: recommendation.id,
    note: "Not my thing.",
  });
  assert.equal(noted.status, 200, await noted.clone().text());
  const edited = await copy.update();
  for (const name of [
    `entry ${review}`,
    `reaction ${post}`,
    `recommendation ${recommendation.id}`,
  ])
    assert.ok(edited.recent.includes(name), name);
  assert.deepEqual([edited.removed, edited.lacking], [[], []]);
  await matches();
  const kept = (kind: string, id: string) =>
    copy.items().find((item) => item.kind === kind && item.id === id)?.item;
  assert.equal(kept("entry", review).body, "Better than good.");
  assert.equal(kept("recommendation", recommendation.id).note, "Not my thing.");

  // Deletions: a reply, a Recommend whose reply still shows, and an answer.
  await removeComment(ben, bens);
  await updateTitleActivity(ben, "movie:9", "recommended", false);
  await updateWatchStatus(alice, "movie:6", null);
  assert.deepEqual((await copy.update()).removed, [
    `entry ${recommend}`,
    "not_interested movie:6",
    `reply ${bens}`,
  ]);
  await matches();
  assert.equal(kept("reply", seen).entryId, recommend);

  // A block hides a friend of a friend's replies, with the member's own
  // reactions to them.
  await changeRelationship(alice, cam, "block");
  assert.deepEqual(
    (await copy.update()).removed,
    [`reaction ${cams}`, `reply ${cams}`, `reply ${seen}`].sort(),
  );
  await matches();

  // A new friend's older activity keeps its time, so only the IDs show it.
  await friend(alice, dee);
  const befriended = await copy.update();
  assert.ok(befriended.recent.includes(`friendship ${dee}`));
  assert.ok(!befriended.recent.includes(`entry ${old}`));
  assert.deepEqual(
    befriended.lacking,
    [`entry ${old}`, `entry ${dees}`, `reply ${reply}`].sort(),
  );
  assert.equal(kept("entry", old).body, "A classic.");
  await matches();

  // Unfriending takes everything of theirs, and what alice did with it.
  await changeRelationship(ben, alice, "remove");
  await copy.update();
  await matches();
  assert.deepEqual(
    new Set(
      copy
        .items()
        .filter((item) => item.kind === "entry")
        .map((item) => item.item.author.username),
    ),
    new Set(["alice", "dee"]),
  );
  assert.equal(kept("friendship", ben), undefined);
});

test("a change that commits during a read shows in the next one", async () => {
  const { ben, key, review } = await circle();
  await age(30);
  // Ben's post takes its time when its transaction begins, before the read,
  // and commits between the read's pages.
  const client = await db.connect();
  let late: string;
  let first: Activity;
  try {
    await client.query("BEGIN");
    late = (
      await client.query<{ id: string }>(
        "INSERT INTO discussion_post(id,owner_id,body) VALUES(gen_random_uuid(),$1,'Late') RETURNING id",
        [ben],
      )
    ).rows[0].id;
    first = await read(key, "/activity?limit=2");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  const ids = await read<{ items: Named[]; nextCursor: string }>(
    key,
    "/activity/ids?limit=1",
  );
  // An edit moves an old review ahead of the pages still to come.
  await saveReview(ben, "movie:1", 5, "Better.", false);
  const items = [...first.items];
  for (let cursor = first.nextCursor; cursor;) {
    const page: Activity = await read(
      key,
      `/activity?limit=5&cursor=${cursor}`,
    );
    assert.equal(page.nextSince, first.nextSince);
    items.push(...page.items);
    cursor = page.nextCursor;
  }
  assert.ok(!names(items).includes(`entry ${late}`));
  assert.ok(!names(items).includes(`entry ${review}`));

  const next = await readActivity(key, `&since=${first.nextSince}`);
  assert.deepEqual(
    names(next.items),
    [`entry ${late}`, `entry ${review}`].sort(),
  );
  const [post] = next.items.filter((item) => item.id === late);
  // The post is from before the read, which its overlap covers.
  const began = Date.parse(first.nextSince) + activityOverlap;
  assert.ok(Date.parse(post.updatedAt) <= began, `${post.updatedAt} ${began}`);
  assert.ok(Math.abs(Date.now() - began) < activityOverlap);
  // The rest of the IDs still name the review that the edit moved.
  const rest = await read<{ items: Named[] }>(
    key,
    `/activity/ids?cursor=${ids.nextCursor}`,
  );
  assert.ok(names([...ids.items, ...rest.items]).includes(`entry ${review}`));
});

test("the two reads refuse what they can't read", async () => {
  await movies(1);
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  for (const n of ["recommended", "want_to_watch"] as const)
    await updateTitleActivity(alice, "movie:1", n, true);
  await createDiscussionPost(alice, "Hello", false);
  const refuses = async (path: string, message: string) =>
    assertRouteError(await v1(path, withKey(key)), { status: 400, message });
  await refuses(
    "/activity?limit=201",
    "Give limit as a whole number from 1 to 200.",
  );
  await refuses(
    `/activity/ids?limit=${activityIdLimit + 1}`,
    `Give limit as a whole number from 1 to ${activityIdLimit}.`,
  );
  assert.equal(
    (await read(key, `/activity/ids?limit=${activityIdLimit}`)).nextCursor,
    null,
  );
  await refuses(
    "/activity?since=yesterday",
    "Give since as an ISO 8601 time, such as 2026-12-01T00:00:00Z.",
  );
  // Each list's cursors are its own.
  const cursors: { path: string; cursor: string }[] = [];
  for (const path of ["/activity", "/activity/ids", "/feed"])
    cursors.push({
      path,
      cursor: (await read(key, `${path}?limit=1`)).nextCursor,
    });
  for (const { path } of cursors)
    for (const { path: other, cursor } of cursors)
      if (other !== path)
        await refuses(
          `${path}?cursor=${cursor}`,
          "Invalid cursor. Use the nextCursor of a page.",
        );
});
