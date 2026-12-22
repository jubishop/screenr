import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  setup,
  friend,
  db,
  bearerFor,
  databaseTime,
} from "./social-fixture";
import { makeKey, readAll, read, action } from "./member-api-fixture";
import type { Apns, ApnsPush } from "../../src/server/apns";

// The notification of new recommendations from the member's own agent
// (docs/notifications.md#new-recommendations, issue #940): one names every
// title added while it's unread, has no sender, and opens For you.

const {
  addRecommendations,
  changeReason,
  dismissRecommendation,
  openRecommendations,
  withdrawRecommendation,
} = await import("../../src/server/recommendations");
const {
  notification,
  notifications,
  readAllNotifications,
  readNotification,
  saveActivityEmail,
} = await import("../../src/server/notifications");
const { forYou: forYouRead } = await import("../../src/server/for-you");
const { addComment } = await import("../../src/server/comments");
const { deliverPushes } = await import("../../src/server/push");
const { deliverOne } = await import("../../src/server/email");
useDatabase();
process.env.EMAIL_TRANSPORT = "resend";
process.env.RESEND_API_KEY = "test-key-never-used-on-the-network";
process.env.EMAIL_FROM = "Screenr <screenr@example.test>";

let emails: { subject: string; text: string }[];
beforeEach(async () => {
  emails = [];
  mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(url, "https://api.resend.com/emails");
      emails.push(JSON.parse(String(options.body)));
      return Response.json({ id: "fixture" });
    },
  );
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name)
    SELECT 'movie:'||n,'movie',n,'Movie '||n FROM generate_series(11,19) n`,
  );
});
afterEach(() => mock.restoreAll());

const forYou = "/search?tab=for-you";
const recommend = async (member: string, ...titles: number[]) => {
  const outcomes = await addRecommendations(
    member,
    titles.map((n) => ({ title: `movie:${n}` })),
  );
  return outcomes.map(({ result }) => result);
};
const waiting = async (member: string, n: number) =>
  (
    await db.query<{ id: string }>(
      "SELECT id::text FROM recommendation WHERE user_id=$1 AND title_id=$2 AND state='waiting'",
      [member, `movie:${n}`],
    )
  ).rows[0].id;
const bell = async (member: string) =>
  (await notifications(member)).items
    .filter(({ kind }) => kind === "recommendation")
    .map(({ message, read }) => ({ message, read }));
const unread = async (member: string) => (await notifications(member)).unread;

const clear = async (member: string) =>
  readAllNotifications(member, (await notifications(member)).through);

// Registers a device for the member.
async function device(member: string) {
  const response = await action("push-device", await bearerFor(member), {
    action: "register",
    token: "a1".repeat(32),
    environment: "sandbox",
    topic: "com.artisanalsoftware.Screenr.dev",
    build: 42,
  });
  assert.equal(response.status, 200, await response.text());
}
// Sends every queued push, waiting or not, and returns the payloads.
async function pushed() {
  const sent: Record<string, any>[] = [];
  const apns = {
    send: async ({ payload }: ApnsPush) => {
      sent.push(payload);
      return { result: "sent" };
    },
  } as unknown as Apns;
  await db.query("UPDATE push_job SET available_at=now()");
  await deliverPushes(apns);
  return sent;
}
const alerts = (sent: Record<string, any>[]) =>
  sent.filter(({ notificationId }) => notificationId);

test("recommendations added together make one notification that opens For you, and later ones join it while it is unread", async () => {
  const { alice, ben } = await setup();
  assert.deepEqual(await recommend(alice, 11), ["added"]);
  const [first] = (await notifications(alice)).items;
  assert.deepEqual(
    { ...first, id: null, createdAt: null },
    {
      id: null,
      kind: "recommendation",
      actor: "Your agent",
      actorId: alice,
      actorPhoto: null,
      message: "Your agent recommended Movie 11.",
      href: forYou,
      createdAt: null,
      read: false,
    },
  );
  assert.equal(await unread(alice), 1);
  // It's the member's alone.
  assert.deepEqual(await bell(ben), []);

  // More join it and move it to now, though one was already waiting.
  await db.query(
    "UPDATE notification SET created_at=now()-interval '3 days' WHERE id=$1",
    [first.id],
  );
  const before = await databaseTime();
  assert.deepEqual(await recommend(alice, 11, 12, 13), [
    "already_waiting",
    "added",
    "added",
  ]);
  const joined = (await notifications(alice)).items[0];
  assert.equal(joined.id, first.id);
  assert.equal(joined.message, "Your agent recommended 3 titles.");
  assert.ok(Date.parse(joined.createdAt) >= before.getTime());
  assert.equal(await unread(alice), 1);

  // Neither a new reason nor a request that adds nothing notifies.
  await readNotification(alice, first.id);
  await changeReason(alice, await waiting(alice, 12), "A new reason.");
  await addRecommendations(alice, [
    { title: "movie:13", reason: "Another reason." },
  ]);
  assert.equal(await unread(alice), 0);

  // Once it's read, the next ones start another.
  await recommend(alice, 14);
  assert.deepEqual(await bell(alice), [
    { message: "Your agent recommended Movie 14.", read: false },
    { message: "Your agent recommended 3 titles.", read: true },
  ]);
});

test("the notification counts what still waits, and goes once every title is dismissed or withdrawn", async () => {
  const { alice } = await setup();
  await device(alice);
  await recommend(alice, 11, 12, 13);
  await clear(alice);
  await recommend(alice, 14, 15);
  await pushed();
  const [{ id }] = (await notifications(alice)).items;

  await dismissRecommendation(alice, await waiting(alice, 14));
  assert.deepEqual((await bell(alice))[0], {
    message: "Your agent recommended Movie 15.",
    read: false,
  });
  // The member's count is the same, so no badge changes.
  assert.deepEqual(await pushed(), []);

  // A screen that the app remembers carries the unread count, so hiding the
  // notification with its last title makes the app read it again.
  const mark = async () =>
    (await db.query("SELECT mark::text FROM screen_change")).rows[0].mark;
  const remembered = await mark();
  await withdrawRecommendation(alice, await waiting(alice, 15));
  assert.notEqual(await mark(), remembered);
  assert.deepEqual(await bell(alice), [
    { message: "Your agent recommended 3 titles.", read: true },
  ]);
  assert.equal(await unread(alice), 0);
  assert.deepEqual(await notification(alice, id), { visible: false });
  assert.deepEqual(await pushed(), [{ aps: { badge: 0 } }]);

  // The next ones don't bring it back.
  await recommend(alice, 16);
  assert.deepEqual((await bell(alice))[0], {
    message: "Your agent recommended Movie 16.",
    read: false,
  });
  assert.notEqual((await notifications(alice)).items[0].id, id);
});

test("a batch pushes one alert two minutes after its first title, and joining one already sent pushes nothing", async () => {
  const { alice } = await setup();
  await device(alice);
  const before = await databaseTime();
  await recommend(alice, 11);
  await recommend(alice, 12, 13);
  const { rows } = await db.query(
    `SELECT available_at BETWEEN $1::timestamptz+interval '2 minutes'
      AND now()+interval '2 minutes' AS waiting FROM push_job`,
    [before],
  );
  assert.deepEqual(rows, [{ waiting: true }]);
  const [{ id }] = (await notifications(alice)).items;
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
  await recommend(alice, 14);
  assert.deepEqual(await pushed(), []);

  // What the alert's extension reads.
  const [item] = (await notifications(alice)).items;
  const alert = (await notification(alice, id)).notification!;
  assert.deepEqual(alert, {
    ...item,
    title: null,
    excerpt: null,
    spoiler: false,
    thread: null,
    comment: null,
    activity: null,
  });

  // Dismissed within the two minutes, a batch sends no alert.
  await readNotification(alice, id);
  await pushed();
  await recommend(alice, 15);
  await dismissRecommendation(alice, await waiting(alice, 15));
  assert.deepEqual(alerts(await pushed()), []);
});

test("opening the tab reads the batch and updates the badge, and the next batch pushes again", async () => {
  const { alice, ben } = await setup();
  // A new friendship notifies Alice too, which the tab leaves unread.
  await friend(alice, ben);
  await device(alice);
  await pushed();
  await recommend(alice, 11, 12);
  assert.equal(alerts(await pushed()).length, 1);
  assert.equal(await unread(alice), 2);

  // Another member's opening changes nothing.
  await openRecommendations(ben);
  assert.equal(await unread(alice), 2);
  await openRecommendations(alice);
  assert.deepEqual(await bell(alice), [
    { message: "Your agent recommended 2 titles.", read: true },
  ]);
  assert.equal(await unread(alice), 1);
  assert.deepEqual(await pushed(), [{ aps: { badge: 1 } }]);
  // With nothing unread, another visit updates no badge.
  await openRecommendations(alice);
  assert.deepEqual(await pushed(), []);

  await recommend(alice, 13);
  assert.deepEqual(await bell(alice), [
    { message: "Your agent recommended Movie 13.", read: false },
    { message: "Your agent recommended 2 titles.", read: true },
  ]);
  const [{ id }] = (await notifications(alice)).items;
  assert.deepEqual(
    (await pushed()).map(({ aps, notificationId }) => [
      aps.badge,
      notificationId,
    ]),
    [[2, id]],
  );

  // A batch seen within its two minutes sends no alert.
  await openRecommendations(alice);
  await pushed();
  await recommend(alice, 14);
  await openRecommendations(alice);
  assert.deepEqual(await pushed(), [{ aps: { badge: 1 } }]);
});

// The tab reports the last title it showed, so one that arrives after its read
// and before its report stays new and unread.
test("a batch the tab didn't show stays new and unread, and its alert still goes", async () => {
  const { alice, ben } = await setup();
  await device(alice);
  const token = await bearerFor(alice);
  const open = async (through?: string) =>
    (await action("open-recommendations", token, { through })).status;
  const isNew = async () =>
    (await forYouRead(alice)).waiting.map((item) => item.isNew);
  await recommend(alice, 11);
  const shown = await waiting(alice, 11);
  await recommend(alice, 12);
  assert.equal(await open(shown), 200);
  assert.deepEqual(await isNew(), [false, true]);
  assert.equal(await unread(alice), 1);
  assert.equal(alerts(await pushed()).length, 1);

  // The next read shows it, and its report reads the notification.
  const next = await waiting(alice, 12);
  assert.equal(await open(next), 200);
  assert.deepEqual(await isNew(), [false, false]);
  assert.equal(await unread(alice), 0);
  assert.deepEqual(await pushed(), [{ aps: { badge: 0 } }]);

  // A report from a device that showed less, arriving late, makes nothing
  // new again.
  assert.equal(await open(shown), 200);
  assert.deepEqual(await isNew(), [false, false]);

  // Once the titles it didn't show are gone, its report reads the rest.
  await recommend(alice, 13);
  const kept = await waiting(alice, 13);
  await recommend(alice, 14);
  await withdrawRecommendation(alice, await waiting(alice, 14));
  assert.equal(await open(kept), 200);
  assert.equal(await unread(alice), 0);

  // Only the member's own recommendation can be named.
  await recommend(ben, 15);
  await recommend(alice, 15);
  for (const through of [await waiting(ben, 15), "0", "nonsense"])
    assert.equal(await open(through), 404);
  assert.equal(await unread(alice), 1);

  // iPhone builds from before the report named one send none, and see
  // everything there.
  assert.equal(await open(), 200);
  assert.equal(await unread(alice), 0);
});

// Such a batch joined a notification whose alert had gone. The report reads
// that one, and the batch gets its own, so an unread one never tells of a title
// the member has seen.
test("a batch that arrives as the tab opens gets its own notification, whose alert goes unless the tab shows it", async () => {
  const { alice } = await setup();
  await device(alice);
  await recommend(alice, 11);
  assert.equal(alerts(await pushed()).length, 1);
  await recommend(alice, 12, 13);
  assert.deepEqual(await pushed(), []);
  await openRecommendations(alice, await waiting(alice, 11));
  assert.deepEqual(await bell(alice), [
    { message: "Your agent recommended 2 titles.", read: false },
    { message: "Your agent recommended Movie 11.", read: true },
  ]);
  const [{ id }] = (await notifications(alice)).items;
  assert.deepEqual(
    (await pushed()).map(({ aps, notificationId }) => [
      aps.badge,
      notificationId,
    ]),
    [[1, id]],
  );

  // The same report again, as from another device, leaves it.
  await openRecommendations(alice, await waiting(alice, 11));
  assert.deepEqual(await pushed(), []);

  // Once the agent withdraws what the tab never showed, nothing is unread, and
  // the next batch pushes.
  await withdrawRecommendation(alice, await waiting(alice, 12));
  await withdrawRecommendation(alice, await waiting(alice, 13));
  assert.equal(await unread(alice), 0);
  assert.deepEqual(await pushed(), [{ aps: { badge: 0 } }]);
  await recommend(alice, 14);
  assert.equal(alerts(await pushed()).length, 1);

  // The tab's next read shows the arrival within its two minutes.
  await recommend(alice, 15);
  await openRecommendations(alice, await waiting(alice, 14));
  await openRecommendations(alice, await waiting(alice, 15));
  assert.deepEqual(await pushed(), [{ aps: { badge: 0 } }]);
});

test("turning the setting off stops the alert and keeps the bell entry and badge", async () => {
  const { alice } = await setup();
  await device(alice);
  const token = await bearerFor(alice);
  const response = await action("push-settings", token, {
    recommendation: false,
  });
  assert.equal(response.status, 200);
  const { pushSettings } = await response.json();
  assert.deepEqual(pushSettings, {
    friendRequest: true,
    friendAccepted: true,
    comment: true,
    reply: true,
    friendActivity: true,
    recommendation: false,
    mention: true,
  });
  await recommend(alice, 11, 12);
  assert.deepEqual(await pushed(), [{ aps: { badge: 1 } }]);
  assert.deepEqual(await bell(alice), [
    { message: "Your agent recommended 2 titles.", read: false },
  ]);
});

test("a batch reaches activity email once, with a link to For you, for members who turned it on", async () => {
  const { alice } = await setup();
  const due = () =>
    db.query(
      "UPDATE notification SET created_at=now()-interval '11 minutes' WHERE email_pending",
    );
  await recommend(alice, 11);
  await due();
  assert.equal(await deliverOne(), false);
  await clear(alice);

  await saveActivityEmail(alice, true);
  await recommend(alice, 12);
  await recommend(alice, 13);
  assert.equal(await deliverOne(), false);
  await due();
  await deliverOne();
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /Your agent recommended 2 titles\./);
  assert.ok(
    emails[0].text.includes("http://localhost:3000/search?tab=for-you"),
    emails[0].text,
  );
  // Joining it after the email sends no second one.
  await recommend(alice, 14);
  await due();
  assert.equal(await deliverOne(), false);
  await clear(alice);

  // One withdrawn before the email goes isn't in it.
  await recommend(alice, 15);
  await withdrawRecommendation(alice, await waiting(alice, 15));
  await due();
  await deliverOne();
  assert.equal(emails.length, 1);

  // Nor is one the member saw in the tab.
  await recommend(alice, 17);
  await openRecommendations(alice);
  await due();
  await deliverOne();
  assert.equal(emails.length, 1);

  // A suspended member gets no email, and their bell keeps the entry.
  await recommend(alice, 16);
  await due();
  await db.query("INSERT INTO member_suspension(user_id) VALUES($1)", [alice]);
  await deliverOne();
  assert.equal(emails.length, 1);
  await db.query("DELETE FROM member_suspension");
  assert.equal(await unread(alice), 1);
});

test("the member API lists it with the member as its actor and no title for several", async () => {
  const { alice } = await setup();
  const { key } = await makeKey(alice);
  await recommend(alice, 11, 12);
  const [several] = await readAll(key, "/me/notifications");
  assert.equal(several.kind, "recommendation");
  assert.equal(several.actor.userId, alice);
  assert.equal(several.message, "Your agent recommended 2 titles.");
  assert.equal(several.title, null);
  assert.equal(several.entryId, null);
  assert.equal(several.commentId, null);
  await dismissRecommendation(alice, await waiting(alice, 11));
  const [one] = await readAll(key, "/me/notifications");
  assert.equal(one.title.id, "movie:12");
  assert.equal(
    (await read(key, "/me/settings")).pushNotifications.recommendation,
    true,
  );
});

// iPhone build 1.0 (10) decodes the whole list at once and requires these
// fields of every notification, so none may be missing or null. Its own
// models read the kind as unknown and show `message`.
test("every notification has the fields older iPhone builds require", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await addComment(ben, conversation, "Answer", false);
  await recommend(alice, 11, 12);
  const { items } = JSON.parse(JSON.stringify(await notifications(alice)));
  assert.equal(items[0].kind, "recommendation");
  for (const item of items)
    for (const field of [
      "id",
      "kind",
      "actor",
      "actorId",
      "message",
      "href",
      "createdAt",
    ])
      assert.equal(typeof item[field], "string", `${item.kind} ${field}`);
});

// The release before db/065-recommendation-notifications.sql runs on its
// schema while it deploys, and after a rollback. It reads visible_notification
// in every list, count, push, and email.
test("the previous release's view leaves out notifications without a sender", async () => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await recommend(alice, 11);
  const { rows } = await db.query(
    "SELECT kind FROM visible_notification WHERE recipient_id=$1",
    [alice],
  );
  assert.deepEqual(rows, [{ kind: "friend_accepted" }]);
});

test("only a recommendation notification may lack a sender", async () => {
  const { alice, ben } = await setup();
  await assert.rejects(
    db.query(
      "INSERT INTO notification(recipient_id,actor_id,kind) VALUES($1,$2,'recommendation')",
      [alice, ben],
    ),
    /notification_actor_check/,
  );
  await assert.rejects(
    db.query(
      "INSERT INTO notification(recipient_id,kind,friendship_created_at) VALUES($1,'friend_request',now())",
      [alice],
    ),
    /notification_actor_check/,
  );
});
