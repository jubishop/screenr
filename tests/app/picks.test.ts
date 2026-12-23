import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  setup,
  friend,
  db,
  bearerFor,
  captureLog,
  person,
} from "./social-fixture";
import { action } from "./member-api-fixture";
import type { Apns, ApnsPush } from "../../src/server/apns";
import type { FeedItem, PickChange } from "../../src/shared";

// Our picks (docs/watch-together.md#our-picks--2026-12-23, issue #1000):
// titles saved to watch with one friend, who can read or change them, and
// what saving and watching them does.

const { changePick } = await import("../../src/server/picks");
const { loadScreen } = await import("../../src/server/screens");
const { changeRelationship } = await import("../../src/server/relationships");
const { eraseAccounts } = await import("../../src/server/account-deletion");
const { suspend, lift } = await import("../../src/server/suspensions");
const { updateDisplayName } = await import("../../src/server/profiles");
const { saveActivityNotifications } =
  await import("../../src/server/friend-activity");
const { updateWatchStatus, setFinishedDate, watchStatus } =
  await import("../../src/server/title-actions");
const {
  notification,
  notifications,
  readAllNotifications,
  readNotification,
  saveActivityEmail,
} = await import("../../src/server/notifications");
const { deliverPushes } = await import("../../src/server/push");
const { deliverOne } = await import("../../src/server/email");
const { transaction } = await import("../../src/server/db");
useDatabase();
afterEach(() => mock.restoreAll());

const friendNotFound = { status: 404, message: "Friend not found." };

async function titles() {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name) VALUES
      ('movie:2','movie',2,'Harbor Lights'),('tv:3','tv',3,'The Long Tide')`,
  );
}

async function together(viewer: string, username: string) {
  const screen = await loadScreen(viewer, `/watch-together?with=${username}`);
  if (screen.kind !== "watch-together" || "mode" in screen)
    throw new Error("Expected At home on Watch together");
  return screen;
}
// The pair's picks as the viewer sees them, each with who added it.
const picks = async (viewer: string, username: string) =>
  (await together(viewer, username)).picks.map(({ id, addedBy }) => [
    id,
    addedBy,
  ]);

async function titlePage(viewer: string, id = "movie:1") {
  const screen = await loadScreen(viewer, `/titles/${id.replace(":", "/")}`);
  if (screen.kind !== "title") throw new Error("Expected a title page");
  return screen;
}
// Whom the title page says the viewer's picks save the title with.
const savedWith = async (viewer: string, id?: string) =>
  (await titlePage(viewer, id)).picks;

async function feed(viewer: string) {
  const screen = await loadScreen(viewer, "/");
  if (screen.kind !== "feed") throw new Error("Expected the feed");
  return screen;
}

// The bell's notifications of picks, newest first.
const bell = async (member: string) =>
  (await notifications(member)).items.filter(({ kind }) => kind === "pick");
const readAll = async (member: string) =>
  readAllNotifications(member, (await notifications(member)).through);
// What the database still holds about picks, whoever can read it.
const stored = async () =>
  (
    await db.query<{ picks: number; notifications: number }>(
      `SELECT (SELECT count(*)::int FROM watch_pick) AS picks,
        (SELECT count(*)::int FROM notification WHERE kind='pick') AS notifications`,
    )
  ).rows[0];

const pacificToday = async () =>
  (
    await db.query<{ today: string }>(
      "SELECT (now() AT TIME ZONE 'America/Los_Angeles')::date::text AS today",
    )
  ).rows[0].today;

test("a title two friends both finished can be saved, seen by both, and removed by either with neither status changed", async () => {
  const { alice, ben, outsider } = await setup();
  await titles();
  await friend(alice, ben);
  for (const member of [alice, ben])
    await updateWatchStatus(member, "movie:2", "finished", "2025-03-01");
  const finished = { status: "finished", finished_on: "2025-03-01" };

  await changePick(alice, "movie:2", ben, "save");
  await changePick(ben, "tv:3", alice, "save");
  // Newest first, with who added each, for either friend.
  const added = [
    ["tv:3", ben],
    ["movie:2", alice],
  ];
  assert.deepEqual(await picks(alice, "ben"), added);
  assert.deepEqual(await picks(ben, "alice"), added);
  assert.deepEqual(await savedWith(alice, "movie:2"), [ben]);
  assert.deepEqual(await savedWith(ben, "movie:2"), [alice]);
  assert.deepEqual(await savedWith(outsider, "movie:2"), []);

  // A pick is no Want to watch choice, and no entry in any feed tells of it.
  assert.deepEqual((await together(alice, "ben")).titles, []);
  assert.deepEqual(await picks(ben, "alice"), added);
  const entries = (await feed(ben)).conversations;
  assert.ok(!entries.some(({ title_id }) => title_id === "tv:3"));

  // Either one removes it, whoever added it, for both.
  await changePick(ben, "movie:2", alice, "remove");
  await changePick(alice, "tv:3", ben, "remove");
  for (const [member, other] of [
    [alice, "ben"],
    [ben, "alice"],
  ]) {
    assert.deepEqual(await picks(member, other), []);
    assert.deepEqual(await savedWith(member, "movie:2"), []);
    assert.deepEqual(await watchStatus(member, "movie:2"), finished);
    assert.deepEqual(await watchStatus(member, "tv:3"), {
      status: null,
      finished_on: null,
    });
  }
  // Removing one already removed changes nothing.
  await changePick(alice, "tv:3", ben, "remove");
  assert.deepEqual(await stored(), { picks: 0, notifications: 0 });
});

test("a title both want to watch stays among the shared titles for older apps while it is a pick", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  for (const member of [alice, ben])
    await updateWatchStatus(member, "movie:2", "want_to_watch");
  await changePick(alice, "movie:2", ben, "save");
  const { picks: ours, titles: shared } = await together(ben, "alice");
  assert.deepEqual(
    ours.map(({ id }) => id),
    ["movie:2"],
  );
  assert.deepEqual(
    shared.map(({ id }) => id),
    ["movie:2"],
  );
  assert.ok(!("addedBy" in shared[0]));
});

test("feed entries and title pages say whom the reader's picks save a title with, and no friend learns of another", async () => {
  const { alice, ben, cam } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  await friend(ben, cam);
  await changePick(alice, "movie:1", ben, "save");
  await changePick(cam, "movie:1", alice, "save");
  // Alice's newest pick comes first, whoever added it.
  const saved = async (reader: string) => ({
    entry: (await feed(reader)).conversations.map(
      (item: FeedItem) => item.viewer_picks,
    ),
    title: await savedWith(reader),
  });
  assert.deepEqual(await saved(alice), {
    entry: [[cam, ben]],
    title: [cam, ben],
  });
  assert.deepEqual(await saved(ben), { entry: [[alice]], title: [alice] });
  assert.deepEqual(await saved(cam), { entry: [[alice]], title: [alice] });
  // Ben and Cam share no pick, so their page shows none.
  assert.deepEqual(await picks(ben, "cam"), []);

  const screen = await loadScreen(ben, "/people/alice");
  if (screen.kind !== "profile") throw new Error("Expected a profile");
  assert.deepEqual(
    screen.conversations.map((item) => item.viewer_picks),
    [[alice]],
  );
});

test("only accepted friends can save, remove, or watch a pick", async () => {
  const { alice, ben, cam, outsider } = await setup();
  await titles();
  await friend(alice, ben);
  await changeRelationship(alice, cam, "request");
  await changePick(alice, "movie:2", ben, "save");
  const attempts: [who: string, target: string][] = [
    [alice, alice],
    [alice, cam],
    [cam, alice],
    [alice, outsider],
    [outsider, alice],
    [outsider, ben],
    [alice, "missing"],
  ];
  for (const [who, target] of attempts)
    for (const change of ["save", "remove", "watched"] as PickChange[])
      await assert.rejects(
        changePick(who, "movie:2", target, change),
        friendNotFound,
      );
  assert.deepEqual(await picks(ben, "alice"), [["movie:2", alice]]);
  assert.deepEqual(await stored(), { picks: 1, notifications: 1 });
  assert.equal((await watchStatus(outsider, "movie:2")).status, null);

  await assert.rejects(changePick(alice, "movie:2", ben, "keep"), {
    status: 400,
    message: "Invalid pick change.",
  });
  await assert.rejects(changePick(alice, "movie:999", ben, "watched"), {
    status: 404,
    message: "Title not found.",
  });
});

test("unfriending or blocking from either side deletes the pair's picks, and a new friendship starts without them", async () => {
  const { alice, ben, cam } = await setup();
  await titles();
  await friend(alice, cam);
  await changePick(alice, "movie:1", cam, "save");
  for (const [who, other, ending] of [
    [alice, ben, "remove"],
    [ben, alice, "remove"],
    [alice, ben, "block"],
    [ben, alice, "block"],
  ]) {
    await friend(alice, ben);
    await changePick(alice, "movie:1", ben, "save");
    await changePick(ben, "movie:2", alice, "save");
    assert.equal((await bell(ben)).length, 1);
    const [{ id }] = await bell(alice);
    await changeRelationship(who, other, ending);
    // Alice's pick with Cam is all that stays.
    assert.deepEqual(await stored(), { picks: 1, notifications: 1 });
    assert.deepEqual(await savedWith(alice), [cam]);
    assert.deepEqual(await savedWith(ben), []);
    assert.deepEqual(await bell(alice), []);
    assert.deepEqual(await bell(ben), []);
    assert.deepEqual(await notification(alice, id), { visible: false });
    for (const change of ["save", "remove", "watched"] as PickChange[])
      await assert.rejects(
        changePick(alice, "movie:1", ben, change),
        friendNotFound,
      );
    if (ending === "block") await changeRelationship(who, other, "unblock");
    await friend(alice, ben);
    assert.deepEqual(await picks(alice, "ben"), []);
    await changeRelationship(alice, ben, "remove");
  }
});

test("deleting either account deletes the pair's picks and forgets the last friend picked", async (t) => {
  captureLog(t);
  for (const leaving of ["adder", "friend"]) {
    const adder = await person(`adder${leaving}`);
    const other = await person(`other${leaving}`);
    const staying = await person(`staying${leaving}`);
    await db.query(
      "INSERT INTO title(id,kind,tmdb_id,name) VALUES('movie:1','movie',1,'Test Movie') ON CONFLICT DO NOTHING",
    );
    await friend(adder, other);
    await friend(adder, staying);
    await friend(other, staying);
    await changePick(staying, "movie:1", adder, "save");
    await changePick(staying, "movie:1", other, "save");
    await changePick(adder, "movie:1", other, "save");
    await changePick(other, "movie:1", adder, "save");
    const [gone, left] = leaving === "adder" ? [adder, other] : [other, adder];
    await transaction((client) => eraseAccounts(client, [gone]));
    assert.deepEqual(await savedWith(left), [staying]);
    assert.deepEqual(await savedWith(staying), [left]);
    assert.equal((await titlePage(left)).pickFriends.lastId, null);
    await db.query("DELETE FROM watch_pick");
  }
});

test("a suspended friend's picks are hidden, and return when the suspension is lifted", async () => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await changePick(ben, "movie:1", alice, "save");
  await changePick(alice, "movie:1", ben, "save");
  await transaction((client) => suspend(client, ben));
  assert.deepEqual(await savedWith(alice), []);
  assert.deepEqual((await titlePage(alice)).pickFriends, {
    friends: [],
    lastId: null,
  });
  assert.deepEqual(await bell(alice), []);
  await assert.rejects(
    changePick(alice, "movie:1", ben, "remove"),
    friendNotFound,
  );
  await transaction((client) => lift(client, ben));
  assert.deepEqual(await savedWith(alice), [ben]);
  assert.equal((await titlePage(alice)).pickFriends.lastId, ben);
});

test("the last friend a member picked comes first while they are friends, and only the member's own choice changes it", async () => {
  const { alice, ben, cam, outsider } = await setup();
  const picking = async (member: string) => {
    const { pickFriends } = await titlePage(member);
    for (const screen of [
      await feed(member),
      await loadScreen(member, "/people/alice"),
    ])
      assert.deepEqual(
        "pickFriends" in screen && screen.pickFriends,
        pickFriends,
      );
    return {
      last: pickFriends.lastId,
      friends: pickFriends.friends.map(({ user_id }) => user_id),
    };
  };
  assert.deepEqual(await picking(alice), { last: null, friends: [] });
  for (const other of [ben, cam, outsider]) await friend(alice, other);
  // By display name until the member picks one.
  await updateDisplayName(outsider, "Bea");
  assert.deepEqual(await picking(alice), {
    last: null,
    friends: [outsider, ben, cam],
  });
  await changePick(cam, "movie:1", alice, "save");
  assert.equal((await picking(alice)).last, null);
  await changePick(alice, "movie:1", cam, "save");
  assert.deepEqual(await picking(alice), {
    last: cam,
    friends: [cam, outsider, ben],
  });
  // Another friend's save, removing, and watching don't change it.
  await changePick(ben, "movie:1", alice, "save");
  await changePick(alice, "movie:1", ben, "remove");
  await changePick(alice, "movie:1", cam, "watched");
  assert.equal((await picking(alice)).last, cam);
  await changePick(alice, "movie:1", ben, "save");
  assert.equal((await picking(alice)).last, ben);
  await changeRelationship(ben, alice, "remove");
  assert.deepEqual(await picking(alice), {
    last: null,
    friends: [outsider, cam],
  });
});

test("watched together takes only that pair's pick off for both and finishes the title only for the member who said so", async () => {
  const { alice, ben, cam } = await setup();
  await titles();
  await friend(alice, ben);
  await friend(alice, cam);
  await updateWatchStatus(alice, "movie:2", "finished", "2025-03-01");
  await updateWatchStatus(ben, "movie:2", "finished", "2025-03-01");
  await db.query(
    "UPDATE watch_progress SET activity_at='2025-03-01T12:00:00Z'",
  );
  const entry = async () =>
    (await feed(alice)).conversations.find(
      (item) => item.title_id === "movie:2" && item.owner_id === alice,
    )!;
  const before = await entry();
  await saveActivityNotifications(cam, alice, true);
  await changePick(alice, "movie:2", ben, "save");
  await changePick(alice, "movie:2", cam, "save");
  for (const member of [ben, cam]) await readAll(member);

  // Finished last year, the title is dated today, or the day the client's
  // clock says. The entry stays where it was, and no one is told.
  await changePick(alice, "movie:2", ben, "watched");
  assert.deepEqual(await watchStatus(alice, "movie:2"), {
    status: "finished",
    finished_on: await pacificToday(),
  });
  assert.deepEqual(await watchStatus(ben, "movie:2"), {
    status: "finished",
    finished_on: "2025-03-01",
  });
  assert.deepEqual(await picks(ben, "alice"), []);
  assert.deepEqual(await picks(alice, "cam"), [["movie:2", alice]]);
  const after = await entry();
  assert.equal(after.id, before.id);
  assert.equal(String(after.activity_at), String(before.activity_at));
  for (const member of [ben, cam])
    assert.equal((await notifications(member)).unread, 0);

  await changePick(alice, "movie:2", cam, "watched", "2026-01-31");
  assert.equal((await watchStatus(alice, "movie:2")).finished_on, "2026-01-31");
  assert.equal((await watchStatus(cam, "movie:2")).status, null);

  // From any other status it follows choosing Finished: friends who follow
  // the member hear that, and nothing says whom they watched with.
  await updateWatchStatus(alice, "tv:3", "want_to_watch");
  await changePick(ben, "tv:3", alice, "save");
  await readAll(cam);
  await changePick(alice, "tv:3", ben, "watched");
  assert.deepEqual(await watchStatus(alice, "tv:3"), {
    status: "finished",
    finished_on: await pacificToday(),
  });
  assert.deepEqual(
    (await notifications(cam)).items
      .filter(({ read }) => !read)
      .map(({ kind, message }) => [kind, message]),
    [["friend_activity", "alice finished The Long Tide."]],
  );

  // Ben already took it off, yet Alice watched it too.
  await setFinishedDate(alice, "tv:3", "2025-01-01");
  await changePick(alice, "tv:3", ben, "watched");
  assert.equal(
    (await watchStatus(alice, "tv:3")).finished_on,
    await pacificToday(),
  );
});

test("a pick takes a finished date only when watched, and an invalid one changes nothing", async () => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await changePick(alice, "movie:1", ben, "save");
  await assert.rejects(
    changePick(alice, "movie:1", ben, "remove", "2026-01-31"),
    {
      status: 400,
      message: "Only Watched together takes a finished date.",
    },
  );
  await assert.rejects(
    changePick(alice, "movie:1", ben, "watched", "2026-02-30"),
    {
      status: 400,
      message: "Enter a finished date from 1900 through today.",
    },
  );
  assert.deepEqual(await savedWith(alice), [ben]);
  assert.equal((await watchStatus(alice, "movie:1")).status, null);
});

test("saving a pick notifies the friend once in the bell, which opens the title page", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  await changePick(alice, "movie:2", ben, "save");
  await changePick(alice, "movie:2", ben, "save");
  await changePick(ben, "movie:2", alice, "save");
  assert.deepEqual(await bell(alice), []);
  const [item, ...others] = await bell(ben);
  assert.deepEqual(others, []);
  assert.deepEqual(
    { ...item, id: null, createdAt: null },
    {
      id: null,
      kind: "pick",
      actor: "alice",
      actorId: alice,
      actorPhoto: null,
      message: "alice saved Harbor Lights to watch with you.",
      href: "/titles/movie/2",
      createdAt: null,
      read: false,
    },
  );
  // The push extension's read adds the action, for a message from Alice.
  assert.deepEqual(await notification(ben, item.id), {
    visible: true,
    notification: {
      ...item,
      title: "Harbor Lights",
      excerpt: null,
      spoiler: false,
      activity: "saved Harbor Lights to watch with you",
      thread: null,
      comment: null,
    },
  });
  assert.deepEqual(await notification(alice, item.id), { visible: false });
  assert.deepEqual(await readNotification(ben, item.id), {
    href: "/titles/movie/2",
  });

  // Removing it takes the notification away, and saving again is a new pick.
  await changePick(alice, "movie:2", ben, "remove");
  assert.deepEqual(await bell(ben), []);
  await changePick(alice, "movie:2", ben, "save");
  const [again] = await bell(ben);
  assert.equal(again.read, false);
  assert.notEqual(again.id, item.id);
});

test("a pick pushes once under its own setting, and removing it updates the badge", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  const token = await bearerFor(ben);
  const post = async (name: string, body: object) => {
    const response = await action(name, token, body);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  await post("push-device", {
    action: "register",
    token: "a1".repeat(32),
    environment: "sandbox",
    topic: "com.artisanalsoftware.Screenr.dev",
    build: 42,
  });
  const pushed = async () => {
    const sent: Record<string, any>[] = [];
    await deliverPushes({
      send: async ({ payload }: ApnsPush) => {
        sent.push(payload);
        return { result: "sent" };
      },
    } as unknown as Apns);
    return sent;
  };
  await changePick(alice, "movie:2", ben, "save");
  await changePick(alice, "movie:2", ben, "save");
  const [{ id }] = await bell(ben);
  assert.deepEqual(await pushed(), [
    {
      aps: {
        alert: { body: "New activity on Screenr" },
        badge: 1,
        sound: "default",
        "mutable-content": 1,
      },
      notificationId: id,
    },
  ]);
  await changePick(alice, "movie:2", ben, "remove");
  assert.deepEqual(await pushed(), [{ aps: { badge: 0 } }]);

  const { pushSettings } = await post("push-settings", { pick: false });
  assert.equal(pushSettings.pick, false);
  await changePick(alice, "movie:2", ben, "save");
  assert.deepEqual(await pushed(), [{ aps: { badge: 1 } }]);
  // Watching it takes the notification away too, for either friend.
  await changePick(ben, "movie:2", alice, "watched");
  assert.deepEqual(await pushed(), [{ aps: { badge: 0 } }]);
});

test("a pick reaches activity email once, for a friend who turned that on", async () => {
  process.env.EMAIL_TRANSPORT = "resend";
  process.env.RESEND_API_KEY = "test-key-never-used-on-the-network";
  process.env.EMAIL_FROM = "Screenr <screenr@example.test>";
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  const sent: { to: string[]; text: string }[] = [];
  mock.method(globalThis, "fetch", async (_: string, options: RequestInit) => {
    sent.push(JSON.parse(String(options.body)));
    return Response.json({ id: "fixture" });
  });
  const deliver = async () => {
    await db.query(
      "UPDATE notification SET created_at=now()-interval '11 minutes' WHERE email_pending",
    );
    while (await deliverOne());
    return sent.splice(0);
  };
  await changePick(alice, "movie:2", ben, "save");
  assert.deepEqual(await deliver(), []);
  await saveActivityEmail(ben, true);
  await changePick(alice, "tv:3", ben, "save");
  await changePick(alice, "tv:3", ben, "save");
  const [email, ...others] = await deliver();
  assert.deepEqual(others, []);
  assert.deepEqual(email.to, ["ben@example.test"]);
  assert.match(
    email.text,
    /^alice saved The Long Tide to watch with you\.\nhttp:\/\/localhost:3000\/titles\/tv\/3/,
  );
  // One removed before its email goes sends none.
  await changePick(alice, "movie:1", ben, "save");
  await changePick(alice, "movie:1", ben, "remove");
  assert.deepEqual(await deliver(), []);
});

test("the pick action saves, removes, and marks a title watched for the signed-in member", async () => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  const token = await bearerFor(alice);
  const pick = async (change: string, fields: object = {}) => {
    const response = await action("pick", token, {
      title: "movie:1",
      target: ben,
      change,
      ...fields,
    });
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await response.json(), { ok: true });
  };
  await pick("save");
  assert.deepEqual(await savedWith(ben), [alice]);
  await pick("remove");
  assert.deepEqual(await savedWith(ben), []);
  await pick("save");
  await pick("watched", { finishedOn: "2026-01-31" });
  assert.deepEqual(await savedWith(ben), []);
  assert.deepEqual(await watchStatus(alice, "movie:1"), {
    status: "finished",
    finished_on: "2026-01-31",
  });
});
