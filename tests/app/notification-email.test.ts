import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  useDatabase,
  setup,
  friend,
  db,
  captureFailures,
  databaseTime,
  failureEvents,
} from "./social-fixture";
// This file's own hang() makes Resend hang.
import { hang as hangBound } from "./process-waits";
import { changeRelationship } from "../../src/server/relationships";
import { addComment, removeComment } from "../../src/server/comments";
import {
  notifications,
  readNotification,
  saveActivityEmail,
} from "../../src/server/notifications";
import { setReaction } from "../../src/server/reactions";
import {
  updateTitleActivity,
  updateWatchStatus,
} from "../../src/server/title-actions";
import { saveReview } from "../../src/server/reviews";
import { saveActivityNotifications } from "../../src/server/friend-activity";
import { deliverOne, queueCode } from "../../src/server/email";
import { domainLock } from "../../src/server/db";
import { ActivityEmailSetting } from "../../src/components/activity-email-setting";

useDatabase();
process.env.EMAIL_TRANSPORT = "resend";
process.env.RESEND_API_KEY = "test-key-never-used-on-the-network";
process.env.EMAIL_FROM = "Screenr <screenr@example.test>";
let sent: { to: string[]; subject: string; text: string; key: string }[];
let fail = false;
// Set by `hang`: the next Resend request waits until the test answers it.
let hung: { request: () => void; answer: Promise<void> } | undefined;
beforeEach(async () => {
  await db.query("TRUNCATE email_job CASCADE");
  sent = [];
  fail = false;
  hung = undefined;
  mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(url, "https://api.resend.com/emails");
      sent.push({
        ...JSON.parse(String(options.body)),
        key: new Headers(options.headers).get("Idempotency-Key"),
      });
      if (hung) {
        const { request, answer } = hung;
        hung = undefined;
        request();
        await answer;
      }
      return fail
        ? new Response("Unavailable", { status: 503 })
        : Response.json({ id: "fixture" });
    },
  );
});
afterEach(() => mock.restoreAll());
const due = () =>
  db.query(
    "UPDATE notification SET created_at=now()-interval '11 minutes' WHERE email_pending",
  );
const retry = () =>
  db.query("UPDATE email_job SET available_at=now() WHERE sent_at IS NULL");
// Makes Resend hang on the next request, as during a provider incident.
// `requested` settles once the request arrives; `answer` lets Resend reply.
function hang() {
  let request!: () => void;
  let answer!: () => void;
  const requested = new Promise<void>((resolve) => (request = resolve));
  hung = {
    request,
    answer: new Promise<void>((resolve) => (answer = resolve)),
  };
  return { requested, answer };
}

test("email is opt-in without a backlog, waits ten minutes, groups unread events, and sends them once", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await addComment(ben, conversation, "Before opt-in", false);
  await saveActivityEmail(alice, true);
  await addComment(ben, conversation, "First unread secret", true);
  await addComment(ben, conversation, "Already read", false);
  await readNotification(alice, (await notifications(alice)).items[0].id);
  assert.equal(await deliverOne(), false);
  assert.equal(sent.length, 0);
  await due();
  const latest = await addComment(
    ben,
    conversation,
    "Within the same window",
    false,
  );
  await Promise.all([deliverOne(), deliverOne()]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["alice@example.test"]);
  assert.equal(sent[0].subject, "2 unread notifications on Screenr");
  assert.ok(sent[0].text.includes(`reply=${latest}`));
  assert.ok(!/secret|Already read|Before opt-in/.test(sent[0].text));
  assert.match(
    sent[0].text,
    /Manage activity emails: http:\/\/localhost:3000\/account/,
  );
  assert.equal(await deliverOne(), false);
});

test("a friend's activity reaches activity email under the opt-in, naming its card's current actions", async () => {
  const { alice, ben } = await setup();
  await friend(alice, ben);
  await readNotification(alice, (await notifications(alice)).items[0].id);
  await saveActivityNotifications(alice, ben, true);
  await updateWatchStatus(ben, "movie:1", "finished");
  await due();
  await deliverOne();
  assert.equal(sent.length, 0, "Activity email stays off until turned on");
  await readNotification(alice, (await notifications(alice)).items[0].id);

  await saveActivityEmail(alice, true);
  const finished = await updateWatchStatus(ben, "movie:1", "watching");
  await saveReview(ben, "movie:1", 5, "Secret ending", true);
  await due();
  await deliverOne();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, "1 unread notification on Screenr");
  assert.match(
    sent[0].text,
    new RegExp(
      `^ben is watching and reviewed Test Movie\\.\\nhttp://localhost:3000/titles/movie/1\\?item=${finished}\\n`,
    ),
  );
  assert.ok(!sent[0].text.includes("Secret ending"));
});

test("a mention reaches activity email under the opt-in without the text", async () => {
  const { alice, ben, cam, conversation } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  await friend(ben, cam);
  await saveActivityEmail(cam, true);
  const body = "cam, the ending is a secret";
  const reply = await addComment(ben, conversation, body, false, undefined, [
    { type: "member", start: 0, length: 3, userId: cam },
  ]);
  await due();
  await deliverOne();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["cam@example.test"]);
  assert.match(
    sent[0].text,
    new RegExp(
      `^ben mentioned you in a reply about Test Movie\\.\\nhttp://localhost:3000/titles/movie/1\\?item=${conversation}&reply=${reply}`,
    ),
  );
  assert.ok(!sent[0].text.includes("secret"));
});

test("the Activity emails setting names every kind of notification it emails", () => {
  const text = renderToStaticMarkup(
    createElement(ActivityEmailSetting, {
      enabled: true,
      refresh: async () => {},
    }),
  ).replace(/\s+/g, " ");
  assert.match(
    text,
    /Get an email about friend requests, new friendships, comments, replies, mentions, titles friends save to watch with you, activity from friends you choose, and recommendations from your agent\./,
  );
});

test("pending emails recheck removal, blocking, friendship, and read state before retry", async () => {
  // Each failed send logs a failure line, which this test reads.
  const printed = captureFailures();
  const { alice, ben, cam, conversation } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  await saveActivityEmail(alice, true);
  const removed = await addComment(ben, conversation, "Remove this", false);
  await addComment(cam, conversation, "Block this", false);
  await due();
  fail = true;
  await deliverOne();
  assert.equal(sent.length, 1);
  await removeComment(alice, removed);
  await changeRelationship(alice, cam, "block");
  await retry();
  fail = false;
  await deliverOne();
  assert.equal(
    sent.length,
    1,
    "No inaccessible content reaches the provider again",
  );
  await addComment(ben, conversation, "Read before retry", false);
  await due();
  fail = true;
  await deliverOne();
  await readNotification(alice, (await notifications(alice)).items[0].id);
  await retry();
  await deliverOne();
  assert.equal(sent.length, 2);
  await addComment(ben, conversation, "Unfriend before delivery", false);
  await changeRelationship(alice, ben, "remove");
  await due();
  await deliverOne();
  assert.equal(sent.length, 2);
  assert.deepEqual(failureEvents(printed), [
    "email delivery failed",
    "email delivery failed",
  ]);
});

test("retries reuse their key and fixed batch, while sign-in codes retain delivery priority", async () => {
  // Each failed send logs a failure line, which this test reads.
  const printed = captureFailures();
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await saveActivityEmail(alice, true);
  await addComment(ben, conversation, "First batch", false);
  await due();
  fail = true;
  await deliverOne();
  assert.equal(await deliverOne(), false, "Retry observes its backoff");
  await addComment(ben, conversation, "Next window", false);
  await retry();
  await queueCode({ email: "login@example.test", otp: "123456" });
  fail = false;
  await deliverOne();
  assert.equal(sent[1].subject, "Your Screenr sign-in code");
  await deliverOne();
  assert.equal(sent[0].key, sent[2].key);
  assert.equal(sent[2].subject, "1 unread notification on Screenr");
  assert.equal(await deliverOne(), false);
  await due();
  await deliverOne();
  assert.equal(sent.length, 4);
  assert.notEqual(sent[3].key, sent[2].key);
  assert.deepEqual(failureEvents(printed), ["email delivery failed"]);
});

test("opt-out cancels queued retries and pending windows, even if the member opts back in", async () => {
  // Each failed send logs a failure line, which this test reads.
  const printed = captureFailures();
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await saveActivityEmail(alice, true);
  await addComment(ben, conversation, "Queued", false);
  await due();
  fail = true;
  await deliverOne();
  await addComment(ben, conversation, "Not queued yet", false);
  await saveActivityEmail(alice, false);
  await saveActivityEmail(alice, true);
  await retry();
  await due();
  assert.equal(await deliverOne(), false);
  assert.equal(sent.length, 1);
  assert.deepEqual(failureEvents(printed), ["email delivery failed"]);
});

test("a database error while building an activity email still records the attempt and its backoff", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await saveActivityEmail(alice, true);
  await addComment(ben, conversation, "Queued", false);
  await due();
  const printed = captureFailures();
  const before = await databaseTime();
  // Reading the email's notifications fails, which aborts the transaction.
  await db.query(
    "ALTER VIEW bell_notification RENAME TO bell_notification_hidden",
  );
  try {
    assert.equal(await deliverOne(), true);
  } finally {
    await db.query(
      "ALTER VIEW bell_notification_hidden RENAME TO bell_notification",
    );
  }
  // The retry waits 2 seconds after the failure, which came between `before`
  // and this read.
  const { rows } = await db.query(
    `SELECT id,attempts,available_at BETWEEN $1::timestamptz+interval '2 seconds'
      AND now()+interval '2 seconds' AS delayed,sent_at FROM email_job`,
    [before],
  );
  assert.deepEqual(
    rows.map(({ id, ...job }) => job),
    [{ attempts: 1, delayed: true, sent_at: null }],
  );
  // Lengthening the wait keeps this pass inside it however long load holds
  // the test.
  await db.query(
    "UPDATE email_job SET available_at=available_at+interval '1 hour'",
  );
  assert.equal(await deliverOne(), false, "The retry waits for its backoff");
  assert.equal(printed.length, 1, printed.join("\n"));
  const { stack, ...failure } = JSON.parse(printed[0]);
  assert.ok(stack.length > 0);
  assert.deepEqual(failure, {
    event: "email delivery failed",
    job: rows[0].id,
    kind: "activity",
    attempt: 1,
    final: false,
    error: "DatabaseError",
    code: "42P01",
  });
  await retry();
  assert.equal(await deliverOne(), true);
  assert.equal(sent.length, 1);
});

test("a changed retry omits read events and uses a key for its current content", async () => {
  // Each failed send logs a failure line, which this test reads.
  const printed = captureFailures();
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await saveActivityEmail(alice, true);
  await addComment(ben, conversation, "Keep", false);
  const omit = await addComment(ben, conversation, "Omit", false);
  await due();
  fail = true;
  await deliverOne();
  await readNotification(alice, (await notifications(alice)).items[0].id);
  await retry();
  fail = false;
  await deliverOne();
  assert.equal(sent[1].subject, "1 unread notification on Screenr");
  assert.ok(!sent[1].text.includes(`reply=${omit}`));
  assert.notEqual(sent[0].key, sent[1].key);
  assert.deepEqual(failureEvents(printed), ["email delivery failed"]);
});

test("a slow sign-in email does not delay an unrelated friendship request", async () => {
  const { alice, ben } = await setup();
  await queueCode({ email: "slow@example.test", otp: "234567" });
  let started!: () => void;
  let finish!: () => void;
  const sending = new Promise<void>((resolve) => {
    started = resolve;
  });
  const provider = new Promise<void>((resolve) => {
    finish = resolve;
  });
  mock.method(globalThis, "fetch", async () => {
    started();
    await provider;
    return Response.json({ id: "slow-provider" });
  });
  const delivery = deliverOne();
  await sending;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A friend request that waited for the delivery would wait until the
    // provider answers, which happens only after this race, so the bound only
    // ends a hang.
    await Promise.race([
      changeRelationship(ben, alice, "request"),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error("Friend request waited for unrelated sign-in delivery"),
            ),
          hangBound,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    finish();
    await delivery;
  }
});

test("member writes go ahead while Resend hangs on an activity email", async () => {
  const { alice, ben, cam, conversation } = await setup();
  await friend(alice, ben);
  await friend(alice, cam);
  await saveActivityEmail(alice, true);
  await addComment(ben, conversation, "Queued", false);
  await due();
  const resend = hang();
  const delivery = deliverOne();
  try {
    await resend.requested;
    // A write that waited on a worker holding the write lock would fail
    // after two seconds with "Screenr is busy".
    await addComment(cam, conversation, "While Resend hangs", false);
    await setReaction(cam, conversation, null, "love");
    await updateTitleActivity(ben, "movie:1", "want_to_watch", true);
    await changeRelationship(ben, cam, "request");
    await readNotification(alice, (await notifications(alice)).items[0].id);
  } finally {
    resend.answer();
    await delivery;
  }
  assert.equal(sent.length, 1);
  assert.equal(await deliverOne(), false);
});

// The worker passes every second. When no activity email is due, a pass
// leaves the write lock that member writes share alone, so it never waits
// behind them or makes them wait.
test("a worker pass with no email due doesn't take the write lock", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await saveActivityEmail(alice, true);
  await addComment(ben, conversation, "Not due for ten minutes", false);
  const writer = await db.connect();
  let pass: Promise<boolean> | undefined;
  // A pass that took the lock would wait until the writer commits, after this
  // race, so the bound only ends a hang. Ending its timer lets the file finish.
  const timer = new AbortController();
  try {
    await writer.query("BEGIN");
    await writer.query("SELECT pg_advisory_xact_lock($1)", [domainLock]);
    pass = deliverOne();
    assert.equal(
      await Promise.race([
        pass,
        sleep(hangBound, "waited for the lock", { signal: timer.signal }),
      ]),
      false,
    );
  } finally {
    timer.abort();
    await writer.query("COMMIT");
    writer.release();
    await pass;
  }
  assert.equal(sent.length, 0);
  // Once the window is due, a pass queues and sends it under the lock.
  await due();
  assert.equal(await deliverOne(), true);
  assert.equal(sent.length, 1);
});

test("a block or opt-out committed before a send starts sends nothing", async () => {
  const { alice, ben, cam, conversation } = await setup();
  await friend(alice, ben);
  await friend(ben, cam);
  await saveActivityEmail(alice, true);
  await saveActivityEmail(ben, true);
  const own = await updateTitleActivity(ben, "movie:1", "want_to_watch", true);
  await addComment(ben, conversation, "Blocked before the send", false);
  await addComment(cam, own, "Opted out before the send", false);
  await due();
  const printed = captureFailures();
  fail = true;
  while (await deliverOne()) {
    /* Queue both emails, whose first sends fail. */
  }
  assert.equal(sent.length, 2);
  await changeRelationship(alice, ben, "block");
  await saveActivityEmail(ben, false);
  fail = false;
  await retry();
  while (await deliverOne()) {
    /* Drain all due jobs. */
  }
  assert.equal(sent.length, 2);
  // Only the two failed first sends log.
  assert.deepEqual(failureEvents(printed), [
    "email delivery failed",
    "email delivery failed",
  ]);
});

for (const [change, during] of [
  [
    "a block",
    (alice: string, ben: string) => changeRelationship(alice, ben, "block"),
  ],
  [
    "an opt-out",
    async (alice: string) => {
      await saveActivityEmail(alice, false);
      await saveActivityEmail(alice, true);
    },
  ],
] as const)
  test(`${change} committed during a failed send leaves the job stale, and it is never retried`, async () => {
    const { alice, ben, cam, conversation } = await setup();
    await friend(alice, ben);
    await friend(alice, cam);
    await saveActivityEmail(alice, true);
    await addComment(ben, conversation, "From Ben", false);
    // Cam's notification stays visible, so a retry would still send it.
    await addComment(cam, conversation, "From Cam", false);
    await due();
    const printed = captureFailures();
    const resend = hang();
    fail = true;
    const delivery = deliverOne();
    try {
      await resend.requested;
      await during(alice, ben);
    } finally {
      resend.answer();
      await delivery;
    }
    const { id } = (await db.query("SELECT id FROM email_job")).rows[0];
    assert.deepEqual(
      printed.map((line) => JSON.parse(line)),
      [
        {
          event: "email delivery failed",
          job: id,
          kind: "activity",
          attempt: 1,
          status: 503,
          final: true,
          stale: true,
        },
      ],
    );
    fail = false;
    await retry();
    assert.equal(await deliverOne(), false);
    assert.equal(sent.length, 1);
  });

test("email summaries order all new replies from newest to oldest across ID digit boundaries", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await saveActivityEmail(alice, true);
  const replies: string[] = [];
  for (let i = 0; i < 12; i++)
    replies.push(await addComment(ben, conversation, `Reply ${i}`, false));
  await due();
  await deliverOne();
  assert.deepEqual(
    [...sent[0].text.matchAll(/reply=(\d+)/g)].map((match) => match[1]),
    replies.reverse(),
  );
});
