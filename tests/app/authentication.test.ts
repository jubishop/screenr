import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  denied,
  person,
  pending,
  assertAuthError,
  invitationRequired,
  captureFailures,
} from "./social-fixture";
const { createAuth } = await import("../../src/server/auth");
const { loadScreen } = await import("../../src/server/screens");
const { createInvitation, completeSignup, revokeInvitation } =
  await import("../../src/server/invitations");
const { profileFor } = await import("../../src/server/profiles");
const { transaction } = await import("../../src/server/db");
const { suspend } = await import("../../src/server/suspensions");
const { suspendedCode, suspendedMessage } = await import("../../src/shared");

useDatabase();
afterEach(() => mock.restoreAll());

async function accountScreen(userId: string) {
  const screen = await loadScreen(userId, "/account");
  assert.ok(screen.kind === "account");
  return screen;
}

test("Better Auth requires an invite for a new email identity and preserves the account on later sign-ins", async () => {
  const codes = new Map<string, string>();
  const auth = createAuth({
    rateLimit: false,
    sendCode: async ({ email, otp }) => {
      codes.set(email, otp);
    },
  });
  async function post(path: string, body: unknown, token?: string) {
    return auth.handler(
      new Request(`http://localhost:3000/api/auth/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          ...(token ? { Cookie: `screenr-invite=${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  }
  async function code(token?: string) {
    assert.equal(
      (
        await post(
          "email-otp/send-verification-otp",
          {
            email: "auth@example.test",
            type: "sign-in",
          },
          token,
        )
      ).status,
      200,
    );
    return codes.get("auth@example.test");
  }
  await code();
  assert.equal(
    codes.size,
    0,
    "Uninvited addresses must not consume email delivery",
  );
  const { token, id } = await createInvitation(null);
  const first = await post("sign-in/email-otp", {
    email: "auth@example.test",
    otp: await code(token),
  });
  await assertAuthError(first, 403, invitationRequired);
  assert.equal(
    (await db.query('SELECT count(*)::int AS n FROM "user"')).rows[0].n,
    0,
  );
  const signup = await post(
    "sign-in/email-otp",
    { email: "auth@example.test", otp: await code(token) },
    token,
  );
  assert.equal(signup.status, 200, await signup.clone().text());
  const data = await signup.json();
  assert.ok(signup.headers.get("set-cookie")?.includes("HttpOnly"));
  assert.equal(
    (await db.query("SELECT uses FROM invitation WHERE id=$1", [id])).rows[0]
      .uses,
    0,
  );
  await completeSignup(data.user.id, "Auth user", "authuser");
  await assert.rejects(
    revokeInvitation(await person("owner"), id),
    denied.invitation,
  );
  await db.query("UPDATE invitation SET revoked_at=now() WHERE id=$1", [id]);
  const signin = await post(
    "sign-in/email-otp",
    { email: "auth@example.test", otp: await code(token) },
    token,
  );
  assert.equal(signin.status, 200, await signin.clone().text());
  assert.equal((await signin.json()).user.id, data.user.id);
  assert.equal(
    (await db.query("SELECT uses FROM invitation WHERE id=$1", [id])).rows[0]
      .uses,
    1,
  );
});

const codeLimitMessage =
  "Too many codes requested. Try again later, or continue with Google.";

function codeRequests(auth: ReturnType<typeof createAuth>) {
  let requests = 0;
  return (
    email: string,
    { token, ip }: { token?: string; ip?: string } = {},
  ) => {
    requests++;
    return auth.handler(
      new Request(
        "http://localhost:3000/api/auth/email-otp/send-verification-otp",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
            // A new client address per request isolates the per-recipient
            // limits and the daily budgets from the per-IP ones.
            "X-Forwarded-For":
              ip ??
              `10.0.${Math.floor(requests / 250)}.${(requests % 250) + 1}`,
            ...(token ? { Cookie: `screenr-invite=${token}` } : {}),
          },
          body: JSON.stringify({ email, type: "sign-in" }),
        },
      ),
    );
  };
}

async function moveCodeRequestsBack(interval: string) {
  await db.query(
    "UPDATE login_code_request SET created_at=created_at-$1::interval",
    [interval],
  );
}

async function assertCodeLimited(response: Response) {
  assert.equal(response.status, 429);
  assert.equal((await response.json()).message, codeLimitMessage);
}

test("email code requests are limited to three per IP each minute", async (t) => {
  // The clock stands still, so the minute never passes.
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  await db.query('TRUNCATE "rateLimit", login_code_request');
  const request = codeRequests(
    createAuth({
      sendCode: async () => assert.fail("Uninvited email must not be sent"),
    }),
  );
  let address = 0;
  const fromOneIP = () =>
    request(`rate-limit-${address++}@example.test`, { ip: "192.0.2.10" });
  for (let index = 0; index < 3; index++)
    assert.equal((await fromOneIP()).status, 200);
  const limited = await fromOneIP();
  assert.equal(limited.status, 429);
  const retry = Number(limited.headers.get("X-Retry-After"));
  assert.ok(
    retry > 0 && retry <= 60,
    `Expected at most 60 seconds, got ${retry}`,
  );
  await db.query('UPDATE "rateLimit" SET "lastRequest"=$1', [
    Date.now() - 61_000,
  ]);
  assert.equal((await fromOneIP()).status, 200);
});

test("login codes are limited to three per address each 15 minutes and five each day", async () => {
  await db.query('TRUNCATE "rateLimit", login_code_request');
  await person("capped");
  const sent: string[] = [];
  const request = codeRequests(
    createAuth({
      sendCode: async ({ email }) => {
        sent.push(email);
      },
    }),
  );
  const member = "capped@example.test";
  for (const email of [member, "Capped@Example.test", member])
    assert.equal((await request(email)).status, 200);
  assert.equal(sent.length, 3);
  await assertCodeLimited(await request(member));
  assert.equal(sent.length, 3, "A capped request must not send a code");
  // Unknown addresses reach the same cap, so it cannot reveal membership.
  for (let index = 0; index < 3; index++)
    assert.equal((await request("stranger@example.test")).status, 200);
  await assertCodeLimited(await request("stranger@example.test"));
  await moveCodeRequestsBack("15 minutes");
  for (const expected of [4, 5]) {
    assert.equal((await request(member)).status, 200);
    assert.equal(sent.length, expected);
  }
  await moveCodeRequestsBack("15 minutes");
  await assertCodeLimited(await request(member));
  assert.equal(sent.length, 5, "An address gets five codes a day");
  await moveCodeRequestsBack("1 day");
  assert.equal((await request(member)).status, 200);
  assert.equal(sent.length, 6);
});

test("requests for three members' addresses from one client leave members their codes", async () => {
  await db.query('TRUNCATE "rateLimit", login_code_request');
  const sent: string[] = [];
  const request = codeRequests(
    createAuth({
      sendCode: async ({ email }) => {
        sent.push(email);
      },
    }),
  );
  const targets = ["first", "second", "third"];
  for (const name of [...targets, "other"]) await person(name);
  // Better Auth separately allows each IP three requests a minute.
  const fromOneIP = async (name: string) => {
    await db.query('TRUNCATE "rateLimit"');
    return request(`${name}@example.test`, { ip: "192.0.2.10" });
  };
  const printed = captureFailures();
  for (const batch of [3, 2]) {
    for (const name of targets)
      for (let index = 0; index < batch; index++)
        assert.equal((await fromOneIP(name)).status, 200);
    await moveCodeRequestsBack("15 minutes");
  }
  assert.equal(sent.length, 15);
  for (const name of targets) await assertCodeLimited(await fromOneIP(name));
  assert.equal(sent.length, 15, "Each address gets five codes a day");
  assert.deepEqual(cappedLines(printed), []);
  assert.equal((await fromOneIP("other")).status, 200);
  assert.equal(sent.at(-1), "other@example.test");
});

// The lines the code email budgets logged, as parsed JSON.
function cappedLines(printed: string[]) {
  return printed
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
}

test("members share 30 login-code emails a day across addresses and IPs", async () => {
  await db.query('TRUNCATE "rateLimit", login_code_request');
  const sent: string[] = [];
  const request = codeRequests(
    createAuth({
      sendCode: async ({ email }) => {
        sent.push(email);
      },
    }),
  );
  for (let index = 0; index < 16; index++) await person(`member${index}`);
  const member = (index: number) => `member${index}@example.test`;
  // Requests that send nothing leave the budget unchanged.
  for (let index = 0; index < 5; index++)
    assert.equal((await request(`uninvited${index}@example.test`)).status, 200);
  for (let index = 0; index < 27; index++)
    assert.equal((await request(member(index % 9))).status, 200);
  assert.equal(sent.length, 27);
  // Each request the budget refuses logs one line, whether it is refused
  // before a code is stored or, after losing a race, when the code would be
  // sent.
  const printed = captureFailures();
  const capped = (count: number) =>
    assert.deepEqual(
      cappedLines(printed),
      Array.from({ length: count }, () => ({
        event: "code email cap reached",
        budget: "members",
      })),
    );
  const racing = await Promise.all(
    Array.from({ length: 6 }, (_, index) => request(member(9 + index))),
  );
  for (const response of racing)
    if (response.status !== 200) await assertCodeLimited(response);
  assert.equal(sent.length, 30, "Concurrent requests must not exceed the cap");
  capped(3);
  await assertCodeLimited(await request(member(15)));
  capped(4);
  // Every request is refused alike, so the answer never reveals membership.
  await assertCodeLimited(await request("stranger@example.test"));
  const { token } = await createInvitation(null);
  await assertCodeLimited(await request("guest@example.test", { token }));
  assert.equal(sent.length, 30);
  capped(6);
  await moveCodeRequestsBack("1 day");
  assert.equal((await request(member(15))).status, 200);
  assert.equal(sent.length, 31);
});

test("new addresses share 10 login-code emails a day, three per IP, apart from members' budget", async () => {
  await db.query('TRUNCATE "rateLimit", login_code_request');
  const sent: string[] = [];
  const request = codeRequests(
    createAuth({
      sendCode: async ({ email }) => {
        sent.push(email);
      },
    }),
  );
  const { token } = await createInvitation(null);
  await person("member");
  // An account that has not finished setup is still a new address.
  await pending("unfinished", token);
  const ip = "192.0.2.10";
  // Better Auth separately allows each IP three requests a minute.
  const fromOneIP = async (email: string, invitation?: string) => {
    await db.query('TRUNCATE "rateLimit"');
    return request(email, { token: invitation, ip });
  };
  const printed = captureFailures();
  for (let index = 0; index < 3; index++)
    assert.equal(
      (await fromOneIP(`guest${index}@example.test`, token)).status,
      200,
    );
  assert.equal(sent.length, 3);
  // Past an IP's budget a request answers the same and sends nothing, so it
  // never reveals whether the address has an account.
  assert.equal((await fromOneIP("guest3@example.test", token)).status, 200);
  assert.equal((await fromOneIP("unfinished@example.test")).status, 200);
  assert.equal(sent.length, 3, "An IP sends three new addresses a code a day");
  assert.deepEqual(cappedLines(printed), []);
  // Members' codes have no IP budget.
  assert.equal((await fromOneIP("member@example.test")).status, 200);
  assert.deepEqual(sent.slice(3), ["member@example.test"]);
  assert.equal((await request("unfinished@example.test")).status, 200);
  for (let index = 4; index < 7; index++)
    assert.equal(
      (await request(`guest${index}@example.test`, { token })).status,
      200,
    );
  assert.equal(sent.length, 8);
  const racing = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      request(`racing${index}@example.test`, { token }),
    ),
  );
  for (const response of racing) assert.equal(response.status, 200);
  assert.equal(sent.length, 11, "Concurrent requests must not exceed the cap");
  assert.equal((await request("late@example.test", { token })).status, 200);
  assert.equal(sent.length, 11, "New addresses get 10 codes a day");
  assert.deepEqual(
    cappedLines(printed),
    Array.from({ length: 4 }, () => ({
      event: "code email cap reached",
      budget: "new addresses",
    })),
  );
  // Using up the new addresses' budget leaves members their codes.
  assert.equal((await request("member@example.test")).status, 200);
  assert.equal(sent.length, 12);
  assert.equal(sent.at(-1), "member@example.test");
  // Client addresses are stored hashed, and only for new addresses.
  const { rows } = await db.query(
    "SELECT ip_hash FROM login_code_request WHERE sent ORDER BY id",
  );
  assert.equal(rows.filter((row) => row.ip_hash === null).length, 2);
  for (const row of rows)
    if (row.ip_hash !== null) assert.match(row.ip_hash, /^[0-9a-f]{64}$/);
  await moveCodeRequestsBack("1 day");
  assert.equal((await fromOneIP("late@example.test", token)).status, 200);
  assert.equal(sent.at(-1), "late@example.test");
});

test("a suspended member's codes draw on the new addresses' budget, and sign-in still shows the suspension", async () => {
  await db.query('TRUNCATE "rateLimit", login_code_request');
  const sent: string[] = [];
  let code = "";
  const auth = createAuth({
    sendCode: async ({ email, otp }) => {
      sent.push(email);
      code = otp;
    },
  });
  const request = codeRequests(auth);
  const suspended = await person("suspended");
  await person("member");
  await transaction((client) => suspend(client, suspended));
  const { token } = await createInvitation(null);
  const ip = "192.0.2.10";
  const fromOneIP = async (email: string, invitation?: string) => {
    await db.query('TRUNCATE "rateLimit"');
    return request(email, { token: invitation, ip });
  };
  for (let index = 0; index < 3; index++)
    assert.equal((await fromOneIP("suspended@example.test")).status, 200);
  assert.deepEqual(sent, Array(3).fill("suspended@example.test"));
  const signin = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        "X-Forwarded-For": ip,
      },
      body: JSON.stringify({ email: "suspended@example.test", otp: code }),
    }),
  );
  await assertAuthError(signin, 403, {
    message: suspendedMessage,
    code: suspendedCode,
  });
  // The three codes used the IP's part of the new addresses' budget, while
  // members' codes, which have no IP budget, still send.
  assert.equal((await fromOneIP("guest@example.test", token)).status, 200);
  assert.equal((await fromOneIP("member@example.test")).status, 200);
  assert.deepEqual(sent.slice(3), ["member@example.test"]);
  const { rows } = await db.query(
    `SELECT count(*) FILTER (WHERE ip_hash IS NULL)::int AS members,
      count(ip_hash)::int AS new_addresses
    FROM login_code_request WHERE sent`,
  );
  assert.deepEqual(rows[0], { members: 1, new_addresses: 3 });
});

test("Better Auth password, code-check, and token routes are disabled", async () => {
  const sent: string[] = [];
  const auth = createAuth({
    rateLimit: false,
    sendCode: async ({ type }) => {
      sent.push(type ?? "");
    },
  });
  await person("member");
  const body = {
    email: "member@example.test",
    otp: "123456",
    password: "unused-password",
    newPassword: "unused-password",
    currentPassword: "unused-password",
    name: "Member",
    token: "unused-token",
  };
  const post = (path: string, data: unknown = body) =>
    auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify(data),
      }),
    );
  for (const path of [
    "/email-otp/request-password-reset",
    "/forget-password/email-otp",
    "/email-otp/reset-password",
    "/email-otp/reset-password/",
    "/request-password-reset",
    "/reset-password",
    "/sign-up/email",
    "/sign-in/email",
    "/change-password",
    "/verify-password",
    "/email-otp/check-verification-otp",
    "/refresh-token",
    "/get-access-token",
  ])
    assert.equal((await post(path)).status, 404, path);
  assert.equal(
    (
      await post("/email-otp/send-verification-otp", {
        email: body.email,
        type: "forget-password",
      })
    ).status,
    200,
  );
  assert.deepEqual(sent, [], "Screenr has no passwords to reset");
  assert.equal(
    (
      await post("/email-otp/send-verification-otp", {
        email: body.email,
        type: "sign-in",
      })
    ).status,
    200,
  );
  assert.deepEqual(sent, ["sign-in"]);
});

// PostgreSQL text can't hold U+0000, so Better Auth's endpoints refuse a body
// or query that carries it before a query fails on it, as the API route does.
test("Better Auth refuses U+0000 in a body or query with 400", async (t) => {
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "web-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "web-secret",
  });
  t.after(() => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });
  const sent: string[] = [];
  const auth = createAuth({
    rateLimit: false,
    sendCode: async ({ email }) => {
      sent.push(email);
    },
  });
  const post = (path: string, data: unknown) =>
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify(data),
    });
  for (const request of [
    post("/email-otp/send-verification-otp", {
      email: "a\u0000b@example.test",
      type: "sign-in",
    }),
    post("/sign-in/email-otp", { email: "a\u0000b@example.test", otp: "1" }),
    post("/sign-in/social", {
      provider: "google",
      idToken: { token: "id\u0000token" },
    }),
    new Request(
      "http://localhost:3000/api/auth/callback/google?state=a%00b&code=private-code",
    ),
  ])
    await assertAuthError(await auth.handler(request), 400, {
      message: "Invalid request.",
    });
  assert.deepEqual(sent, []);
});

test("a signed-out session request fails while Better Auth cannot use the database schema", async () => {
  // Activation keeps a release only when this request returns null.
  const session = () =>
    createAuth({ rateLimit: false }).handler(
      new Request("http://127.0.0.1:3060/api/auth/get-session"),
    );
  const intact = await session();
  assert.equal(intact.status, 200);
  assert.equal(await intact.text(), "null");
  // Like the issuer column in issue #181: required, but Better Auth never
  // writes it, so its inserts would fail.
  await db.query(`ALTER TABLE account ADD COLUMN schema_probe text NOT NULL DEFAULT '';
    ALTER TABLE account ALTER COLUMN schema_probe DROP DEFAULT`);
  try {
    // The handler logs what Better Auth throws and answers HTTP 500.
    const printed = captureFailures();
    const failed = await session();
    assert.equal(failed.status, 500);
    assert.equal(await failed.text(), "");
    const logged = printed.filter((line) => line.startsWith("{"));
    assert.equal(logged.length, 1, printed.join("\n"));
    const { event, error, code } = JSON.parse(logged[0]);
    assert.deepEqual(
      { event, error, code },
      {
        event: "auth endpoint failed",
        error: "SchemaMismatchError",
        code: "SCHEMA_MISMATCH",
      },
    );
  } finally {
    await db.query("ALTER TABLE account DROP COLUMN schema_probe");
  }
});

test("Google and email retain one account; linking requires the existing account session and a verified matching email", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-google-client";
  process.env.GOOGLE_CLIENT_SECRET = "test-google-secret";
  const codes = new Map<string, string>();
  const auth = createAuth({
    rateLimit: false,
    sendCode: async ({ email, otp }) => {
      codes.set(email, otp);
    },
  });
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  const context = await auth.$context;
  const provider = context.socialProviders[0];
  assert.ok(provider);
  // Replace only Google's external identity response in this isolated test.
  // Screenr's auth hooks, linking policy, sessions and database remain real.
  let identity = {
    id: "google-first",
    email: "google@example.test",
    name: "Google user",
    emailVerified: true,
  };
  provider.idToken = {
    verify: async (token) => token === "test-verified-token",
  };
  provider.getUserInfo = async () => ({
    user: {
      email: identity.email,
      name: identity.name,
      emailVerified: identity.emailVerified,
    },
    data: { sub: identity.id },
  });
  async function post(path: string, body: unknown, cookie = "") {
    return auth.handler(
      new Request(`http://localhost:3000/api/auth/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: cookie,
        },
        body: JSON.stringify(body),
      }),
    );
  }
  const social = {
    provider: "google",
    idToken: { token: "test-verified-token" },
  };
  await assertAuthError(
    await post("sign-in/social", social),
    403,
    invitationRequired,
  );
  const inviter = await person("inviter");
  const { token } = await createInvitation(inviter, 2);
  const inviteCookie = `screenr-invite=${token}`;
  const googleSignup = await post("sign-in/social", social, inviteCookie);
  assert.equal(googleSignup.status, 200, await googleSignup.clone().text());
  const googleId = (await googleSignup.json()).user.id;
  await completeSignup(googleId, "Google", "google");
  assert.ok((await profileFor(googleId, "inviter")).accepted_at);
  assert.equal((await profileFor(inviter, "google")).can_read, true);
  assert.equal(
    (await accountScreen(googleId)).googleConnected,
    true,
    "Google-created accounts must show their existing connection",
  );
  await post("email-otp/send-verification-otp", {
    email: identity.email,
    type: "sign-in",
  });
  const emailLogin = await post("sign-in/email-otp", {
    email: identity.email,
    otp: codes.get(identity.email),
  });
  assert.equal((await emailLogin.json()).user.id, googleId);

  const email = "emailfirst@example.test";
  await post(
    "email-otp/send-verification-otp",
    { email, type: "sign-in" },
    inviteCookie,
  );
  const emailSignup = await post(
    "sign-in/email-otp",
    { email, otp: codes.get(email) },
    inviteCookie,
  );
  const emailId = (await emailSignup.json()).user.id;
  await completeSignup(emailId, "Email", "emailfirst");
  assert.ok((await profileFor(emailId, "inviter")).accepted_at);
  assert.equal((await profileFor(inviter, "emailfirst")).can_read, true);
  assert.equal((await accountScreen(emailId)).googleConnected, false);
  const sessionCookie = emailSignup.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  identity = {
    id: "email-first-google",
    email,
    name: "Email user",
    emailVerified: true,
  };
  // Matching email alone must not link accounts.
  await assertAuthError(await post("sign-in/social", social), 401, {
    code: "OAUTH_LINK_ERROR",
  });
  await assertAuthError(await post("link-social", social), 401, {
    code: "UNAUTHORIZED",
  });
  identity.emailVerified = false;
  await assertAuthError(await post("link-social", social, sessionCookie), 401, {
    code: "LINKING_NOT_ALLOWED",
  });
  identity.emailVerified = true;
  identity.email = "different@example.test";
  await assertAuthError(await post("link-social", social, sessionCookie), 401, {
    code: "LINKING_DIFFERENT_EMAILS_NOT_ALLOWED",
  });
  identity.email = email;
  const linked = await post("link-social", social, sessionCookie);
  assert.equal(linked.status, 200, await linked.clone().text());
  assert.equal((await accountScreen(emailId)).googleConnected, true);
  const googleLogin = await post("sign-in/social", social);
  assert.equal((await googleLogin.json()).user.id, emailId);
  assert.equal(
    (await db.query('SELECT count(*)::int AS n FROM "user"')).rows[0].n,
    3,
  );
});
