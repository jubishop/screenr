import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  db,
  bearerFor,
  denied,
  assertRouteError,
  friend,
  person,
  tallies,
  useDatabase,
} from "./social-fixture";

const { POST, GET } = await import("../../src/app/api/screenr/[action]/route");
const { changeRelationship } = await import("../../src/server/relationships");
const { thread } = await import("../../src/server/feed");
const { updateTitleActivity } = await import("../../src/server/title-actions");

useDatabase();
beforeEach(async () => {
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name) VALUES('movie:1','movie',1,'Discussion API fixture')",
  );
});

async function member(username = "member") {
  const id = await person(username);
  return { id, token: await bearerFor(id) };
}
function post(action: string, token: string, data: unknown) {
  return POST(
    new Request(`http://localhost:3000/api/screenr/${action}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(data),
    }),
    { params: Promise.resolve({ action }) },
  );
}

test("notification API enforces authentication, ownership, read actions, and email preferences", async () => {
  const owner = await member("noticeowner");
  const actor = await member("noticeactor");
  const stranger = await member("noticestranger");
  await changeRelationship(actor.id, owner.id, "request");
  const get = (token: string, query = "") =>
    GET(
      new Request(`http://localhost:3000/api/screenr/notifications${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ action: "notifications" }) },
    );
  await assertRouteError(await get(""), denied.signedOut);
  const listed = await get(owner.token);
  assert.equal(listed.status, 200);
  assert.match(listed.headers.get("Cache-Control")!, /no-store/);
  const page = await listed.json();
  assert.equal(page.items.length, 1);
  assert.equal((await get(owner.token, "?before=bad")).status, 400);
  assert.equal((await get(owner.token, "?through=bad")).status, 400);
  await assertRouteError(
    await post("read-notification", stranger.token, { id: page.items[0].id }),
    denied.notification,
  );
  const selected = await post("read-notification", owner.token, {
    id: page.items[0].id,
  });
  assert.equal(selected.status, 200);
  assert.deepEqual(await selected.json(), { href: "/people/noticeactor" });
  assert.equal(
    (await (await get(owner.token, "?unread=true")).json()).items.length,
    0,
  );
  assert.equal(
    (await post("read-notifications", owner.token, { through: page.through }))
      .status,
    200,
  );
  assert.equal(
    (await post("activity-email", owner.token, { enabled: "yes" })).status,
    400,
  );
  assert.equal(
    (await post("activity-email", owner.token, { enabled: true })).status,
    200,
  );
  assert.equal(
    (await post("activity-email", owner.token, { enabled: false })).status,
    200,
  );
});

test("reaction API rejects anonymous and invalid requests without changing a saved reaction", async () => {
  const owner = await member("owner");
  const { id, token } = await member("reader");
  await friend(owner.id, id);
  const item = await updateTitleActivity(
    owner.id,
    "movie:1",
    "recommended",
    true,
  );
  const data = { item, kind: "like" };
  assert.equal((await post("reaction", token, data)).status, 200);
  await assertRouteError(await post("reaction", "", data), denied.signedOut);
  assert.equal(
    (await post("reaction", token, { ...data, kind: "invalid" })).status,
    400,
  );
  assert.deepEqual(tallies((await thread(id, item)).conversation.reactions), [
    { kind: "like", count: 1, reacted: true },
  ]);
});

test("title-comment API rejects anonymous writes without creating entries", async () => {
  const { token } = await member();
  const data = { title: "movie:1", body: "A thought", spoiler: false };
  await assertRouteError(
    await post("title-comment", "", data),
    denied.signedOut,
  );
  assert.equal((await db.query("SELECT * FROM feed_item")).rowCount, 0);
  assert.equal((await post("title-comment", token, data)).status, 200);
});

test("title-comment API rejects empty text, nonboolean spoiler flags, and missing titles without creating entries", async () => {
  const { token } = await member();
  for (const [data, status] of [
    [{ title: "movie:1", body: " ", spoiler: false }, 400],
    [{ title: "movie:1", body: "Valid", spoiler: "false" }, 400],
    [{ body: "Titleless", spoiler: false }, 404],
  ] as const)
    assert.equal((await post("title-comment", token, data)).status, status);
  assert.equal((await db.query("SELECT * FROM feed_item")).rowCount, 0);
});
