import { test, afterEach, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import {
  useDatabase,
  db,
  person,
  friend,
  bearerFor,
  assertRouteError,
} from "./social-fixture";
import { send, v1, withKey } from "./member-api-fixture";
import { hang } from "./process-waits";
import type { WriteAction } from "../../src/server/actions";

// The member API's writes (docs/data-and-access.md#member-api-writes, issue
// #902): each one changes the database exactly as the app action it stands
// for does, answers with what it changed in the reads' shapes, refuses as
// the apps do, and shares the apps' write limit and write lock. The apps'
// account control has no write. An agent's recommendations, which no app
// makes, and the member's answers to them, which no key makes, are in
// recommendations.test.ts.

const actionRoute = await import("../../src/app/api/screenr/[action]/route");
const { findV1Route, v1Routes } = await import("../../src/server/api-v1");
const { itemSchemas } = await import("../../src/server/api-v1-items");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const { unseal } = await import("../../src/server/sealing");
const { domainLock } = await import("../../src/server/db");
const { saveActivityNotifications } =
  await import("../../src/server/friend-activity");
const { updateTitleActivity, updateWatchStatus, updateTopTen } =
  await import("../../src/server/title-actions");
const { saveReview } = await import("../../src/server/reviews");
const { createDiscussionPost, addComment } =
  await import("../../src/server/comments");
const { setReaction } = await import("../../src/server/reactions");
const { changeRelationship } = await import("../../src/server/relationships");
const { createInvitation } = await import("../../src/server/invitations");
const { uploadPhoto } = await import("../../src/server/photos");

const reset = 'TRUNCATE "user", verification, title RESTART IDENTITY CASCADE';
useDatabase({ reset });
afterEach(() => {
  mock.restoreAll();
  refillRequestLimits();
});

const origin = "http://localhost:3000";
// Bytes that start like a JPEG, which is all the server checks.
function jpeg(size = 4000, fill = 7) {
  const bytes = Buffer.alloc(size, fill);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
}

// An app action, as the iPhone app sends it with its session token.
function app(token: string, name: string, body: unknown) {
  const image = body instanceof Uint8Array;
  return actionRoute.POST(
    new Request(`${origin}/api/screenr/${name}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(!image && { "Content-Type": "application/json" }),
      },
      body: image ? new Uint8Array(body) : JSON.stringify(body),
    }),
    { params: Promise.resolve({ action: name }) },
  );
}

// A key for `userId` made from known bytes, written straight to the
// database, so making it sends no email.
async function keyFor(userId: string) {
  const key = `screenr_${createHash("sha256").update(userId).digest("base64url")}`;
  await db.query(
    "INSERT INTO api_key(user_id,hash,start) VALUES($1,encode(sha256($2::bytea),'hex'),$3)",
    [userId, key, key.slice(0, 14)],
  );
  return key;
}

// Alice, who makes each change, with her app session and her key; Ben, her
// friend, who follows her activity and has the iPhone app, so her changes
// notify and push to him; and Cam, whom neither knows. Movies 1 to 11 and
// show 9 are stored.
type World = {
  users: { alice: string; ben: string; cam: string };
  token: string;
  key: string;
  ids: Record<string, string>;
};
async function world(prepare?: (world: World) => Promise<unknown>) {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release_date)
    SELECT 'movie:'||n,'movie',n,'Movie '||n,(2000+n)||'-06-01' FROM generate_series(1,11) n
    UNION ALL SELECT 'tv:9','tv',9,'Show 9','2019-01-01'`,
  );
  const users = {
    alice: await person("alice"),
    ben: await person("ben"),
    cam: await person("cam"),
  };
  await friend(users.alice, users.ben);
  await saveActivityNotifications(users.ben, users.alice, true);
  await bearerFor(users.ben);
  await db.query(
    `INSERT INTO push_device(token,user_id,session_id,environment,topic,build)
    SELECT repeat('ab',32),$1,id,'sandbox','com.artisanalsoftware.Screenr',8
    FROM session WHERE "userId"=$1`,
    [users.ben],
  );
  const built: World = {
    users,
    token: await bearerFor(users.alice),
    key: await keyFor(users.alice),
    ids: {},
  };
  await prepare?.(built);
  return built;
}

// Tables that differ between two runs of the same steps by design: sign-in
// state, the key's use, and usage telemetry, since a key's requests
// record no active days or saves, as tests below check; and the
// database-wide change mark, which no reset restarts.
const unlike = [
  "session",
  "verification",
  "login_code_request",
  "api_key",
  "api_key_usage",
  "member_active_day",
  "want_to_watch_save",
  "screen_change",
];
// Every other table's rows, as text with what differs between two runs of
// the same steps named instead: each member's user ID, session IDs, and
// account IDs by their member, and UUIDs, hashes, and times. Email
// payloads are sealed with a random IV, so they're opened.
async function state() {
  const names = new Map<string, string>();
  const { rows: users } = await db.query<{ id: string; name: string }>(
    'SELECT id,name FROM "user"',
  );
  for (const user of users) names.set(user.id, `<${user.name}>`);
  const { rows: sessions } = await db.query<{ id: string; userId: string }>(
    'SELECT id,"userId" FROM session ORDER BY "createdAt",id',
  );
  for (const [index, session] of sessions.entries())
    names.set(session.id, `<session ${index} of ${names.get(session.userId)}>`);
  const { rows: accounts } = await db.query<{
    id: string;
    accountId: string;
    userId: string;
    providerId: string;
  }>('SELECT id,"accountId","userId","providerId" FROM account');
  for (const account of accounts) {
    const of = `${account.providerId} account of ${names.get(account.userId)}`;
    names.set(account.id, `<${of}>`);
    names.set(account.accountId, `<ID of ${of}>`);
  }
  const named = (text: string) => {
    for (const [id, name] of names) text = text.replaceAll(id, name);
    return text
      .replace(/"\d{4}-\d{2}-\d{2}T[^"]*"/g, '"<time>"')
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        "<uuid>",
      )
      .replace(/\b[0-9a-f]{32,}\b/g, "<hash>");
  };
  const { rows: tables } = await db.query<{ name: string }>(
    `SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema='public' AND table_type='BASE TABLE' AND NOT table_name=ANY($1)
    ORDER BY table_name`,
    [unlike],
  );
  const dump: Record<string, string[]> = {};
  for (const { name } of tables) {
    const { rows } = await db.query<{ row: Record<string, unknown> }>(
      `SELECT row_to_json(t) AS row FROM "${name}" t`,
    );
    dump[name] = rows
      .map(({ row }) => {
        if (name === "email_job" && row.payload)
          row.payload = JSON.parse(
            unseal("screenr-email", row.payload as string),
          );
        const text = named(JSON.stringify(row));
        // A pair's lower and higher IDs follow the random user IDs.
        if (!("low_id" in row)) return text;
        const pair = JSON.parse(text);
        [pair.low_id, pair.high_id] = [pair.low_id, pair.high_id].sort();
        return JSON.stringify(pair);
      })
      .sort();
  }
  return dump;
}

// The fields a declared answer requires, through `$ref` and `allOf`.
function required(schema?: Record<string, unknown>): string[] {
  if (!schema) return [];
  if (typeof schema.$ref === "string")
    return required(itemSchemas[schema.$ref.split("/").at(-1)!]);
  if (Array.isArray(schema.allOf)) return schema.allOf.flatMap(required);
  return (schema.required as string[] | undefined) ?? [];
}

// The writes the cases below send, by operation ID.
const sent = new Set<string>();

type Change = {
  // Steps after the world's, the same in both runs.
  prepare?: (world: World) => Promise<unknown>;
  // The app action and its body.
  app: (world: World) => [WriteAction, unknown];
  // The member API write: its method, path, and body.
  api: (world: World) => [string, string, unknown?];
  // Rows that may differ, with why: each run's row as it compares.
  except?: (table: string, row: string) => string;
};
// Runs the app action, then from an empty database the same steps with the
// member API write instead, and checks that both changed the database alike
// and the write answered what its route declares. Returns its answer.
async function sameChange(change: Change) {
  const states = [];
  let answer: unknown;
  for (const via of ["app", "api"] as const) {
    await db.query(reset);
    refillRequestLimits();
    const built = await world(change.prepare);
    if (via === "app") {
      const [name, body] = change.app(built);
      const response = await app(built.token, name, body);
      assert.equal(response.status, 200, await response.clone().text());
    } else {
      const [method, path, body] = change.api(built);
      const found = findV1Route(path.slice(1).split("/"), method);
      assert.ok("route" in found, `${method} ${path} is declared`);
      sent.add(found.route.operationId);
      const response = await v1(path, withKey(built.key), method, body);
      const status = found.route.status ?? 200;
      assert.equal(response.status, status, await response.clone().text());
      if (status === 204) assert.equal(await response.text(), "");
      else {
        answer = await response.json();
        for (const field of required(found.route.response))
          assert.ok(field in (answer as object), `${path} answers ${field}`);
      }
    }
    const dump = await state();
    if (change.except)
      for (const [table, rows] of Object.entries(dump))
        dump[table] = rows.map((row) => change.except!(table, row)).sort();
    states.push(dump);
  }
  assert.deepEqual(states[1], states[0]);
  return answer as any;
}

// Ben's post, with a reply of his.
async function bensPost(world: World) {
  world.ids.post = await createDiscussionPost(
    world.users.ben,
    "What should I watch?",
    false,
  );
  world.ids.reply = await addComment(
    world.users.ben,
    world.ids.post,
    "Anything but Movie 3.",
    false,
  );
}
const title = (id: string) => ({ title: id });

const changes: Record<string, Change> = {
  "a finished status with its date": {
    app: () => [
      "watch-status",
      { title: "movie:1", status: "finished", finishedOn: "2026-12-01" },
    ],
    api: () => [
      "PUT",
      "/titles/movie:1/status",
      { status: "finished", finishedOn: "2026-12-01" },
    ],
  },
  "Not interested, which withdraws Recommend and the top 10 place": {
    prepare: ({ users }) => updateTopTen(users.alice, "movie:1", "add"),
    app: () => ["watch-status", { title: "movie:1", status: "not_interested" }],
    api: () => ["PUT", "/titles/movie:1/status", { status: "not_interested" }],
  },
  "clearing a status": {
    prepare: ({ users }) => updateWatchStatus(users.alice, "tv:9", "watching"),
    app: () => ["watch-status", { title: "tv:9", status: null }],
    api: () => ["DELETE", "/titles/tv:9/status"],
  },
  "a finished date": {
    prepare: ({ users }) =>
      updateWatchStatus(users.alice, "movie:1", "finished"),
    app: () => ["finished-date", { title: "movie:1", date: "2026-11-30" }],
    api: () => [
      "PATCH",
      "/titles/movie:1/status",
      { finishedOn: "2026-11-30" },
    ],
  },
  Recommend: {
    prepare: ({ users }) =>
      updateWatchStatus(users.alice, "movie:1", "want_to_watch"),
    app: () => [
      "activity",
      { title: "movie:1", field: "recommended", value: true },
    ],
    api: () => ["PUT", "/titles/movie:1/recommend"],
  },
  "withdrawing Recommend, which leaves the top 10": {
    prepare: ({ users }) => updateTopTen(users.alice, "movie:1", "add"),
    app: () => [
      "activity",
      { title: "movie:1", field: "recommended", value: false },
    ],
    api: () => ["DELETE", "/titles/movie:1/recommend"],
  },
  "Want to watch": {
    app: () => [
      "activity",
      { title: "movie:1", field: "want_to_watch", value: true },
    ],
    api: () => ["PUT", "/titles/movie:1/want-to-watch"],
  },
  "taking a title off Want to watch": {
    prepare: ({ users }) =>
      updateWatchStatus(users.alice, "movie:1", "want_to_watch"),
    app: () => [
      "activity",
      { title: "movie:1", field: "want_to_watch", value: false },
    ],
    api: () => ["DELETE", "/titles/movie:1/want-to-watch"],
  },
  "a review that mentions a friend and a title": {
    prepare: ({ users }) =>
      updateWatchStatus(users.alice, "movie:2", "watching"),
    app: ({ users }) => [
      "review",
      {
        title: "movie:1",
        rating: 4,
        body: "ben, it beats Movie 2.",
        spoiler: false,
        mentions: [
          { type: "member", start: 0, length: 3, userId: users.ben },
          { type: "title", start: 14, length: 7, titleId: "movie:2" },
        ],
      },
    ],
    api: ({ users }) => [
      "PUT",
      "/titles/movie:1/review",
      {
        rating: 4,
        body: "ben, it beats Movie 2.",
        spoiler: false,
        mentions: [
          { type: "member", start: 0, length: 3, userId: users.ben },
          { type: "title", start: 14, length: 7, titleId: "movie:2" },
        ],
      },
    ],
  },
  "removing a review": {
    prepare: ({ users }) =>
      saveReview(users.alice, "movie:1", 3, "Fine.", false),
    app: () => ["remove-review", title("movie:1")],
    api: () => ["DELETE", "/titles/movie:1/review"],
  },
  "adding to a full top 10, replacing a title": {
    prepare: async ({ users }) => {
      for (let n = 2; n <= 11; n++)
        await updateTopTen(users.alice, `movie:${n}`, "add");
    },
    app: () => [
      "top-ten",
      { title: "movie:1", change: "add", replace: "movie:5" },
    ],
    api: () => ["PUT", "/me/top-ten/movie:1", { replace: "movie:5" }],
  },
  "moving in the top 10": {
    prepare: async ({ users }) => {
      for (let n = 1; n <= 3; n++)
        await updateTopTen(users.alice, `movie:${n}`, "add");
    },
    app: () => ["top-ten", { title: "movie:3", change: "move", rank: 1 }],
    api: () => ["PATCH", "/me/top-ten/movie:3", { rank: 1 }],
  },
  "moving up in the top 10, as a move to the rank above": {
    prepare: async ({ users }) => {
      for (let n = 1; n <= 3; n++)
        await updateTopTen(users.alice, `movie:${n}`, "add");
    },
    app: () => ["top-ten", { title: "movie:3", change: "up" }],
    api: () => ["PATCH", "/me/top-ten/movie:3", { rank: 2 }],
  },
  "leaving the top 10": {
    prepare: async ({ users }) => {
      for (let n = 1; n <= 3; n++)
        await updateTopTen(users.alice, `movie:${n}`, "add");
    },
    app: () => ["top-ten", { title: "movie:2", change: "remove" }],
    api: () => ["DELETE", "/me/top-ten/movie:2"],
  },
  "a comment on an episode": {
    app: () => [
      "title-comment",
      {
        title: "tv:9",
        body: "That ending!",
        spoiler: true,
        season: 1,
        episode: 2,
      },
    ],
    api: () => [
      "POST",
      "/me/discussions",
      {
        title: "tv:9",
        body: "That ending!",
        spoiler: true,
        season: 1,
        episode: 2,
      },
    ],
  },
  "a post that mentions a friend": {
    app: ({ users }) => [
      "discussion-post",
      {
        body: "ben picks tonight.",
        spoiler: false,
        mentions: [{ type: "member", start: 0, length: 3, userId: users.ben }],
      },
    ],
    api: ({ users }) => [
      "POST",
      "/me/discussions",
      {
        body: "ben picks tonight.",
        spoiler: false,
        mentions: [{ type: "member", start: 0, length: 3, userId: users.ben }],
      },
    ],
  },
  "a reply to a reply": {
    prepare: bensPost,
    app: ({ ids }) => [
      "comment",
      {
        conversation: ids.post,
        body: "Agreed.",
        spoiler: false,
        replyTo: ids.reply,
      },
    ],
    api: ({ ids }) => [
      "POST",
      `/entries/${ids.post}/comments`,
      { body: "Agreed.", spoiler: false, replyTo: ids.reply },
    ],
  },
  "removing a post, which keeps its replies": {
    prepare: async (world) => {
      world.ids.post = await createDiscussionPost(
        world.users.alice,
        "Movie night?",
        false,
      );
      await addComment(world.users.ben, world.ids.post, "Yes!", false);
    },
    app: ({ ids }) => ["remove-comment", { id: ids.post }],
    api: ({ ids }) => ["DELETE", `/entries/${ids.post}`],
  },
  "removing a reply on one's own post": {
    prepare: async (world) => {
      world.ids.post = await createDiscussionPost(
        world.users.alice,
        "Movie night?",
        false,
      );
      world.ids.reply = await addComment(
        world.users.ben,
        world.ids.post,
        "Yes!",
        false,
      );
    },
    app: ({ ids }) => ["remove-comment", { id: ids.reply }],
    api: ({ ids }) => ["DELETE", `/entries/${ids.post}/comments/${ids.reply}`],
  },
  "a reaction": {
    prepare: bensPost,
    app: ({ ids }) => ["reaction", { item: ids.post, kind: "love" }],
    api: ({ ids }) => [
      "PUT",
      `/entries/${ids.post}/reaction`,
      { kind: "love" },
    ],
  },
  "removing a reaction": {
    prepare: async (world) => {
      await bensPost(world);
      await setReaction(world.users.alice, world.ids.post, null, "love");
    },
    app: ({ ids }) => ["reaction", { item: ids.post, kind: null }],
    api: ({ ids }) => ["DELETE", `/entries/${ids.post}/reaction`],
  },
  "a reaction to a reply": {
    prepare: bensPost,
    app: ({ ids }) => [
      "reaction",
      { item: ids.post, reply: ids.reply, kind: "haha" },
    ],
    api: ({ ids }) => [
      "PUT",
      `/entries/${ids.post}/comments/${ids.reply}/reaction`,
      { kind: "haha" },
    ],
  },
  "removing a reaction to a reply": {
    prepare: async (world) => {
      await bensPost(world);
      await setReaction(
        world.users.alice,
        world.ids.post,
        world.ids.reply,
        "haha",
      );
    },
    app: ({ ids }) => [
      "reaction",
      { item: ids.post, reply: ids.reply, kind: null },
    ],
    api: ({ ids }) => [
      "DELETE",
      `/entries/${ids.post}/comments/${ids.reply}/reaction`,
    ],
  },
  "reporting a post": {
    prepare: bensPost,
    app: ({ ids }) => [
      "report",
      { item: ids.post, reason: "spam", note: "An ad." },
    ],
    api: ({ ids }) => [
      "POST",
      "/reports",
      { entryId: ids.post, reason: "spam", note: "An ad." },
    ],
  },
  "reporting a reply": {
    prepare: bensPost,
    app: ({ ids }) => [
      "report",
      { item: ids.post, reply: ids.reply, reason: "harassment" },
    ],
    api: ({ ids }) => [
      "POST",
      "/reports",
      { entryId: ids.post, commentId: ids.reply, reason: "harassment" },
    ],
  },
  "reporting a profile": {
    app: ({ users }) => ["report", { person: users.cam, reason: "other" }],
    api: () => ["POST", "/reports", { username: "cam", reason: "other" }],
  },
  "a friend request": {
    app: ({ users }) => [
      "relationship",
      { target: users.cam, action: "request" },
    ],
    api: () => ["PUT", "/people/cam/friendship"],
  },
  "accepting a friend request": {
    prepare: ({ users }) =>
      changeRelationship(users.cam, users.alice, "request"),
    app: ({ users }) => [
      "relationship",
      { target: users.cam, action: "accept" },
    ],
    api: () => ["PUT", "/people/cam/friendship"],
  },
  // The bell's Accept also marks the request's notification read, which
  // the apps hide once the request is answered either way.
  "accepting a friend request from its notification": {
    prepare: async ({ users, ids }) => {
      await changeRelationship(users.cam, users.alice, "request");
      ids.request = (
        await db.query(
          "SELECT id::text FROM notification WHERE kind='friend_request' AND recipient_id=$1",
          [users.alice],
        )
      ).rows[0].id;
    },
    app: ({ ids }) => [
      "respond-friend-request",
      { id: ids.request, action: "accept" },
    ],
    api: () => ["PUT", "/people/cam/friendship"],
    except: (table, row) =>
      table === "notification" && row.includes('"kind":"friend_request"')
        ? row
            .replace(/"read_at":[^,]*,/, "")
            .replace(/"email_pending":\w+,/, "")
        : row,
  },
  "declining a friend request from its notification": {
    prepare: async ({ users, ids }) => {
      await changeRelationship(users.cam, users.alice, "request");
      ids.request = (
        await db.query(
          "SELECT id::text FROM notification WHERE kind='friend_request' AND recipient_id=$1",
          [users.alice],
        )
      ).rows[0].id;
    },
    app: ({ ids }) => [
      "respond-friend-request",
      { id: ids.request, action: "decline" },
    ],
    api: () => ["DELETE", "/people/cam/friendship"],
    except: (table, row) =>
      table === "notification" && row.includes('"kind":"friend_request"')
        ? row
            .replace(/"read_at":[^,]*,/, "")
            .replace(/"email_pending":\w+,/, "")
        : row,
  },
  unfriending: {
    app: ({ users }) => [
      "relationship",
      { target: users.ben, action: "remove" },
    ],
    api: () => ["DELETE", "/people/ben/friendship"],
  },
  blocking: {
    app: ({ users }) => [
      "relationship",
      { target: users.ben, action: "block" },
    ],
    api: () => ["POST", "/me/blocks", { username: "ben" }],
  },
  unblocking: {
    prepare: ({ users }) => changeRelationship(users.alice, users.cam, "block"),
    app: ({ users }) => [
      "relationship",
      { target: users.cam, action: "unblock" },
    ],
    api: () => ["DELETE", "/me/blocks/cam"],
  },
  "notifications about a friend's activity": {
    app: ({ users }) => [
      "activity-notifications",
      { target: users.ben, enabled: true },
    ],
    api: () => ["PATCH", "/people/ben", { activityNotifications: true }],
  },
  "reading a notification": {
    prepare: async (world) => {
      world.ids.post = await createDiscussionPost(
        world.users.alice,
        "Movie night?",
        false,
      );
      await addComment(world.users.ben, world.ids.post, "Yes!", false);
      world.ids.notification = (
        await db.query("SELECT id::text FROM notification WHERE kind=$1", [
          "comment",
        ])
      ).rows[0].id;
    },
    app: ({ ids }) => ["read-notification", { id: ids.notification }],
    api: ({ ids }) => [
      "PATCH",
      `/me/notifications/${ids.notification}`,
      { read: true },
    ],
  },
  "reading notifications through one": {
    prepare: async (world) => {
      world.ids.post = await createDiscussionPost(
        world.users.alice,
        "Movie night?",
        false,
      );
      await addComment(world.users.ben, world.ids.post, "Yes!", false);
      world.ids.through = (
        await db.query("SELECT max(id)::text AS id FROM notification")
      ).rows[0].id;
      await addComment(world.users.ben, world.ids.post, "Or not.", false);
    },
    app: ({ ids }) => ["read-notifications", { through: ids.through }],
    api: ({ ids }) => [
      "PATCH",
      "/me/notifications",
      { readThrough: ids.through },
    ],
  },
  "an invitation": {
    app: () => ["invite", { limit: 3 }],
    api: () => ["POST", "/me/invitations", { maxUses: 3 }],
  },
  "revoking an invitation": {
    prepare: async (world) => {
      world.ids.invitation = (await createInvitation(world.users.alice)).id;
    },
    app: ({ ids }) => ["revoke-invite", { id: ids.invitation }],
    api: ({ ids }) => ["DELETE", `/me/invitations/${ids.invitation}`],
  },
  "turning activity emails off": {
    app: () => ["activity-email", { enabled: false }],
    api: () => ["PATCH", "/me/settings", { activityEmail: false }],
  },
  "push settings": {
    app: () => ["push-settings", { comment: false, mention: false }],
    api: () => [
      "PATCH",
      "/me/settings",
      { pushNotifications: { comment: false, mention: false } },
    ],
  },
  "streaming services": {
    app: () => [
      "streaming-services",
      { serviceIds: ["service:netflix"], countFreeServices: false },
    ],
    api: () => [
      "PATCH",
      "/me/settings",
      { streamingServices: ["service:netflix"], countFreeServices: false },
    ],
  },
  "a display name": {
    app: () => ["display-name", { name: "Alice B." }],
    api: () => ["PATCH", "/me", { displayName: "Alice B." }],
  },
  "a name and username": {
    app: () => ["profile", { name: "Alice B.", username: "AliceB" }],
    api: () => [
      "PATCH",
      "/me",
      { displayName: "Alice B.", username: "AliceB" },
    ],
  },
  "a photo": {
    app: () => ["photo", jpeg()],
    api: () => ["PUT", "/me/photo", jpeg()],
  },
  "removing the photo": {
    prepare: ({ users }) => uploadPhoto(users.alice, jpeg()),
    app: () => ["remove-photo", {}],
    api: () => ["DELETE", "/me/photo"],
  },
  "the Google photo": {
    prepare: async ({ users }) => {
      await db.query(
        `INSERT INTO account(id,"accountId","providerId","userId","createdAt","updatedAt")
        VALUES('google-account','google-id','google',$1,now(),now())`,
        [users.alice],
      );
      await db.query('UPDATE "user" SET image=$2 WHERE id=$1', [
        users.alice,
        "https://lh3.googleusercontent.com/a/alice=s96-c",
      ]);
      mock.method(
        globalThis,
        "fetch",
        async () =>
          new Response(new Uint8Array(jpeg(3000, 9)), {
            headers: { "Content-Type": "image/jpeg" },
          }),
      );
    },
    app: () => ["google-photo", {}],
    api: () => ["POST", "/me/photo/google"],
  },
};

for (const [name, change] of Object.entries(changes))
  test(`the key's write changes what the app's action does: ${name}`, async () => {
    await sameChange(change);
  });

// The writes that stand for no change in the apps: an agent's own
// (docs/data-and-access.md#recommendations).
const agentWrites = [
  "addRecommendations",
  "updateRecommendation",
  "withdrawRecommendation",
];

test("every write has a case above, apart from an agent's own", () => {
  assert.deepEqual(
    v1Routes
      .filter(
        (route) =>
          route.method !== "GET" &&
          !sent.has(route.operationId) &&
          !agentWrites.includes(route.operationId),
      )
      .map((route) => `${route.method} ${route.path}`),
    [],
  );
});

// Each change a member makes in the apps, by its action, with the writes
// that make it with a key. Account control has none
// (docs/member-api.md#account-control-stays-in-the-apps), and neither do the
// member's answers to their agent's recommendations, which the agent reads
// as the member's own (docs/data-and-access.md#recommendations), or picks,
// which issue #1000 leaves out of the API; a new app action fails the type
// check until it's listed here.
const writesFor: Record<WriteAction, string[]> = {
  "agree-terms": [],
  setup: [],
  "delete-account": [],
  "api-key": [],
  "revoke-api-key": [],
  "push-device": [],
  "read-notification": ["readNotification"],
  "read-notifications": ["readNotifications"],
  "respond-friend-request": ["addFriend", "removeFriend"],
  "activity-email": ["updateMySettings"],
  "push-settings": ["updateMySettings"],
  "streaming-services": ["updateMySettings"],
  "display-name": ["updateMe"],
  profile: ["updateMe"],
  photo: ["uploadMyPhoto"],
  "remove-photo": ["removeMyPhoto"],
  "google-photo": ["useGooglePhoto"],
  invite: ["createInvitation"],
  "revoke-invite": ["revokeInvitation"],
  "activity-notifications": ["updatePerson"],
  relationship: ["addFriend", "removeFriend", "block", "unblock"],
  activity: [
    "recommendTitle",
    "withdrawRecommend",
    "addWantToWatch",
    "removeWantToWatch",
  ],
  "watch-status": ["setStatus", "clearStatus"],
  "finished-date": ["setFinishedDate"],
  review: ["saveReview"],
  "remove-review": ["removeReview"],
  "top-ten": ["addToTopTen", "moveInTopTen", "removeFromTopTen"],
  "title-comment": ["startDiscussion"],
  "discussion-post": ["startDiscussion"],
  comment: ["addComment"],
  "remove-comment": ["removeEntry", "removeComment"],
  reaction: [
    "reactToEntry",
    "removeEntryReaction",
    "reactToComment",
    "removeCommentReaction",
  ],
  report: ["report"],
  "dismiss-recommendation": [],
  "recommendation-note": [],
  "open-recommendations": [],
  pick: [],
};

test("each change a member makes in the apps has a write, apart from account control, answers to their agent, and picks", () => {
  const writes = new Map(
    v1Routes
      .filter((route) => route.method !== "GET")
      .map((route) => [route.operationId, route]),
  );
  assert.deepEqual(
    Object.entries(writesFor)
      .filter(([, operations]) => !operations.length)
      .map(([action]) => action)
      .sort(),
    [
      "agree-terms",
      "api-key",
      "delete-account",
      "dismiss-recommendation",
      "open-recommendations",
      "pick",
      "push-device",
      "recommendation-note",
      "revoke-api-key",
      "setup",
    ],
  );
  for (const [action, operations] of Object.entries(writesFor))
    for (const operation of operations)
      assert.ok(writes.has(operation), `${action}: ${operation}`);
  // And every other write is an agent's own.
  const listed = new Set([...Object.values(writesFor).flat(), ...agentWrites]);
  assert.deepEqual(
    [...writes.keys()].filter((operation) => !listed.has(operation)),
    [],
  );
});

test("a write answers with what it changed, in the reads' shapes", async () => {
  const alice = await world(async ({ users }) => {
    // Ben's status and review of Movie 1 make one card, which his review
    // holds.
    await updateWatchStatus(users.ben, "movie:1", "finished");
    await saveReview(users.ben, "movie:1", 5, "Loved it.", false);
  });
  const { key, users } = alice;
  const status = (
    await db.query(
      "SELECT id::text FROM watch_progress WHERE owner_id=$1 AND title_id='movie:1'",
      [users.ben],
    )
  ).rows[0].id;
  const review = (
    await db.query("SELECT id::text FROM review WHERE owner_id=$1", [users.ben])
  ).rows[0].id;
  assert.deepEqual(
    await send(key, "PUT", "/titles/movie:1/status", { status: "watching" }),
    {
      id: "movie:1",
      name: "Movie 1",
      year: 2001,
      kind: "movie",
      tmdbId: 1,
      viewer: {
        status: "watching",
        finishedOn: null,
        recommended: false,
        topTenRank: null,
      },
    },
  );
  // A reaction or reply to an entry in a card goes to the entry that holds
  // it, which the answer names.
  const reaction = await send(key, "PUT", `/entries/${status}/reaction`, {
    kind: "wow",
  });
  assert.deepEqual(
    { ...reaction, createdAt: undefined, updatedAt: undefined },
    {
      entryId: review,
      commentId: null,
      kind: "wow",
      createdAt: undefined,
      updatedAt: undefined,
    },
  );
  const reply = await send(
    key,
    "POST",
    `/entries/${status}/comments`,
    { body: "Same.", spoiler: false },
    201,
  );
  assert.equal(reply.entryId, review);
  assert.deepEqual(reply.author, {
    userId: users.alice,
    username: "alice",
    displayName: "alice",
  });
  assert.equal((await send(key, "GET", `/entries/${review}`)).commentCount, 1);
  const changed = await send(key, "PUT", `/entries/${review}/reaction`, {
    kind: "love",
  });
  assert.equal(changed.kind, "love");
  assert.equal(changed.createdAt, reaction.createdAt);
  // A friendship change answers the profile as the member now sees it.
  assert.equal(
    (await send(key, "PUT", "/people/cam/friendship")).friendship,
    "request_sent",
  );
  assert.equal(
    (await send(key, "DELETE", "/people/cam/friendship")).friendship,
    "none",
  );
  // The top 10 answers the place, and a title already listed keeps it.
  await send(key, "PUT", "/me/top-ten/movie:2");
  const place = await send(key, "PUT", "/me/top-ten/movie:3");
  assert.deepEqual(
    { title: place.title.id, rank: place.rank },
    { title: "movie:3", rank: 2 },
  );
  assert.equal((await send(key, "PUT", "/me/top-ten/movie:2")).rank, 1);
  // A request without a body sends no fields.
  const invitation = await send(key, "POST", "/me/invitations", undefined, 201);
  assert.equal(invitation.maxUses, 1);
  assert.deepEqual(
    (await send(key, "GET", "/me/invitations")).items.map(
      (item: { id: string }) => item.id,
    ),
    [invitation.id],
  );
  assert.deepEqual(await send(key, "PATCH", "/me", { username: "Alicia" }), {
    userId: users.alice,
    username: "alicia",
    displayName: "alice",
  });
});

// A refusal of the same change, from the app with Alice's session and with
// her key.
async function sameRefusal(
  current: World,
  [name, appBody]: [WriteAction, unknown],
  [method, path, apiBody]: [string, string, unknown?],
) {
  const fromApp = await app(current.token, name, appBody);
  const fromKey = await v1(path, withKey(current.key), method, apiBody);
  assert.equal(fromKey.status, fromApp.status, path);
  assert.ok(fromKey.status >= 400, `${path} answers ${fromKey.status}`);
  assert.deepEqual(await fromKey.json(), await fromApp.json(), path);
}

test("a write refuses what the app's action does, with the same message", async () => {
  const current = await world(async (built) => {
    built.ids.post = await createDiscussionPost(
      built.users.cam,
      "Hello?",
      false,
    );
  });
  const { users, ids } = current;
  await sameRefusal(
    current,
    [
      "review",
      {
        title: "movie:1",
        body: "That finale was one long gangbang.",
        spoiler: false,
      },
    ],
    [
      "PUT",
      "/titles/movie:1/review",
      { body: "That finale was one long gangbang.", spoiler: false },
    ],
  );
  await sameRefusal(
    current,
    ["watch-status", { title: "movie:1", status: "caught_up" }],
    ["PUT", "/titles/movie:1/status", { status: "caught_up" }],
  );
  await sameRefusal(
    current,
    ["comment", { conversation: ids.post, body: "Hi.", spoiler: false }],
    ["POST", `/entries/${ids.post}/comments`, { body: "Hi.", spoiler: false }],
  );
  await sameRefusal(
    current,
    ["relationship", { target: users.alice, action: "request" }],
    ["PUT", "/people/alice/friendship"],
  );
  await sameRefusal(
    current,
    ["display-name", { name: "x".repeat(61) }],
    ["PATCH", "/me", { displayName: "x".repeat(61) }],
  );
  await sameRefusal(
    current,
    ["streaming-services", { serviceIds: ["service:nothing"] }],
    ["PATCH", "/me/settings", { streamingServices: ["service:nothing"] }],
  );
  await sameRefusal(
    current,
    ["top-ten", { title: "movie:1", change: "move", rank: 1 }],
    ["PATCH", "/me/top-ten/movie:1", { rank: 1 }],
  );
  await sameRefusal(
    current,
    ["report", { person: users.alice, reason: "spam" }],
    ["POST", "/reports", { username: "alice", reason: "spam" }],
  );
  await sameRefusal(
    current,
    ["photo", Buffer.from("not a photo")],
    ["PUT", "/me/photo", Buffer.from("not a photo")],
  );
  // A null value never clears through PUT, which DELETE does.
  await assertRouteError(
    await v1("/titles/movie:1/status", withKey(current.key), "PUT", {
      status: null,
    }),
    { status: 400, message: "Invalid watch status." },
  );
  // Paths name what they change: a reply's ID isn't an entry's, and a reply
  // belongs to its own entry.
  const reply = await addComment(users.alice, ids.post, "Hi.", false).catch(
    () => null,
  );
  assert.equal(reply, null);
  const mine = await createDiscussionPost(users.alice, "Mine.", false);
  const answer = await addComment(users.ben, mine, "Ok.", false);
  const other = await createDiscussionPost(users.alice, "Other.", false);
  for (const path of [
    `/entries/${answer}`,
    `/entries/${other}/comments/${answer}`,
  ])
    await assertRouteError(await v1(path, withKey(current.key), "DELETE"), {
      status: 404,
      message: "Comment not found.",
    });
  await assertRouteError(
    await v1("/me/discussions", withKey(current.key), "POST", {
      body: "Episode 2!",
      spoiler: false,
      episode: 2,
    }),
    {
      status: 400,
      message: "Season and episode labels are only for TV shows.",
    },
  );
  await assertRouteError(
    await v1("/me/notifications", withKey(current.key), "PATCH", {
      readThrough: "x",
    }),
    { status: 400, message: "Invalid notification." },
  );
  await assertRouteError(
    await v1(`/me/notifications/1`, withKey(current.key), "PATCH", {
      read: false,
    }),
    { status: 400, message: "Notifications can only be marked read." },
  );
  for (const body of [{}, { theme: "dark" }])
    await assertRouteError(
      await v1("/me/settings", withKey(current.key), "PATCH", body),
      { status: 400, message: "Choose a setting to change." },
    );
  await assertRouteError(
    await v1("/me", withKey(current.key), "PATCH", { display_name: "A" }),
    { status: 400, message: "Choose a display name or username to change." },
  );
  await assertRouteError(
    await v1("/me/blocks/ben", withKey(current.key), "DELETE"),
    { status: 404, message: "Person not found." },
  );
});

test("settings are each checked before any is saved", async () => {
  const { key } = await world();
  const settings = await send(key, "GET", "/me/settings");
  await assertRouteError(
    await v1("/me/settings", withKey(key), "PATCH", {
      activityEmail: false,
      pushNotifications: { comment: false },
      streamingServices: ["service:nothing"],
    }),
    { status: 400, message: "Choose services from the list." },
  );
  assert.deepEqual(await send(key, "GET", "/me/settings"), settings);
  const saved = await send(key, "PATCH", "/me/settings", {
    activityEmail: !settings.activityEmail,
    pushNotifications: { comment: !settings.pushNotifications.comment },
    countFreeServices: !settings.countFreeServices,
  });
  assert.deepEqual(saved, {
    ...settings,
    activityEmail: !settings.activityEmail,
    pushNotifications: {
      ...settings.pushNotifications,
      comment: !settings.pushNotifications.comment,
    },
    countFreeServices: !settings.countFreeServices,
  });
});

test("a write's body is a JSON object of at most 16,000 bytes, or a JPEG of at most 200 KB", async () => {
  const { key } = await world();
  const raw = (method: string, path: string, body: BodyInit) =>
    v1Route(path, method, body, key);
  const invalid = { status: 400, message: "Invalid request." };
  for (const body of ["{", "[]", "null", '"text"', '{"body":"a\\u0000b"}'])
    await assertRouteError(await raw("POST", "/me/discussions", body), invalid);
  await assertRouteError(
    await raw(
      "POST",
      "/me/discussions",
      JSON.stringify({ body: "x".repeat(16_000), spoiler: false }),
    ),
    { status: 413, message: "Request too large." },
  );
  await assertRouteError(
    await v1("/me/photo", withKey(key), "PUT", jpeg(200 * 1024 + 1)),
    { status: 413, message: "Request too large." },
  );
  await assertRouteError(await v1("/me/photo", withKey(key), "PUT"), {
    status: 400,
    message: "Choose a photo to upload.",
  });
  await send(key, "PUT", "/me/photo", jpeg(200 * 1024), 204);
  // A route without a body ignores one.
  await send(key, "PUT", "/titles/movie:1/recommend", { value: false });
  // A U+0000 in the query is refused, as the apps refuse it.
  await assertRouteError(
    await v1("/titles/movie:1/recommend?x=%00", withKey(key), "PUT"),
    invalid,
  );
});

// A raw body, which v1() sends as JSON or bytes.
function v1Route(path: string, method: string, body: BodyInit, key: string) {
  return v1(path, withKey(key), method, new TextEncoder().encode(String(body)));
}

test("writes draw on the limit the apps' changes share, and record no active day", async (t) => {
  const { key, token, users } = await world();
  await db.query("DELETE FROM member_active_day");
  // The clock stands still, so the limit regains nothing.
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (let request = 1; request <= 30; request++)
    await send(
      key,
      request % 2 ? "PUT" : "DELETE",
      "/titles/movie:1/recommend",
    );
  const limited = await v1("/titles/movie:1/recommend", withKey(key), "PUT");
  await assertRouteError(limited, {
    status: 429,
    message: "Too many tries. Wait a moment, then try again.",
  });
  assert.equal(limited.headers.get("Retry-After"), "1");
  await assertRouteError(
    await app(token, "activity", {
      title: "movie:1",
      field: "recommended",
      value: true,
    }),
    { status: 429, message: "Too many tries. Wait a moment, then try again." },
  );
  // Reads keep their own limit.
  await send(key, "GET", "/me");
  assert.equal(
    (
      await db.query("SELECT 1 FROM member_active_day WHERE user_id=$1", [
        users.alice,
      ])
    ).rowCount,
    0,
  );
});

// docs/usage-telemetry.md#save-attribution: a script's saves would swamp
// the measure, so they record none, though a status still marks saves made
// in the apps followed through.
test("a Want to watch save records no save, and a status follows the apps' saves through", async () => {
  const { key, token, users } = await world();
  // Ben recommends both, so a recorded save would count as inferred.
  for (const id of ["movie:1", "movie:2"])
    await updateTitleActivity(users.ben, id, "recommended", true);
  await send(key, "PUT", "/titles/movie:1/want-to-watch");
  await send(key, "PUT", "/titles/movie:2/status", { status: "want_to_watch" });
  const saves = async () =>
    (
      await db.query(
        `SELECT title_id,followed_through FROM want_to_watch_save
        WHERE user_id=$1 ORDER BY title_id`,
        [users.alice],
      )
    ).rows;
  assert.deepEqual(await saves(), []);
  const saved = await app(token, "activity", {
    title: "movie:3",
    field: "want_to_watch",
    value: true,
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  await send(key, "PUT", "/titles/movie:3/status", { status: "watching" });
  assert.deepEqual(await saves(), [
    { title_id: "movie:3", followed_through: true },
  ]);
});

test("a write waits on the shared write lock and then changes nothing, as the apps' do", async () => {
  const { key, users } = await world();
  const bens = await keyFor(users.ben);
  const settings = await send(bens, "GET", "/me/settings");
  const holder = await db.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT pg_advisory_xact_lock($1)", [domainLock]);
  const limit = new AbortController();
  try {
    // Settings save together, so one that needs no lock alone waits too. A
    // key runs one request at a time, so Ben's sends the second.
    const writes = Promise.all([
      v1("/titles/movie:1/recommend", withKey(key), "PUT"),
      v1("/me/settings", withKey(bens), "PATCH", {
        pushNotifications: { comment: !settings.pushNotifications.comment },
        countFreeServices: !settings.countFreeServices,
      }),
    ]);
    const outcome = await Promise.race([
      writes,
      setTimeout(hang, "still waiting" as const, { signal: limit.signal }),
    ]);
    assert.ok(outcome !== "still waiting", "the writes ended their wait");
    for (const response of outcome)
      await assertRouteError(response, {
        status: 503,
        message: "Screenr is busy. Please try again.",
      });
    assert.deepEqual(
      outcome.map((response) => response.headers.get("Retry-After")),
      ["5", "5"],
    );
  } finally {
    limit.abort();
    await holder.query("ROLLBACK");
    holder.release();
  }
  assert.equal(
    (await db.query("SELECT 1 FROM feed_item WHERE owner_id=$1", [users.alice]))
      .rowCount,
    0,
  );
  assert.deepEqual(await send(bens, "GET", "/me/settings"), settings);
});

// PATCH /me reads the member before it waits on the write lock, so a
// username change that wrote back the display name it read then would undo
// a name change saved while it waited. A trigger that refuses any write to
// the column stands in for that change, which the lock's 2-second timeout
// would make a timing test of.
test("a username change leaves the display name alone", async () => {
  const { key, users } = await world();
  await db.query(`CREATE FUNCTION test_refuse_name() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'display_name written'; END $$`);
  await db.query(`CREATE TRIGGER test_refuse_name BEFORE UPDATE OF display_name
    ON profile FOR EACH ROW EXECUTE FUNCTION test_refuse_name()`);
  try {
    assert.deepEqual(await send(key, "PATCH", "/me", { username: "Alicia" }), {
      userId: users.alice,
      username: "alicia",
      displayName: "alice",
    });
  } finally {
    await db.query("DROP TRIGGER test_refuse_name ON profile");
    await db.query("DROP FUNCTION test_refuse_name()");
  }
});

test("a write's failure logs only its declared route", async (t: TestContext) => {
  const { key } = await world();
  const printed: string[] = [];
  t.mock.method(console, "error", (line: string) => printed.push(line));
  await db.query("ALTER TABLE feed_item RENAME TO feed_item_hidden");
  try {
    const response = await v1("/titles/movie:1/recommend", withKey(key), "PUT");
    assert.equal(response.status, 500);
  } finally {
    await db.query("ALTER TABLE feed_item_hidden RENAME TO feed_item");
  }
  const [line] = printed.filter((text) => text.includes("request failed"));
  assert.ok(line, printed.join("\n"));
  assert.ok(line.includes('"route":"/titles/{title}/recommend"'), line);
  assert.ok(line.includes('"method":"PUT"'), line);
  assert.ok(!line.includes("movie:1"), line);
});
