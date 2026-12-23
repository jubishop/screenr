import { test, mock } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  setup,
  friend,
  person,
  bearerFor,
  captureFailures,
  assertNotLogged,
  withFailingDeletes,
} from "./social-fixture";
import { acceptReports } from "./failure-fixture";

const { POST } = await import("../../src/app/api/screenr/[action]/route");
const { runWorkerPass } = await import("../../src/server/worker-pass");
const { addComment, createDiscussionPost } =
  await import("../../src/server/comments");
const { changePick } = await import("../../src/server/picks");
const { queueBadgePush } = await import("../../src/server/push");
const { addRecommendations, withdrawRecommendation } =
  await import("../../src/server/recommendations");
const { updateWatchStatus } = await import("../../src/server/title-actions");
useDatabase();

// The worker's periodic cleanup, which its first pass and every 60th run
// (docs/running-screenr.md#email-worker).
const cleanup = () => runWorkerPass(0);

test("worker cleanup deletes expired sessions with their push devices and pending pushes", async () => {
  const alice = await person("alice");
  const phone = await bearerFor(alice);
  const tablet = await bearerFor(alice);
  const devices = { [phone]: "a1".repeat(32), [tablet]: "b2".repeat(32) };
  for (const [session, token] of Object.entries(devices)) {
    const response = await POST(
      new Request("http://localhost:3000/api/screenr/push-device", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "register",
          token,
          environment: "sandbox",
          topic: "com.artisanalsoftware.Screenr.dev",
          build: 42,
        }),
      }),
      { params: Promise.resolve({ action: "push-device" }) },
    );
    assert.equal(response.status, 200);
  }
  await queueBadgePush(alice);
  // A signed bearer token starts with the stored session token.
  const stored = (bearer: string) => decodeURIComponent(bearer).split(".")[0];
  await db.query(
    `UPDATE session SET "expiresAt"=now()-interval '1 second' WHERE token=$1`,
    [stored(tablet)],
  );
  await cleanup();
  const kept = await db.query(
    `SELECT (SELECT array_agg(token) FROM session) AS sessions,
      (SELECT array_agg(token) FROM push_device) AS devices,
      (SELECT array_agg(token) FROM push_job) AS pushes`,
  );
  assert.deepEqual(kept.rows[0], {
    sessions: [stored(phone)],
    devices: [devices[phone]],
    pushes: [devices[phone]],
  });
});

test("worker cleanup deletes notifications more than a year old once read or hidden, and keeps unread ones their recipient sees", async () => {
  const { alice, ben, cam, conversation } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  await addComment(ben, conversation, "Loved it", false);
  const names = { [alice]: "alice", [ben]: "ben", [cam]: "cam" };
  // Each notification's age and whether its recipient has read it. A
  // recipient read each read one yesterday: its age counts from its arrival.
  // The requests are hidden, since Ben and Cam accepted them.
  const ages: [string, string, string, string, boolean][] = [
    [alice, ben, "comment", "1 year 1 day", true],
    [alice, ben, "friend_accepted", "1 year -1 day", true],
    [alice, cam, "friend_accepted", "3 years", false],
    [ben, alice, "friend_request", "3 years", true],
    [cam, alice, "friend_request", "2 years", false],
  ];
  for (const [recipient, actor, kind, age, read] of ages) {
    const { rowCount } = await db.query(
      `UPDATE notification SET created_at=now()-$4::interval,
        read_at=CASE WHEN $5 THEN now()-interval '1 day' END
      WHERE recipient_id=$1 AND actor_id=$2 AND kind=$3`,
      [recipient, actor, kind, age, read],
    );
    assert.equal(rowCount, 1);
  }
  await cleanup();
  const { rows } = await db.query(
    "SELECT recipient_id,actor_id,kind FROM notification ORDER BY id",
  );
  assert.deepEqual(
    rows.map(
      ({ recipient_id, actor_id, kind }) =>
        `${names[recipient_id]} ← ${names[actor_id]} ${kind}`,
    ),
    ["alice ← ben friend_accepted", "alice ← cam friend_accepted"],
  );
});

// Lifting a suspension restores everything it hid
// (docs/data-and-access.md#member-suspension), so the cleanup keeps old
// unread notifications to or from a suspended member.
test("worker cleanup keeps old unread notifications a suspension hides, so lifting it restores them", async () => {
  const { alice, ben, cam, conversation } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  await addComment(ben, conversation, "Loved it", false);
  await addComment(cam, conversation, "Me too", false);
  await db.query(
    `UPDATE notification SET created_at=now()-interval '2 years',read_at=NULL
    WHERE recipient_id=$1 AND kind='comment'`,
    [alice],
  );
  // Ben is suspended, and Cam's comment is removed.
  await db.query("INSERT INTO member_suspension(user_id) VALUES($1)", [ben]);
  await db.query("UPDATE comment SET removed_at=now() WHERE author_id=$1", [
    cam,
  ]);
  await cleanup();
  await db.query("DELETE FROM member_suspension WHERE user_id=$1", [ben]);
  const { rows } = await db.query(
    `SELECT n.actor_id,v.id IS NOT NULL AS shown FROM notification n
    LEFT JOIN bell_notification v ON v.id=n.id
    WHERE n.recipient_id=$1 AND n.kind='comment' AND n.read_at IS NULL`,
    [alice],
  );
  assert.deepEqual(rows, [{ actor_id: ben, shown: true }]);
});

// A reply's notice also hides while the owner of the post it replies on is
// suspended, though neither its author nor its recipient is.
test("worker cleanup keeps old unread replies on a suspended member's post, so lifting the suspension restores them", async () => {
  const { alice, ben, cam, conversation } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  const comment = await addComment(ben, conversation, "Loved it", false);
  await addComment(cam, conversation, "Me too", false, comment);
  // Cam's reply to Ben on Alice's post, which Ben hasn't read.
  const { rowCount } = await db.query(
    `UPDATE notification SET created_at=now()-interval '2 years',read_at=NULL
    WHERE recipient_id=$1 AND kind='reply'`,
    [ben],
  );
  assert.equal(rowCount, 1);
  await db.query("INSERT INTO member_suspension(user_id) VALUES($1)", [alice]);
  await cleanup();
  await db.query("DELETE FROM member_suspension WHERE user_id=$1", [alice]);
  const { rows } = await db.query(
    `SELECT n.actor_id,v.id IS NOT NULL AS shown FROM notification n
    LEFT JOIN bell_notification v ON v.id=n.id
    WHERE n.recipient_id=$1 AND n.kind='reply' AND n.read_at IS NULL`,
    [ben],
  );
  assert.deepEqual(rows, [{ actor_id: cam, shown: true }]);
});

// Every write to notification advances the change mark that remembered feed
// and profile screens answer 304 by, even one that deletes nothing, so a
// cleanup with nothing to prune skips the delete.
test("worker cleanup with no notification to prune leaves remembered screens current", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await addComment(ben, conversation, "Loved it", false);
  // Old but unread and shown to their recipients, so they stay, as does
  // Ben's request from Alice, which his acceptance hid, while it is new.
  await db.query(
    `UPDATE notification SET created_at=now()-interval '2 years',read_at=NULL
    WHERE id IN (SELECT id FROM bell_notification)`,
  );
  const state = async () =>
    (
      await db.query(
        `SELECT (SELECT mark FROM screen_change),
          (SELECT count(*)::int FROM notification) AS notifications`,
      )
    ).rows[0];
  const before = await state();
  assert.ok(before.notifications > 0);
  await cleanup();
  assert.deepEqual(await state(), before);
});

test("worker cleanup deletes catalog data for titles nothing references once it has been expired for 30 days", async () => {
  // Alice's Recommend references movie:1, her Not interested movie:8, her
  // post's # mention movie:9, her agent's withdrawn recommendation movie:10,
  // and her pick with Ben movie:11.
  const { alice, ben } = await setup();
  // Details expire a day after they are fetched, or at a failed refresh's
  // retry time. A search result whose details never loaded expires when
  // stored.
  await db.query(
    `UPDATE title SET fetched_at=now()-interval '60 days',stored_at=now()-interval '90 days'
    WHERE id='movie:1'`,
  );
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,fetched_at,retry_after,stored_at) VALUES
    ('movie:2','movie',2,'Forgotten',now()-interval '60 days',NULL,now()-interval '90 days'),
    ('movie:3','movie',3,'Still listed',now()-interval '60 days',NULL,now()-interval '90 days'),
    ('movie:4','movie',4,'New search result','epoch',NULL,now()),
    ('movie:5','movie',5,'Old search result','epoch',NULL,now()-interval '31 days'),
    ('movie:6','movie',6,'Retried lately',now()-interval '60 days',now()-interval '29 days',now()-interval '90 days'),
    ('movie:7','movie',7,'Fetched lately',now()-interval '30 days',NULL,now()-interval '90 days'),
    ('movie:8','movie',8,'Ruled out',now()-interval '60 days',NULL,now()-interval '90 days'),
    ('movie:9','movie',9,'Mentioned',now()-interval '60 days',NULL,now()-interval '90 days'),
    ('movie:10','movie',10,'From her agent',now()-interval '60 days',NULL,now()-interval '90 days'),
    ('movie:11','movie',11,'To watch with Ben',now()-interval '60 days',NULL,now()-interval '90 days')`,
  );
  await friend(alice, ben);
  await changePick(alice, "movie:11", ben, "save");
  await addRecommendations(alice, [{ title: "movie:10" }]);
  await withdrawRecommendation(
    alice,
    (await db.query("SELECT id::text FROM recommendation")).rows[0].id,
  );
  await updateWatchStatus(alice, "movie:8", "not_interested");
  // A title is mentioned only while the writer has interacted with it, but
  // the mention outlasts the interaction. Not interested, unlike other
  // statuses, leaves no conversation behind.
  await updateWatchStatus(alice, "movie:9", "not_interested");
  await createDiscussionPost(alice, "Mentioned was not for me.", false, [
    { type: "title", start: 0, length: 9, titleId: "movie:9" },
  ]);
  await updateWatchStatus(alice, "movie:9", null);
  // Availability refreshes once refresh_after passes, and a trailer once it
  // expires.
  await db.query(
    `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after) VALUES
    ('movie:1','US','{}',now()-interval '60 days',now()-interval '59 days'),
    ('movie:2','US','{}',now()-interval '32 days',now()-interval '31 days'),
    ('movie:3','US','{}',now()-interval '30 days',now()-interval '29 days'),
    ('movie:8','US','{}',now()-interval '60 days',now()-interval '59 days')`,
  );
  await db.query(
    `INSERT INTO title_trailer(title_id,trailer,expires_at) VALUES
    ('movie:1',NULL,now()-interval '59 days'),
    ('movie:2',NULL,now()-interval '31 days'),
    ('movie:3',NULL,now()-interval '31 days'),
    ('movie:8',NULL,now()-interval '59 days')`,
  );
  await cleanup();
  const kept = await db.query(
    `SELECT (SELECT array_agg(id ORDER BY id) FROM title) AS titles,
      (SELECT array_agg(title_id ORDER BY title_id) FROM title_availability) AS availability,
      (SELECT array_agg(title_id ORDER BY title_id) FROM title_trailer) AS trailers`,
  );
  assert.deepEqual(kept.rows[0], {
    titles: [
      "movie:1",
      "movie:10",
      "movie:11",
      "movie:3",
      "movie:4",
      "movie:6",
      "movie:7",
      "movie:8",
      "movie:9",
    ],
    availability: ["movie:1", "movie:3", "movie:8"],
    trailers: ["movie:1", "movie:8"],
  });
});

test("a failing cleanup step logs worker cleanup failed on each run but reaches Sentry once, and neither fails the pass nor stops the later steps", async (t) => {
  const reports = acceptReports();
  t.after(() => {
    mock.restoreAll();
    delete process.env.SENTRY_DSN;
  });
  const printed = captureFailures(t);
  await bearerFor(await person("alice"));
  await db.query(`UPDATE session SET "expiresAt"=now()-interval '1 second'`);
  // The first step, deleting expired email jobs, fails on every run.
  await withFailingDeletes("email_job", undefined, async () => {
    await cleanup();
    await runWorkerPass(60);
  });
  assert.equal((await db.query("SELECT 1 FROM session")).rowCount, 0);
  const failure = {
    event: "worker cleanup failed",
    step: "email jobs",
    error: "DatabaseError",
    code: "23503",
  };
  assert.deepEqual(
    printed.map((line) => {
      const { stack, ...fields } = JSON.parse(line);
      assert.ok(stack.length > 0, line);
      return fields;
    }),
    [failure, failure],
  );
  assert.deepEqual(
    reports().map(({ contexts }) => contexts.failure),
    [failure],
  );
  assertNotLogged(printed, ["Private detail"]);
});
