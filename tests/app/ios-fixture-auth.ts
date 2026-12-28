import assert from "node:assert/strict";
import { captureFailures, clientAddress, db } from "./social-fixture";
import { labelToken, verifyFixture, type Fixture } from "./ios-fixtures";
import { fakeGoogle, serve } from "./identity-providers";
import type { Viewer, World } from "./ios-fixture-world";
import { origin, type Body } from "./ios-fixture-cases";

// The iPhone API fixture cases for Better Auth's routes and Screenr's own
// Better Auth reads (docs/testing.md#iphone-api-fixtures), and how each is
// recorded.

const { createAuth } = await import("../../src/server/auth");
const { transaction } = await import("../../src/server/db");
const { suspend } = await import("../../src/server/suspensions");

// Better Auth's routes that the app posts to: requesting a code, signing in,
// linking a sign-in method, and signing out, as they succeed, and the errors
// the app shows as the server words them. Each case starts from the saved
// world, with the request limits on and no requests counted yet. `before`
// sends the requests that lead up to the recorded one, through the same auth
// instance; `codes` holds the codes it emailed. A sign-in's `set-auth-token`
// header is recorded with its body.
type AuthPost = (
  path: string,
  body: Body,
  headers?: Record<string, string>,
) => Promise<Response>;
type AuthCase = {
  description: string;
  status: number;
  // The JSON body, or a function of the codes `before` emailed and the
  // Google stand-in, for a body that names them.
  body: Body | ((codes: string[], google: Google) => Body);
  // The member whose session sends the request.
  viewer?: Viewer;
  before?: (post: AuthPost, codes: string[], world: World) => Promise<void>;
  // Undoes what `before` changed beyond the rows each case restores, such as
  // a trigger.
  after?: () => Promise<void>;
  // The lines Better Auth prints while answering, which the case captures
  // and checks.
  printed?: string[];
};
type Google = ReturnType<typeof fakeGoogle>;
const signInCode = { email: "alice@example.test", type: "sign-in" };
// The owner suspends Alice, which ends her sessions
// (docs/data-and-access.md#member-suspension). Each case restores them.
const suspendAlice = (world: World) =>
  transaction((client) => suspend(client, world.users.alice));
const requestCodes = async (post: AuthPost, emails: string[], ip?: number) => {
  for (const [index, email] of emails.entries())
    assert.equal(
      (
        await post(
          "email-otp/send-verification-otp",
          { email, type: "sign-in" },
          // A client address per request keeps the per-IP limit out of a
          // per-address case.
          ip === undefined
            ? {}
            : { "X-Forwarded-For": `192.0.2.${ip + index}` },
        )
      ).status,
      200,
    );
};
// The ID token Google gives the app for Alice's linked Google account, or
// for another account with these claims, issued to the app's client.
const googleToken = (google: Google, claims: Record<string, string> = {}) => ({
  provider: "google",
  idToken: {
    token: google.idToken({
      sub: "fixture-google-subject",
      email: "alice@example.test",
      aud: process.env.GOOGLE_IOS_CLIENT_ID,
      nonce: "fixture-nonce",
      ...claims,
    }),
    nonce: "fixture-nonce",
  },
});
const authPosts: Record<string, Record<string, AuthCase>> = {
  "email-otp/send-verification-otp": {
    default: {
      description:
        "Requesting a sign-in code. The answer is the same whether or not the address belongs to a member.",
      status: 200,
      body: signInCode,
    },
    "rate-limited": {
      description:
        "A fourth code request for one address within 15 minutes is refused, with Screenr's message.",
      status: 429,
      body: signInCode,
      before: (post) => requestCodes(post, Array(3).fill(signInCode.email), 10),
    },
    "too-many-requests": {
      description:
        "A fourth code request from one client within a minute is refused, with Better Auth's message.",
      status: 429,
      body: signInCode,
      before: (post) =>
        requestCodes(
          post,
          ["ben", "cam", "dana"].map((name) => `${name}@example.test`),
        ),
    },
  },
  "sign-in/email-otp": {
    default: {
      description:
        "Signing in with the emailed code. The new session's token is in set-auth-token, and the user is the member who signed in.",
      status: 200,
      body: (codes) => ({ email: "alice@example.test", otp: codes.at(-1)! }),
      before: (post) => requestCodes(post, [signInCode.email]),
    },
    "invalid-code": {
      description: "A code that does not match the address's code.",
      status: 400,
      body: { email: "alice@example.test", otp: "000000" },
    },
    "too-many-attempts": {
      description:
        "After five wrong codes, even the right code is refused until the member requests a new one.",
      status: 403,
      body: { email: "alice@example.test", otp: "000000" },
      before: async (post, codes) => {
        await requestCodes(post, [signInCode.email]);
        const wrong = codes.at(-1) === "000000" ? "111111" : "000000";
        for (let attempt = 0; attempt < 5; attempt++)
          assert.equal(
            (
              await post("sign-in/email-otp", {
                email: "alice@example.test",
                otp: wrong,
              })
            ).status,
            400,
          );
      },
    },
    suspended: {
      description:
        "The right code for a member the owner suspended, which is refused with Screenr's message, as every sign-in method is.",
      status: 403,
      body: (codes) => ({ email: "alice@example.test", otp: codes.at(-1)! }),
      before: async (post, _, world) => {
        await requestCodes(post, [signInCode.email]);
        await suspendAlice(world);
      },
    },
  },
  "sign-in/social": {
    google: {
      description:
        "Signing in with the ID token Google gave the app. The new session's token is in set-auth-token, and the user is the member who signed in.",
      status: 200,
      body: (_, google) => googleToken(google),
    },
    "invalid-token": {
      description:
        "An ID token the provider did not issue to the app, or that expired.",
      status: 401,
      body: (_, google) => googleToken(google, { aud: "other-client" }),
      printed: ["WARN [Better Auth]: Invalid id token"],
    },
    suspended: {
      description:
        "A Google or Apple sign-in for a member the owner suspended, which is refused with Screenr's message, as every sign-in method is.",
      status: 403,
      body: (_, google) => googleToken(google),
      before: (_, __, world) => suspendAlice(world),
    },
  },
  "link-social": {
    google: {
      description:
        "Linking a Google account whose address matches the signed-in member's.",
      status: 200,
      viewer: "ben",
      body: (_, google) =>
        googleToken(google, {
          sub: "fixture-ben-google-subject",
          email: "ben@example.test",
        }),
    },
    "invalid-token": {
      description:
        "An ID token the provider did not issue to the app, which leaves the session as it was.",
      status: 401,
      viewer: "ben",
      body: (_, google) =>
        googleToken(google, {
          sub: "fixture-ben-google-subject",
          email: "ben@example.test",
          aud: "other-client",
        }),
      printed: ["WARN [Better Auth]: Invalid id token"],
    },
    "signed-out": {
      description: "Linking without a session.",
      status: 401,
      body: (_, google) => googleToken(google),
    },
  },
  "sign-out": {
    default: {
      description: "Signing out ends the session on the server.",
      status: 200,
      viewer: "alice",
      body: {},
    },
    failed: {
      description:
        "A sign-out whose session survived, so the member stays signed in and can try again.",
      status: 500,
      viewer: "alice",
      body: {},
      // The session's row survives Better Auth's delete.
      before: async () => {
        await db.query(`CREATE OR REPLACE FUNCTION keep_session() RETURNS trigger
          LANGUAGE plpgsql AS $$BEGIN RETURN NULL; END$$;
          CREATE OR REPLACE TRIGGER keep_session BEFORE DELETE ON session
          FOR EACH ROW EXECUTE FUNCTION keep_session()`);
      },
      after: async () => {
        await db.query(
          "DROP TRIGGER IF EXISTS keep_session ON session; DROP FUNCTION IF EXISTS keep_session()",
        );
      },
      printed: ['{"event":"sign out failed"}'],
    },
  },
};

export async function recordAuth(
  file: string,
  path: string,
  item: AuthCase,
  world: World,
) {
  const codes: string[] = [];
  const auth = createAuth({
    sendCode: async ({ otp }) => {
      codes.push(otp);
    },
  });
  // Like the app, without a cookie or Origin, and with the client address
  // Caddy forwards unless the request names its own.
  const post: AuthPost = (path, body, headers) =>
    auth.handler(
      new Request(`${origin}/api/auth/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...clientAddress,
          ...(item.viewer && {
            Authorization: `Bearer ${world.tokens[item.viewer]}`,
          }),
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
  // Google's keys verify the ID tokens a case sends. No request reaches
  // Google.
  const google = fakeGoogle();
  serve(google);
  // The world's own sign-ins used up shared request limits.
  await db.query('TRUNCATE "rateLimit", login_code_request');
  await item.before?.(post, codes, world);
  const body =
    typeof item.body === "function" ? item.body(codes, google) : item.body;
  const printed = item.printed && captureFailures();
  const response = await post(path, body);
  const text = await response.text();
  assert.equal(response.status, item.status, `${file} responded ${text}`);
  if (printed) assert.deepEqual(printed, item.printed);
  const result = JSON.parse(text) as Body;
  const token = response.headers.get("set-auth-token");
  if (token) assert.ok(result.token, `${file} has no session token`);
  // The emailed code, the Google ID token, and the new session's tokens
  // keep one value in every regeneration.
  const idToken = body.idToken as Body | undefined;
  const fixture: Fixture = world.placeholders.scrub({
    description: item.description,
    viewer: item.viewer ?? null,
    request: {
      method: "POST",
      action: path,
      path: `/api/auth/${path}`,
      body: {
        ...body,
        ...(codes.includes(body.otp as string) && { otp: "123456" }),
        ...(idToken && {
          idToken: { ...idToken, token: "fixture-google-id-token" },
        }),
      },
    },
    response: {
      status: response.status,
      ...(token && { headers: { "set-auth-token": "fixture-session" } }),
      body: token ? { ...result, token: "fixture-session-token" } : result,
    },
  });
  await verifyFixture(file, fixture);
}

export const authCases = Object.entries(authPosts).flatMap(([path, variants]) =>
  Object.entries(variants).map(([name, item]): [string, string, AuthCase] => [
    `auth/${path}/${name}.json`,
    path,
    item,
  ]),
);

// Screenr's own Better Auth reads, which the app sends before sign-in:
// whether an invitation link can still be used to join.
type AuthRead = {
  description: string;
  query: (world: World) => Record<string, string>;
};
const unavailableToken = labelToken("invitation/unavailable");
const authReads: Record<string, Record<string, AuthRead>> = {
  invitation: {
    available: {
      description: "An invitation link that can still be used to join.",
      query: (world) => ({ token: world.invitations.spare }),
    },
    unavailable: {
      description:
        "An invitation link that is unknown, expired, revoked, or used up.",
      query: () => ({ token: unavailableToken }),
    },
  },
};

export async function recordAuthRead(
  file: string,
  path: string,
  item: AuthRead,
  world: World,
) {
  const query = item.query(world);
  const url = `/api/auth/${path}?${new URLSearchParams(query)}`;
  // The world's own sign-ins used up shared request limits.
  await db.query('TRUNCATE "rateLimit"');
  // Like the app, without a cookie or Origin, and with the client address
  // Caddy forwards.
  const response = await createAuth().handler(
    new Request(origin + url, { headers: clientAddress }),
  );
  const text = await response.text();
  assert.equal(response.status, 200, `${file} responded ${text}`);
  // The made-up token keeps its value in the path and the query.
  world.placeholders.add(unavailableToken, unavailableToken);
  const fixture: Fixture = world.placeholders.scrub({
    description: item.description,
    viewer: null,
    request: { method: "GET", action: path, path: url, query },
    response: { status: response.status, body: JSON.parse(text) },
  });
  await verifyFixture(file, fixture);
}

export const authReadCases = Object.entries(authReads).flatMap(
  ([path, variants]) =>
    Object.entries(variants).map(([name, item]): [string, string, AuthRead] => [
      `auth/${path}/${name}.json`,
      path,
      item,
    ]),
);
