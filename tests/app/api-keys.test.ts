import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  useDatabase,
  db,
  person,
  pending,
  bearerFor,
  cookieFor,
  assertRouteError,
  captureFailures,
  assertNotLogged,
} from "./social-fixture";
import { acceptReports, logged } from "./failure-fixture";
import { signInAgainCode, termsCode } from "../../src/shared";

// Personal API keys and the member API's authentication
// (docs/data-and-access.md#api-keys, docs/data-and-access.md#member-api):
// making, rotating, and revoking a key from Settings, and what /api/v1
// accepts.

const actionRoute = await import("../../src/app/api/screenr/[action]/route");
const v1Route = await import("../../src/app/api/v1/[[...path]]/route");
const { v1Routes } = await import("../../src/server/api-v1");
const { createInvitation } = await import("../../src/server/invitations");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const { suspend } = await import("../../src/server/suspensions");
const { eraseAccounts } = await import("../../src/server/account-deletion");
const { transaction } = await import("../../src/server/db");
const { unseal } = await import("../../src/server/sealing");
const { loadScreen } = await import("../../src/server/screens");
useDatabase();
afterEach(() => {
  mock.restoreAll();
  refillRequestLimits();
  delete process.env.SENTRY_DSN;
});

const origin = "http://localhost:3000";
const keyFormat = /^screenr_[A-Za-z0-9_-]{43}$/;

// An app action, as the iPhone app sends it with its session token.
function action(name: string, token: string) {
  return actionRoute.POST(
    new Request(`${origin}/api/screenr/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: "{}",
    }),
    { params: Promise.resolve({ action: name }) },
  );
}
// Makes the member's key from a session that just signed in.
async function makeKey(userId: string, token?: string) {
  const response = await action("api-key", token ?? (await bearerFor(userId)));
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json();
  assert.match(body.key, keyFormat);
  return body as {
    key: string;
    apiKey: { start: string; createdAt: string; lastUsedAt: string | null };
  };
}
// A request to the member API at `path`, after /api/v1.
function v1(
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
) {
  const request = new Request(`${origin}/api/v1${path}`, { method, headers });
  const context = {
    params: Promise.resolve({
      path: path === "" ? undefined : path.slice(1).split("/"),
    }),
  };
  return method === "POST"
    ? v1Route.POST(request, context)
    : v1Route.GET(request, context);
}
const withKey = (key: string) => ({ Authorization: `Bearer ${key}` });
const missingKey = { status: 401, message: "A valid API key is required." };
// Ages the session that `token` names past the ten minutes since sign-in.
const age = (token: string) =>
  db.query(
    `UPDATE session SET "createdAt"=now()-interval '11 minutes' WHERE token=$1`,
    [decodeURIComponent(token).split(".")[0]],
  );
// The notices queued for the member, decrypted.
async function notices(userId: string) {
  const { rows } = await db.query<{ payload: string }>(
    "SELECT payload FROM email_job WHERE notice_recipient=$1 ORDER BY available_at",
    [userId],
  );
  return rows.map(({ payload }) =>
    JSON.parse(unseal("screenr-email", payload)),
  );
}

test("a new key answers GET /api/v1/me, emails the member, and shows only its start in Settings", async () => {
  const alice = await person("alice");
  const { key, apiKey } = await makeKey(alice);
  assert.equal(apiKey.start, key.slice(0, 14));
  assert.equal(apiKey.lastUsedAt, null);

  // The database keeps the key's hash and start, never the key.
  const { rows } = await db.query("SELECT hash,start FROM api_key");
  assert.equal(rows.length, 1);
  assert.match(rows[0].hash, /^[0-9a-f]{64}$/);
  assert.equal(rows[0].start, apiKey.start);
  const dump = await db.query(
    "SELECT row_to_json(k)::text AS row FROM api_key k",
  );
  assert.ok(!dump.rows[0].row.includes(key));

  // The member's address gets a notice naming the key's start, whatever
  // their activity email setting.
  assert.deepEqual(await notices(alice), [
    {
      to: "alice@example.test",
      subject: "A new Screenr API key was made",
      text: `A new API key starting with ${apiKey.start} was just made for your Screenr account. It can read and change your Screenr data. If you didn’t make it, revoke it in Account on the Screenr website or in Settings in the Screenr iPhone app.`,
    },
  ]);

  const response = await v1("/me", withKey(key));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await response.json(), {
    user_id: alice,
    username: "alice",
    display_name: "alice",
  });
  // Settings shows the key's start and dates, now with its first use.
  const screen = await loadScreen(alice, "/account");
  assert.ok(screen.kind === "account" && screen.apiKey);
  const { lastUsedAt, ...shown } = screen.apiKey;
  assert.deepEqual(shown, { start: apiKey.start, createdAt: apiKey.createdAt });
  assert.ok(lastUsedAt && lastUsedAt >= apiKey.createdAt);
});

test("a key needs a sign-in in the last ten minutes, and works once the member signs in again", async () => {
  const alice = await person("alice");
  const stale = await bearerFor(alice);
  await age(stale);
  await assertRouteError(await action("api-key", stale), {
    status: 403,
    message: "To make an API key, confirm it’s you again with a new sign-in.",
    code: signInAgainCode,
  });
  assert.equal((await db.query("SELECT 1 FROM api_key")).rowCount, 0);
  assert.deepEqual(await notices(alice), []);

  const { key } = await makeKey(alice);
  assert.equal((await v1("/me", withKey(key))).status, 200);
  // Revoking needs no recent sign-in.
  const revoked = await action("revoke-api-key", stale);
  assert.equal(revoked.status, 200);
  assert.deepEqual(await revoked.json(), { ok: true });
  await assertRouteError(await v1("/me", withKey(key)), missingKey);
  const screen = await loadScreen(alice, "/account");
  assert.equal(screen.kind === "account" && screen.apiKey, null);
});

test("rotating ends the old key at once", async () => {
  const alice = await person("alice");
  const token = await bearerFor(alice);
  const first = await makeKey(alice, token);
  const second = await makeKey(alice, token);
  assert.notEqual(first.key, second.key);
  await assertRouteError(await v1("/me", withKey(first.key)), missingKey);
  assert.equal((await v1("/me", withKey(second.key))).status, 200);
  // Each new key emails the member.
  assert.equal((await notices(alice)).length, 2);
});

test("a member makes at most 10 keys a day, since each one emails them", async () => {
  const alice = await person("alice");
  const token = await bearerFor(alice);
  for (let made = 0; made < 10; made++) await makeKey(alice, token);
  const last = await db.query("SELECT hash FROM api_key WHERE user_id=$1", [
    alice,
  ]);
  await assertRouteError(await action("api-key", token), {
    status: 429,
    message: "You’ve made a lot of API keys today. Please try again tomorrow.",
  });
  // The refusal keeps the last key and emails nothing more.
  assert.deepEqual(
    (await db.query("SELECT hash FROM api_key WHERE user_id=$1", [alice])).rows,
    last.rows,
  );
  assert.equal((await notices(alice)).length, 10);
  // A member at the limit isn't asked to sign in again first.
  await age(token);
  assert.equal((await action("api-key", token)).status, 429);
  // A day after the notices were queued, the member can make keys again.
  await db.query(
    "UPDATE email_job SET expires_at=now() WHERE notice_recipient=$1",
    [alice],
  );
  await assertRouteError(await action("api-key", token), {
    status: 403,
    message: "To make an API key, confirm it’s you again with a new sign-in.",
    code: signInAgainCode,
  });
  await makeKey(alice);
});

test("only a valid key signs in: never a cookie, an app session token, or another scheme", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  const token = await bearerFor(alice);
  const cookie = await cookieFor(alice);
  for (const headers of [
    {} as Record<string, string>,
    { Cookie: cookie },
    { Authorization: `Bearer ${token}` },
    { Authorization: `Bearer ${token}`, Cookie: cookie },
    { Authorization: `Basic ${key}` },
    { Authorization: key },
    { Authorization: `Bearer ${key} extra` },
    { Authorization: `Bearer ${key.slice(0, -1)}` },
    { Authorization: `Bearer ${key}x` },
    { Authorization: `Bearer ${key.replace("screenr_", "screenx_")}` },
    // A well-formed key that was never made.
    { Authorization: `Bearer screenr_${"A".repeat(43)}` },
  ]) {
    const response = await v1("/me", headers);
    await assertRouteError(response, missingKey);
    assert.equal(response.headers.get("WWW-Authenticate"), "Bearer");
  }
  // The scheme's case doesn't matter.
  assert.equal(
    (await v1("/me", { Authorization: `bearer ${key}` })).status,
    200,
  );
  // A key is no app session either.
  await assertRouteError(
    await actionRoute.GET(
      new Request(`${origin}/api/screenr/screen?path=%2F`, {
        headers: withKey(key),
      }),
      { params: Promise.resolve({ action: "screen" }) },
    ),
    { status: 401, message: "Sign in to continue." },
  );
});

test("a key's requests pass the apps' terms and profile checks", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  await db.query("DELETE FROM terms_agreement WHERE user_id=$1", [alice]);
  await assertRouteError(await v1("/me", withKey(key)), {
    status: 403,
    message: "Agree to the Terms of Use to continue.",
    code: termsCode,
  });
  // Someone who never finished setup has no key to make, but a key alone
  // still needs the profile.
  const { token } = await createInvitation(null);
  const pat = await pending("pat", token);
  const pats = `screenr_${"P".repeat(43)}`;
  await db.query(
    "INSERT INTO api_key(user_id,hash,start) VALUES($1,encode(sha256($2::bytea),'hex'),$3)",
    [pat, pats, pats.slice(0, 14)],
  );
  await assertRouteError(await v1("/me", withKey(pats)), {
    status: 403,
    message: "Complete your profile first.",
  });
});

test("suspension and account deletion end the key", async () => {
  const alice = await person("alice");
  const ben = await person("ben");
  const { key: alices } = await makeKey(alice);
  const { key: bens } = await makeKey(ben);
  await transaction((client) => suspend(client, alice));
  await assertRouteError(await v1("/me", withKey(alices)), missingKey);
  assert.equal((await v1("/me", withKey(bens))).status, 200);
  await transaction((client) => eraseAccounts(client, [ben]));
  await assertRouteError(await v1("/me", withKey(bens)), missingKey);
  assert.equal((await db.query("SELECT 1 FROM api_key")).rowCount, 0);
  // So do their pending notices.
  assert.deepEqual(await notices(ben), []);
});

test("a key's reads draw on a bucket of 60 that refills one a second, and record no active day", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  await db.query("DELETE FROM member_active_day");
  for (let request = 1; request <= 60; request++)
    assert.equal((await v1("/me", withKey(key))).status, 200, `${request}`);
  const limited = await v1("/me", withKey(key));
  await assertRouteError(limited, {
    status: 429,
    message: "Too many tries. Wait a moment, then try again.",
  });
  assert.equal(limited.headers.get("Retry-After"), "1");
  // Usage telemetry counts no script as a visit.
  assert.equal((await db.query("SELECT 1 FROM member_active_day")).rowCount, 0);
});

test("using a key records when it was last used, at most once a minute", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  const lastUsed = async () =>
    (await db.query("SELECT last_used_at FROM api_key")).rows[0].last_used_at;
  assert.equal(await lastUsed(), null);
  await v1("/me", withKey(key));
  const first = await lastUsed();
  assert.ok(first instanceof Date);
  await v1("/me", withKey(key));
  assert.equal((await lastUsed()).getTime(), first.getTime());
  await db.query(
    "UPDATE api_key SET last_used_at=last_used_at-interval '61 seconds'",
  );
  const moved = await lastUsed();
  await v1("/me", withKey(key));
  assert.ok((await lastUsed()).getTime() > moved.getTime());
});

test("an unexpected failure logs the route without the key or its header, and so does its Sentry report", async () => {
  const alice = await person("alice");
  const { key } = await makeKey(alice);
  const sent = acceptReports();
  const printed = captureFailures();
  await db.query("ALTER TABLE profile RENAME TO profile_hidden");
  try {
    const response = await v1("/me", {
      ...withKey(key),
      "Screenr-Request-Id": "key-probe",
    });
    assert.equal(response.status, 500);
  } finally {
    await db.query("ALTER TABLE profile_hidden RENAME TO profile");
  }
  const { fields } = logged(printed);
  assert.deepEqual(fields, {
    event: "request failed",
    requestId: "key-probe",
    route: "/me",
    method: "GET",
    status: 500,
    error: "DatabaseError",
    code: "42P01",
  });
  const reports = sent().map((report) => JSON.stringify(report));
  assert.equal(reports.length, 1);
  assertNotLogged(
    [...printed, ...reports],
    [key, key.slice(8), "Bearer", "authorization", "Authorization"],
  );
});

test("the OpenAPI description needs no key and describes every v1 route", async () => {
  const response = await v1("/openapi.json");
  assert.equal(response.status, 200);
  const document = await response.json();
  assert.equal(document.openapi, "3.1.0");
  for (const route of v1Routes) {
    const operation = document.paths[route.path]?.[route.method.toLowerCase()];
    assert.ok(operation, `${route.method} ${route.path} is described`);
    assert.equal(operation.operationId, route.operationId);
    assert.deepEqual(operation.security, route.key ? [{ apiKey: [] }] : []);
    assert.ok(operation.responses["200"]);
  }
  const described = Object.values(document.paths).flatMap((methods) =>
    Object.keys(methods as object),
  );
  assert.equal(described.length, v1Routes.length);
  // Every /api/v1 request goes through the one route that serves the
  // declarations, so no route can answer undescribed.
  const entries = await readdir(
    new URL("../../src/app/api/v1", import.meta.url),
    { recursive: true, withFileTypes: true },
  );
  assert.deepEqual(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => path.slice(path.indexOf("src/app/api/v1/"))),
    ["src/app/api/v1/[[...path]]/route.ts"],
  );
  // Undeclared paths and methods answer in JSON.
  await assertRouteError(await v1("/nothing"), {
    status: 404,
    message: "Not found.",
  });
  await assertRouteError(await v1(""), { status: 404, message: "Not found." });
  const post = await v1("/me", {}, "POST");
  await assertRouteError(post, { status: 405, message: "Method not allowed." });
  assert.equal(post.headers.get("Allow"), "GET");
});

// docs/member-api.md#account-control-stays-in-the-apps: a key can't delete
// the account, make, rotate, or revoke keys, sign in or out, change sign-in
// methods, register push devices, or agree to new terms. Every one of those
// needs a session or lives in Better Auth, and v1 routes get neither; the
// rest are kept out of the modules that serve v1.
test("no v1 route reaches account control", async () => {
  const sources = [
    "src/server/api-v1.ts",
    "src/app/api/v1/[[...path]]/route.ts",
  ];
  for (const source of sources) {
    const text = await readFile(
      new URL(`../../${source}`, import.meta.url),
      "utf8",
    );
    for (const name of [
      "deleteAccount",
      "createApiKey",
      "revokeApiKey",
      "agreeToTerms",
      "changePushDevice",
      "requestSession",
      "auth()",
      "sessionId",
    ])
      assert.ok(!text.includes(name), `${source} uses ${name}`);
  }
});
