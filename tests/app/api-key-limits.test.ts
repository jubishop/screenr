import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import type { PoolClient } from "pg";
import {
  useDatabase,
  db,
  person,
  bearerFor,
  assertRouteError,
  captureFailures,
  captureLog,
} from "./social-fixture";
import { logged } from "./failure-fixture";
import { action, makeKey, v1, withKey } from "./member-api-fixture";

// The hard limits for API keys (docs/data-and-access.md#api-key-limits,
// issue #941): a key's requests a day, one at a time, and the connections
// and query time that all keys share.

const actionRoute = await import("../../src/app/api/screenr/[action]/route");
const v1Route = await import("../../src/app/api/v1/[[...path]]/route");
const { withConnections } = await import("../../src/server/db");
const { forgetKeyDay, keyConnections } =
  await import("../../src/server/key-limits");
const { refillRequestLimits } = await import("../../src/server/request-limits");
useDatabase();
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  refillRequestLimits();
});

const day = 86_400_000;
// Holds the server's clock at noon UTC today, so no test's day ends while it
// runs, and returns that time.
function noon() {
  // Two readings of the clock could fall in different milliseconds.
  const real = Date.now();
  const now = real - (real % day) + day / 2;
  mock.timers.enable({ apis: ["Date"], now });
  return now;
}
const date = (now: number) => new Date(now).toISOString().slice(0, 10);

// The member's requests so far on the day of `now`, as saved.
const save = (userId: string, now: number, requests: number) =>
  db.query(
    `INSERT INTO api_key_usage(user_id,day,requests) VALUES($1,$2,$3)
    ON CONFLICT (user_id) DO UPDATE SET day=excluded.day,requests=excluded.requests`,
    [userId, date(now), requests],
  );
// Makes the key's use due to be saved again, as a minute does.
const passMinute = () =>
  db.query("UPDATE api_key SET last_used_at=now()-interval '61 seconds'");
// The friends feed, as the iPhone app reads it with its session token.
const feed = (token: string) =>
  actionRoute.GET(
    new Request("http://localhost:3000/api/screenr/screen?path=%2F", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    { params: Promise.resolve({ action: "screen" }) },
  );
const remaining = (response: Response) =>
  response.headers.get("Screenr-Daily-Remaining");

const running = {
  status: 429,
  message: "Your API key is still running another request. Send one at a time.",
  code: "REQUEST_IN_PROGRESS",
};
const spent = {
  status: 429,
  message:
    "Your API key has made its 1,000 requests for today. More start at midnight UTC.",
  code: "DAILY_LIMIT_REACHED",
};

// A request with the key that runs until `finish` sends the rest of its body,
// and holds no connection meanwhile. Once `reading` resolves, it has counted
// toward the day and waits for that body.
function unfinished(key: string, signal?: AbortSignal) {
  let finish!: () => void;
  const { promise: reading, resolve: started } = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        finish = () => {
          controller.enqueue(
            new TextEncoder().encode('{"activityEmail":true}'),
          );
          controller.close();
        };
      },
      pull: () => started(),
    },
    { highWaterMark: 0 },
  );
  const response = v1Route.PATCH(
    new Request("http://localhost:3000/api/v1/me/settings", {
      method: "PATCH",
      headers: withKey(key),
      body,
      duplex: "half",
      signal,
    } as RequestInit),
    { params: Promise.resolve({ path: ["me", "settings"] }) },
  );
  return { response, finish, reading };
}

test("a key makes 1,000 requests a day, and its answers count down to midnight UTC", async () => {
  const alice = await person("alice");
  const ben = await person("ben");
  const token = await bearerFor(alice);
  const { key } = await makeKey(alice);
  const { key: bens } = await makeKey(ben);
  const now = noon();
  const journal = captureLog();
  const first = await v1("/me", withKey(key));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("Screenr-Daily-Limit"), "1000");
  assert.equal(remaining(first), "999");
  // Reads and changes count together, and so does a request that finds
  // nothing.
  const change = await v1("/me/settings", withKey(key), "PATCH", {
    activityEmail: true,
  });
  assert.equal(change.status, 200);
  assert.equal(remaining(change), "998");
  const missing = await v1("/people/nobody", withKey(key));
  assert.equal(missing.status, 404);
  assert.equal(remaining(missing), "997");
  // The app's requests don't.
  assert.equal((await feed(token)).status, 200);
  assert.equal(remaining(await v1("/me", withKey(key))), "996");

  await save(alice, now, 998);
  forgetKeyDay();
  assert.equal(remaining(await v1("/me", withKey(key))), "1");
  assert.deepEqual(journal, []);
  const last = await v1("/me", withKey(key));
  assert.equal(last.status, 200);
  assert.equal(remaining(last), "0");
  for (let refused = 0; refused < 2; refused++) {
    const response = await v1("/me", withKey(key));
    await assertRouteError(response, spent);
    assert.equal(response.headers.get("Retry-After"), String(day / 2 / 1000));
    assert.equal(remaining(response), "0");
  }
  // The journal names the member once, and never the key.
  assert.deepEqual(journal, [
    { event: "api key daily limit reached", userId: alice },
  ]);
  // Another member's key has its own day, and the app still answers.
  assert.equal((await feed(token)).status, 200);
  assert.equal((await v1("/me", withKey(bens))).status, 200);

  mock.timers.setTime(now + day / 2 - 1);
  assert.equal((await v1("/me", withKey(key))).status, 429);
  mock.timers.setTime(now + day / 2);
  assert.equal(remaining(await v1("/me", withKey(key))), "999");
});

test("the day's requests outlive a restart, a rotated key, and a revoked one", async () => {
  const alice = await person("alice");
  const token = await bearerFor(alice);
  const { key } = await makeKey(alice, token);
  const now = noon();
  // The first request saves the count, and those of the next minute don't.
  for (let request = 0; request < 3; request++) await v1("/me", withKey(key));
  const saved = async () =>
    (await db.query("SELECT user_id,day::text,requests FROM api_key_usage"))
      .rows;
  assert.deepEqual(await saved(), [
    { user_id: alice, day: date(now), requests: 1 },
  ]);
  await passMinute();
  assert.equal(remaining(await v1("/me", withKey(key))), "996");
  assert.equal((await saved())[0].requests, 4);
  forgetKeyDay();
  assert.equal(remaining(await v1("/me", withKey(key))), "995");

  const { key: rotated } = await makeKey(alice, token);
  assert.equal(remaining(await v1("/me", withKey(rotated))), "994");
  await action("revoke-api-key", token);
  const { key: remade } = await makeKey(alice, token);
  forgetKeyDay();
  assert.equal(remaining(await v1("/me", withKey(remade))), "993");

  // Reaching the limit saves at once, so a restart allows no more.
  await save(alice, now, 999);
  forgetKeyDay();
  captureLog();
  assert.equal(remaining(await v1("/me", withKey(remade))), "0");
  assert.equal((await saved())[0].requests, 1000);
  forgetKeyDay();
  await assertRouteError(await v1("/me", withKey(remade)), spent);
});

test("a request that the per-second limits refuse doesn't count", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  noon();
  for (let request = 0; request < 60; request++) await v1("/me", withKey(key));
  const refused = await v1("/me", withKey(key));
  await assertRouteError(refused, {
    status: 429,
    message: "Too many tries. Wait a moment, then try again.",
  });
  assert.equal(remaining(refused), "940");
});

test("a use that can't be saved logs and keeps the answer", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  const printed = captureFailures();
  await db.query(
    "ALTER TABLE api_key_usage ADD CONSTRAINT full_day CHECK (requests<1)",
  );
  try {
    assert.equal((await v1("/me", withKey(key))).status, 200);
  } finally {
    await db.query("ALTER TABLE api_key_usage DROP CONSTRAINT full_day");
  }
  assert.equal(logged(printed).fields.event, "api key use not saved");
  assert.equal(remaining(await v1("/me", withKey(key))), "998");
});

test("a key runs one request at a time, until it answers or fails", async () => {
  const alice = await person("alice");
  const ben = await person("ben");
  const { key } = await makeKey(alice);
  const { key: bens } = await makeKey(ben);
  const first = unfinished(key);
  const second = await v1("/me", withKey(key));
  await assertRouteError(second, running);
  assert.equal(second.headers.get("Retry-After"), "1");
  // Another member's key isn't held up.
  assert.equal((await v1("/me", withKey(bens))).status, 200);
  first.finish();
  assert.equal((await first.response).status, 200);
  assert.equal(remaining(await v1("/me", withKey(key))), "998");

  captureFailures();
  await db.query("ALTER TABLE profile RENAME TO profile_hidden");
  try {
    assert.equal((await v1("/me", withKey(key))).status, 500);
  } finally {
    await db.query("ALTER TABLE profile_hidden RENAME TO profile");
  }
  assert.equal((await v1("/me", withKey(key))).status, 200);
});

test("a client that disconnects frees its key, and its abandoned request frees no later one's", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  const client = new AbortController();
  const abandoned = unfinished(key, client.signal);
  await assertRouteError(await v1("/me", withKey(key)), running);
  client.abort();
  const next = unfinished(key);
  abandoned.finish();
  await abandoned.response;
  await assertRouteError(await v1("/me", withKey(key)), running);
  next.finish();
  assert.equal((await next.response).status, 200);
  assert.equal((await v1("/me", withKey(key))).status, 200);
});

test("reaching the daily limit logs once, though an abandoned request ends after the day's last", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  await save(alice, noon(), 998);
  const journal = captureLog();
  const client = new AbortController();
  const abandoned = unfinished(key, client.signal);
  await abandoned.reading;
  client.abort();
  const last = unfinished(key);
  await last.reading;
  last.finish();
  assert.equal(remaining(await last.response), "0");
  abandoned.finish();
  await abandoned.response;
  assert.deepEqual(journal, [
    { event: "api key daily limit reached", userId: alice },
  ]);
});

// Takes a connection as a key's request does.
const keyConnection = (open = keyConnections()) =>
  withConnections(open, () => db.connect());

test("keys share two connections, so the app answers while keys use both", async () => {
  const alice = await person("alice");
  const token = await bearerFor(alice);
  const { key } = await makeKey(alice);
  const open = keyConnections();
  const held: PoolClient[] = [await keyConnection(open), await keyConnection()];
  // Only this test's clock ends a wait, however slowly the test runs.
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const waiting = v1("/me", withKey(key));
    await setImmediate();
    assert.equal((await feed(token)).status, 200);
    mock.timers.tick(1000);
    const refused = await waiting;
    await assertRouteError(refused, {
      status: 503,
      message: "Screenr is busy. Please try again.",
    });
    assert.equal(refused.headers.get("Retry-After"), "5");

    // A request that already had a connection goes ahead of one that is
    // starting, and isn't refused, since it may have changed something.
    const order: string[] = [];
    const starting = v1("/me", withKey(key)).then((response) => {
      order.push("starting");
      return response;
    });
    await setImmediate();
    const going = keyConnection(open).then((client) => {
      order.push("going");
      client.release();
    });
    held.pop()!.release();
    await going;
    const answered = await starting;
    assert.equal(answered.status, 200);
    assert.deepEqual(order, ["going", "starting"]);
    // The refusal didn't count.
    assert.equal(remaining(answered), "999");
  } finally {
    for (const client of held) client.release();
  }
});

test("a key's query stops after three seconds, and the app's queries have no limit", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  const limit = async (client: PoolClient) =>
    (await client.query("SHOW statement_timeout")).rows[0].statement_timeout;
  const mine = await keyConnection();
  assert.equal(await limit(mine), "3s");
  mine.release();

  const printed = captureFailures();
  const holder = await db.connect();
  await holder.query("BEGIN");
  await holder.query("LOCK TABLE profile IN ACCESS EXCLUSIVE MODE");
  try {
    const stopped = await v1("/me", withKey(key));
    await assertRouteError(stopped, {
      status: 500,
      message: "Something went wrong. Please try again.",
    });
    // It ran, so it counts.
    assert.equal(remaining(stopped), "999");
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
  }
  const { fields } = logged(printed);
  assert.equal(fields.route, "/me");
  assert.equal(fields.code, "57014");
  assert.equal((await v1("/me", withKey(key))).status, 200);

  // Every connection the keys used is back to the app's setting.
  const apps = await Promise.all(
    Array.from({ length: db.options.max! }, () => db.connect()),
  );
  try {
    for (const client of apps) assert.equal(await limit(client), "0");
  } finally {
    for (const client of apps) client.release();
  }
});
