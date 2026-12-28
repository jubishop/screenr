import { test, afterEach, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { format } from "node:util";
import {
  useDatabase,
  db,
  setup,
  bearerFor,
  captureFailures,
  assertNotLogged,
  clientAddress,
  person,
  assertAuthError,
} from "./social-fixture";
import { logged, failWorkerPass, postRejectedComment } from "./failure-fixture";
import { fakeGoogle, serve } from "./identity-providers";

// What each failure prints, for request, page, Better Auth, route, and worker
// failures (docs/deployment.md#failure-logs).
// sentry-reports.test.ts covers how failures reach Sentry.

const { GET, POST } = await import("../../src/app/api/screenr/[action]/route");
const { createAuth } = await import("../../src/server/auth");
const { createInvitation, invitationHash } =
  await import("../../src/server/invitations");
const { logFailure, printOnlyErrorFields } =
  await import("../../src/server/log");
const { startServer } = await import("../../src/web/server");
useDatabase();
afterEach(() => {
  mock.restoreAll();
  delete process.env.SENTRY_DSN;
});

test("an unexpected database failure in a request logs its action, error class, code, constraint, and stack without request data", async () => {
  const printed = captureFailures();
  const { response, privateValues } = await postRejectedComment();
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: "Something went wrong. Please try again.",
  });
  // The request sent no ID, so the line names the one the server generated
  // and returned.
  const requestId = response.headers.get("Screenr-Request-Id");
  assert.match(requestId ?? "", /^[0-9a-f-]{36}$/);
  const { fields, stack } = logged(printed);
  assert.deepEqual(fields, {
    event: "request failed",
    requestId,
    action: "comment",
    method: "POST",
    status: 500,
    error: "DatabaseError",
    code: "23514",
    constraint: "failure_log_probe",
    table: "comment",
  });
  assert.ok(
    stack.some((frame) => frame.includes("src/server/comments.ts")),
    "The stack leads back to the failing query",
  );
  assertNotLogged(printed, privateValues);
});

// The iPhone app's read of the screen at `path`.
async function readScreen(user: string, path: string) {
  const token = await bearerFor(user);
  return GET(
    new Request(
      `http://localhost:3000/api/screenr/screen?${new URLSearchParams({ path })}`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
    { params: Promise.resolve({ action: "screen" }) },
  );
}

test("an unexpected screen failure logs its action, error class, code, and stack without the path", async () => {
  const { alice } = await setup();
  const query = "private search words";
  // The search screen reads saved services last, after its other queries.
  await db.query(
    "ALTER TABLE member_streaming_service RENAME TO member_streaming_service_hidden",
  );
  try {
    const printed = captureFailures();
    const response = await readScreen(
      alice,
      `/search?q=${encodeURIComponent(query)}`,
    );
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: "Something went wrong. Please try again.",
    });
    const { fields, stack } = logged(printed);
    assert.deepEqual(fields, {
      event: "request failed",
      action: "screen",
      method: "GET",
      status: 500,
      requestId: response.headers.get("Screenr-Request-Id"),
      error: "DatabaseError",
      code: "42P01",
    });
    assert.ok(
      stack.some((frame) => frame.includes("src/server/streaming-services.ts")),
    );
    assertNotLogged(printed, [
      query,
      encodeURIComponent(query),
      alice,
      "exist",
    ]);
  } finally {
    await db.query(
      "ALTER TABLE member_streaming_service_hidden RENAME TO member_streaming_service",
    );
  }
});

test("expected screen errors send their message and log nothing", async () => {
  const { alice } = await setup();
  const printed = captureFailures();
  // The second is a path that no URL parses.
  for (const [path, status, error] of [
    ["/watch-together", 400, "Choose one friend from their profile."],
    ["//[", 404, "Page not found."],
  ] as const) {
    const response = await readScreen(alice, path);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error });
  }
  assert.deepEqual(printed, []);
});

// Sends a POST over a real connection to the web server, whose route at
// `pattern` is `route`. The client sends its headers and the start of its body,
// then closes the connection while the route waits for the rest, as for an app
// closed during a write. Returns the route's answer, a 500 that reaches no one,
// which shows the request got past the route's other checks.
async function closeMidBody(
  pattern: string,
  route: (request: Request, context: any) => Promise<Response>,
  path: string,
  headers: Record<string, string>,
) {
  const answer = Promise.withResolvers<Response>();
  const reached = Promise.withResolvers<void>();
  const server = await startServer({
    host: "127.0.0.1",
    port: 0,
    routes: {
      [pattern]: {
        POST(request, context) {
          reached.resolve();
          const answered = route(request, context);
          answered.then(answer.resolve, answer.reject);
          return answered;
        },
      },
    },
  });
  try {
    const socket = connect(server.port, "127.0.0.1");
    const lines = Object.entries({
      Host: "localhost",
      "Content-Type": "application/json",
      "Content-Length": "100",
      ...headers,
    }).map(([name, value]) => `${name}: ${value}\r\n`);
    socket.write(`POST ${path} HTTP/1.1\r\n${lines.join("")}\r\n{"enabled":`);
    await reached.promise;
    socket.destroy();
    return await answer.promise;
  } finally {
    await server.stop();
  }
}

test("a write whose client closes the connection before its body is read logs no failure", async () => {
  const token = await bearerFor(await person("member"));
  const printed = captureFailures();
  const response = await closeMidBody(
    "/api/screenr/[action]",
    POST,
    "/api/screenr/activity-email",
    { Authorization: `Bearer ${token}` },
  );
  assert.equal(response.status, 500);
  assert.deepEqual(printed, []);
});

// Better Auth prints its own unstructured lines beside a failure; only JSON
// lines are failure logs.
const structured = (printed: string[]) =>
  printed.filter((line) => line.startsWith("{"));

// Everything printed through the console, not only failure logs.
function captureOutput() {
  const printed: string[] = [];
  for (const method of ["debug", "info", "log", "warn", "error"] as const)
    mock.method(console, method, (...args: unknown[]) => {
      printed.push(format(...args));
    });
  return printed;
}

test("a sign-in code request whose email cannot be queued logs the callback and error, prints neither the message nor the address, and still answers success", async () => {
  await person("member");
  const message = "Private detail 662607";
  const auth = createAuth({
    rateLimit: false,
    sendCode: async () => {
      throw new TypeError(message);
    },
  });
  const printed = captureOutput();
  const response = await auth.handler(
    new Request(
      "http://localhost:3000/api/auth/email-otp/send-verification-otp",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "member@example.test", type: "sign-in" }),
      },
    ),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true });
  const { fields, stack } = logged(structured(printed));
  assert.deepEqual(fields, {
    event: "auth callback failed",
    callback: "sendVerificationOTP",
    error: "TypeError",
  });
  assert.ok(stack.some((frame) => frame.includes("failure-logs.test.ts")));
  assertNotLogged(printed, [message, "member@example.test"]);
});

// Requests a sign-in code for an address, as the app does, and returns the
// code with a sign-in that posts it. A new address names its invitation.
async function emailSignIn(email: string, invitation?: string) {
  let code = "";
  const auth = createAuth({
    rateLimit: false,
    sendCode: async ({ otp }) => {
      code = otp;
    },
  });
  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`http://localhost:3000/api/auth/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(invitation && { "Screenr-Invitation": invitation }),
        },
        body: JSON.stringify(body),
      }),
    );
  const request = await post("email-otp/send-verification-otp", {
    email,
    type: "sign-in",
  });
  assert.equal(request.status, 200);
  assert.match(code, /^[0-9]{6}$/);
  return {
    code,
    signIn: () => post("sign-in/email-otp", { email, otp: code }),
  };
}

test("a sign-in whose client closes the connection before Better Auth reads its body logs no failure", async () => {
  const auth = createAuth({ rateLimit: false });
  const printed = captureOutput();
  const response = await closeMidBody(
    "/api/auth/[...all]",
    (request) => auth.handler(request),
    "/api/auth/sign-in/email-otp",
    {},
  );
  assert.equal(response.status, 500);
  assert.deepEqual(printed, []);
});

test("a database failure inside Better Auth during an email code sign-in logs its endpoint pattern, error class, code, and stack without the address or code", async () => {
  await person("member");
  const { code, signIn } = await emailSignIn("member@example.test");
  // Better Auth checks the code against its verification table first.
  await db.query("ALTER TABLE verification RENAME TO verification_hidden");
  try {
    const printed = captureOutput();
    const response = await signIn();
    assert.equal(response.status, 500);
    const { fields, stack } = logged(structured(printed));
    assert.deepEqual(fields, {
      event: "auth endpoint failed",
      endpoint: "/sign-in/email-otp",
      error: "DatabaseError",
      code: "42P01",
    });
    assert.ok(stack.some((frame) => frame.includes("/better-auth/")));
    assertNotLogged(printed, [code, "member@example.test", "exist"]);
  } finally {
    await db.query("ALTER TABLE verification_hidden RENAME TO verification");
  }
});

test("a Screenr callback failure that fails a sign-in logs only the callback, not the endpoint as well", async () => {
  const { token } = await createInvitation(null);
  const { signIn } = await emailSignIn("new@example.test", token);
  // Creating an account for a new address checks its invitation.
  await db.query("ALTER TABLE invitation RENAME TO invitation_hidden");
  try {
    const printed = captureOutput();
    const response = await signIn();
    assert.equal(response.status, 500);
    const { fields } = logged(structured(printed));
    assert.deepEqual(fields, {
      event: "auth callback failed",
      callback: "user.create.before",
      error: "DatabaseError",
      code: "42P01",
    });
    assertNotLogged(printed, [token, "new@example.test", "exist"]);
  } finally {
    await db.query("ALTER TABLE invitation_hidden RENAME TO invitation");
  }
});

test("a constraint that fails an invited email code signup logs the endpoint, constraint, and table, and nothing printed quotes the failing row", async () => {
  const email = "probe.person@example.test";
  const { token } = await createInvitation(null);
  const { code, signIn } = await emailSignIn(email, token);
  // A probe check constraint rejects the new user row. PostgreSQL's detail
  // repeats the whole row, with the address and the invitation hash.
  await db.query(
    `ALTER TABLE "user" ADD CONSTRAINT failure_log_probe CHECK (email <> '${email}') NOT VALID`,
  );
  try {
    const printed = captureOutput();
    const response = await signIn();
    assert.equal(response.status, 500);
    assert.equal(await response.text(), "");
    const { fields } = logged(structured(printed));
    assert.deepEqual(fields, {
      event: "auth endpoint failed",
      endpoint: "/sign-in/email-otp",
      error: "DatabaseError",
      code: "23514",
      constraint: "failure_log_probe",
      table: "user",
    });
    assertNotLogged(printed, [
      email,
      invitationHash(token),
      token,
      code,
      "violates",
      "Failing row",
    ]);
  } finally {
    await db.query('ALTER TABLE "user" DROP CONSTRAINT failure_log_probe');
  }
});

test("a database failure in Better Auth's rate limit answers a bare 500 and logs the error instead of throwing it to the server", async () => {
  const auth = createAuth();
  const ok = () =>
    auth.handler(
      new Request("http://localhost:3000/api/auth/ok", {
        headers: clientAddress,
      }),
    );
  // The first request also settles Better Auth's schema check.
  assert.equal((await ok()).status, 200);
  await db.query('ALTER TABLE "rateLimit" RENAME TO rate_limit_hidden');
  try {
    const printed = captureOutput();
    const response = await ok();
    assert.equal(response.status, 500);
    assert.equal(await response.text(), "");
    const { fields } = logged(structured(printed));
    assert.deepEqual(fields, {
      event: "auth endpoint failed",
      error: "DatabaseError",
      code: "42P01",
    });
    assertNotLogged(printed, ["exist"]);
  } finally {
    await db.query('ALTER TABLE rate_limit_hidden RENAME TO "rateLimit"');
  }
});

// The iPhone app's Google sign-in with an ID token from a fake Google, which
// Better Auth verifies for real.
async function googleIdTokenSignIn(t: TestContext, email: string) {
  const google = fakeGoogle();
  process.env.GOOGLE_IOS_CLIENT_ID = "ios-client.apps.googleusercontent.com";
  t.after(() => delete process.env.GOOGLE_IOS_CLIENT_ID);
  serve(google);
  const auth = createAuth({ rateLimit: false });
  // Better Auth reads every table's schema on an instance's first request,
  // and renaming any table during that read fails the check, so requests
  // answer 500. A first request finishes the check before a test renames.
  assert.equal(
    (await auth.handler(new Request("http://localhost:3000/api/auth/ok")))
      .status,
    200,
  );
  const token = google.idToken({
    sub: "google-probe",
    email,
    aud: process.env.GOOGLE_IOS_CLIENT_ID,
  });
  return {
    token,
    signIn: (invitation: string) =>
      auth.handler(
        new Request("http://localhost:3000/api/auth/sign-in/social", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Screenr-Invitation": invitation,
          },
          body: JSON.stringify({ provider: "google", idToken: { token } }),
        }),
      ),
  };
}

const userCount = async () =>
  (await db.query('SELECT count(*)::int AS n FROM "user"')).rows[0].n;

test("a database failure while a Google ID token signup creates the account logs it once with the endpoint, and Better Auth still answers its own error", async (t) => {
  const email = "probe.person@example.test";
  const { token: invitation } = await createInvitation(null);
  const { token, signIn } = await googleIdTokenSignIn(t, email);
  // A probe check constraint rejects the new account row, as a column Better
  // Auth doesn't expect would (issue #181). PostgreSQL's detail repeats the
  // whole row, with the ID token.
  await db.query(
    `ALTER TABLE account ADD CONSTRAINT failure_log_probe CHECK ("accountId" <> 'google-probe') NOT VALID`,
  );
  try {
    const printed = captureOutput();
    const response = await signIn(invitation);
    await assertAuthError(response, 401, { code: "OAUTH_LINK_ERROR" });
    const { fields, stack } = logged(structured(printed));
    assert.deepEqual(fields, {
      event: "auth failure caught",
      endpoint: "/sign-in/social",
      error: "DatabaseError",
      code: "23514",
      constraint: "failure_log_probe",
      table: "account",
    });
    assert.ok(
      stack.some((frame) => frame.includes("/@better-auth/kysely-adapter/")),
    );
    assertNotLogged(printed, [
      email,
      token,
      invitation,
      invitationHash(invitation),
      "violates",
      "Failing row",
    ]);
    // Better Auth rolls back the new user with the account.
    assert.equal(await userCount(), 0);
  } finally {
    await db.query("ALTER TABLE account DROP CONSTRAINT failure_log_probe");
  }
});

test("a Screenr callback failure in a Google ID token signup logs only the callback, not Better Auth's caught error as well", async (t) => {
  const { token: invitation } = await createInvitation(null);
  const { signIn } = await googleIdTokenSignIn(t, "new@example.test");
  // Creating the user checks its invitation.
  await db.query("ALTER TABLE invitation RENAME TO invitation_hidden");
  try {
    const printed = captureOutput();
    const response = await signIn(invitation);
    await assertAuthError(response, 401, { code: "OAUTH_LINK_ERROR" });
    const { fields } = logged(structured(printed));
    assert.deepEqual(fields, {
      event: "auth callback failed",
      callback: "user.create.before",
      error: "DatabaseError",
      code: "42P01",
    });
    assertNotLogged(printed, [invitation, "new@example.test", "exist"]);
  } finally {
    await db.query("ALTER TABLE invitation_hidden RENAME TO invitation");
  }
});

test("a database failure while Better Auth reads a session logs it once with the endpoint, and Better Auth still answers 500", async () => {
  const token = await bearerFor(await person("member"));
  const auth = createAuth({ rateLimit: false });
  const session = () =>
    auth.handler(
      new Request("http://localhost:3000/api/auth/get-session", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
  // The first request also settles Better Auth's schema check.
  assert.equal((await session()).status, 200);
  await db.query("ALTER TABLE session RENAME TO session_hidden");
  try {
    const printed = captureOutput();
    const response = await session();
    await assertAuthError(response, 500, { code: "FAILED_TO_GET_SESSION" });
    const { fields } = logged(structured(printed));
    assert.deepEqual(fields, {
      event: "auth failure caught",
      endpoint: "/get-session",
      error: "DatabaseError",
      code: "42P01",
    });
    assertNotLogged(printed, [
      token,
      ...decodeURIComponent(token).split("."),
      "member@example.test",
      "exist",
    ]);
  } finally {
    await db.query("ALTER TABLE session_hidden RENAME TO session");
  }
});

test("a session read that fails in an API request logs Better Auth's caught error beside the request's failure, under the same request ID", async () => {
  const token = await bearerFor(await person("member"));
  const request = () =>
    GET(
      new Request("http://localhost:3000/api/screenr/screen?path=/", {
        headers: {
          Authorization: `Bearer ${token}`,
          "Screenr-Request-Id": "session-probe",
        },
      }),
      { params: Promise.resolve({ action: "screen" }) },
    );
  assert.equal((await request()).status, 200);
  await db.query("ALTER TABLE session RENAME TO session_hidden");
  try {
    const printed = captureOutput();
    assert.equal((await request()).status, 500);
    const lines = structured(printed).map((line) => {
      const { stack: _stack, ...fields } = JSON.parse(line);
      return fields;
    });
    assert.deepEqual(lines, [
      {
        event: "auth failure caught",
        requestId: "session-probe",
        error: "DatabaseError",
        code: "42P01",
      },
      {
        event: "request failed",
        requestId: "session-probe",
        action: "screen",
        method: "GET",
        status: 500,
        error: "APIError",
        cause: { error: "DatabaseError", code: "42P01" },
      },
    ]);
    assertNotLogged(printed, [
      token,
      ...decodeURIComponent(token).split("."),
      "member@example.test",
      "exist",
    ]);
  } finally {
    await db.query("ALTER TABLE session_hidden RENAME TO session");
  }
});

// Requests paths from the web server while the database lacks a table that the
// routes read.
async function requestWithoutTable(
  table: string,
  requests: { path: string; headers?: Record<string, string> }[],
) {
  const server = await startServer({ host: "127.0.0.1", port: 0 });
  await db.query(`ALTER TABLE "${table}" RENAME TO table_hidden`);
  try {
    const answers = [];
    for (const { path, headers } of requests) {
      const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
        headers,
      });
      answers.push({ response, body: await response.text() });
    }
    return answers;
  } finally {
    await db.query(`ALTER TABLE table_hidden RENAME TO "${table}"`);
    await server.stop();
  }
}

test("a page that fails logs its route pattern, method, and error without the path, and says to try again", async () => {
  const printed = captureFailures();
  const token = "p".repeat(43);
  const [{ response, body }] = await requestWithoutTable("invitation", [
    { path: `/join/${token}?q=private-search` },
  ]);
  assert.equal(response.status, 500);
  assert.match(response.headers.get("Content-Type")!, /^text\/html/);
  assert.equal(
    response.headers.get("X-Robots-Tag"),
    "noindex, nofollow, noarchive",
  );
  assert.match(body, /This page couldn’t load/);
  const { fields, stack } = logged(printed);
  assert.deepEqual(fields, {
    event: "route failed",
    route: "/join/[token]",
    method: "GET",
    error: "DatabaseError",
    code: "42P01",
  });
  assert.ok(stack.some((frame) => frame.includes("src/server/invitations.ts")));
  assertNotLogged([...printed, body], [token, "private-search", "exist"]);
});

test("an API route that lets an error escape logs its route pattern and answers a bare 500", async () => {
  const { alice } = await setup();
  const token = await bearerFor(alice);
  const printed = captureOutput();
  const [{ response, body }] = await requestWithoutTable("profile", [
    {
      path: `/api/photos/${alice}/0123456789abcdef`,
      headers: { Authorization: `Bearer ${token}` },
    },
  ]);
  assert.equal(response.status, 500);
  assert.equal(body, "");
  const { fields } = logged(printed);
  assert.deepEqual(fields, {
    event: "route failed",
    route: "/api/photos/[user]/[version]",
    method: "GET",
    error: "DatabaseError",
    code: "42P01",
  });
  assertNotLogged(printed, [alice, token, "0123456789abcdef", "exist"]);
});

test("in production, an error that a library prints shows only its class, code, and stack, without the message or PostgreSQL detail", async () => {
  const printed = captureFailures();
  const value = "Private value 271828";
  const error = await db
    .query(
      `DO $$ BEGIN RAISE EXCEPTION 'Probe rejected %', '${value}'
        USING DETAIL = 'Failing row contains (${value}).', ERRCODE = '23514';
      END $$`,
    )
    .catch((error: unknown) => error);
  assert.ok(error instanceof Error && error.message.includes(value));
  printOnlyErrorFields();
  console.error("Library failed:", error);
  logFailure("probe", {}, error);
  assert.equal(printed.length, 2, printed.join("\n"));
  const { fields, stack } = logged(printed.slice(1));
  assert.deepEqual(fields, {
    event: "probe",
    error: "DatabaseError",
    code: "23514",
  });
  assert.ok(printed[0].startsWith("Library failed: {"), printed[0]);
  assert.deepEqual(JSON.parse(printed[0].slice("Library failed: ".length)), {
    error: "DatabaseError",
    code: "23514",
    stack,
  });
  assertNotLogged(printed, [value, "Probe rejected", "Failing row"]);
});

test("only in development, a failure prints its whole error after its line", () => {
  const { NODE_ENV } = process.env;
  const printed = captureFailures();
  try {
    for (const mode of ["production", "development"]) {
      Object.assign(process.env, { NODE_ENV: mode });
      logFailure("probe", {}, new Error("Probe message"));
    }
  } finally {
    if (NODE_ENV === undefined)
      delete (process.env as Record<string, unknown>).NODE_ENV;
    else Object.assign(process.env, { NODE_ENV });
  }
  assert.equal(printed.length, 3, printed.join("\n"));
  assertNotLogged(printed.slice(0, 2), ["Probe message"]);
  assert.match(printed[2], /Probe message/);
});

test("a failed email worker pass logs its error class, code, and stack", async () => {
  await db.query("ALTER TABLE email_job RENAME TO email_job_hidden");
  try {
    const printed = captureFailures();
    await failWorkerPass(printed);
    const { fields, stack } = logged(printed);
    assert.deepEqual(fields, {
      event: "worker failed",
      failures: 1,
      error: "DatabaseError",
      code: "42P01",
    });
    assert.ok(stack.some((frame) => frame.includes("src/server/email.ts")));
    assertNotLogged(printed, ["exist"]);
  } finally {
    await db.query("ALTER TABLE email_job_hidden RENAME TO email_job");
  }
});
