import { test } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  assertRouteError,
  bearerFor,
  captureLog,
  cookieFor,
  databaseTime,
  denied,
  pending,
} from "./social-fixture";
import { termsVersion } from "../../src/shared";

const { createInvitation, completeSignup } =
  await import("../../src/server/invitations");
const { GET, POST } = await import("../../src/app/api/screenr/[action]/route");

useDatabase();

// Every member agrees to the current terms, confirming they're 18 or older,
// before using Screenr (docs/data-and-access.md#terms-agreement).

const origin = "http://localhost:3000";
type Headers = Record<string, string>;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const build = (number: number) => ({
  "Screenr-Client": `ios/1.0.1/${number}`,
});

const read = (action: string, headers: Headers, query = "") =>
  GET(new Request(`${origin}/api/screenr/${action}${query}`, { headers }), {
    params: Promise.resolve({ action }),
  });
const write = (
  action: string,
  headers: Headers,
  body: BodyInit = JSON.stringify({}),
) =>
  POST(
    new Request(`${origin}/api/screenr/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    }),
    { params: Promise.resolve({ action }) },
  );
const screen = (headers: Headers) => read("screen", headers, "?path=%2F");
const setup = (headers: Headers, username = "newcomer") =>
  write("setup", headers, JSON.stringify({ name: "Newcomer", username }));

// A new account that signed in through an invitation but hasn't agreed to
// the terms or set up a profile.
async function newcomer() {
  const { token } = await createInvitation(null);
  return pending("newcomer", token, { agreed: false });
}
// A member who set up a profile but hasn't agreed to the current terms.
async function existingMember(name = "existing") {
  const { token } = await createInvitation(null);
  const id = await pending(name, token, { agreed: false });
  await completeSignup(id, name, name);
  return id;
}
const agreement = async (userId: string) =>
  (
    await db.query<{ version: string; agreed_at: Date }>(
      "SELECT version::text,agreed_at FROM terms_agreement WHERE user_id=$1",
      [userId],
    )
  ).rows[0];

test("a member who hasn't agreed is refused every member read and write until they agree", async () => {
  const userId = await existingMember();
  const web = { Cookie: await cookieFor(userId), Origin: origin };
  const app = { Authorization: `Bearer ${await bearerFor(userId)}` };
  for (const headers of [web, app]) {
    await assertRouteError(await screen(headers), denied.terms);
    await assertRouteError(await read("notifications", headers), denied.terms);
    await assertRouteError(
      await write(
        "discussion-post",
        headers,
        JSON.stringify({ body: "Hi", spoiler: false }),
      ),
      denied.terms,
    );
    await assertRouteError(
      await write("invite", headers, JSON.stringify({ limit: 1 })),
      denied.terms,
    );
  }
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM discussion_post")).rows[0]
      .n,
    0,
  );
  const agreed = await write("agree-terms", app);
  assert.equal(agreed.status, 200);
  assert.deepEqual(await agreed.json(), { ok: true });
  for (const headers of [web, app])
    assert.equal((await screen(headers)).status, 200);
});

test("a new member agrees before setup, and setup details and account deletion need no agreement", async (t) => {
  const userId = await newcomer();
  const app = { Authorization: `Bearer ${await bearerFor(userId)}` };
  // The terms come first, before the missing profile.
  await assertRouteError(await screen(app), denied.terms);
  await assertRouteError(await setup(app), denied.terms);
  await assertRouteError(
    await write("photo", { ...app, "Content-Type": "image/jpeg" }, jpeg),
    denied.terms,
  );
  await assertRouteError(await write("remove-photo", app), denied.terms);
  assert.equal((await read("setup-details", app)).status, 200);
  assert.equal(
    (await db.query("SELECT 1 FROM profile WHERE user_id=$1", [userId]))
      .rowCount,
    0,
  );
  assert.equal((await write("agree-terms", app)).status, 200);
  await assertRouteError(await screen(app), denied.incompleteProfile);
  assert.equal((await setup(app)).status, 200);
  assert.equal((await screen(app)).status, 200);

  // Deletion still works for someone who never agreed.
  const leaving = await existingMember("leaving");
  const logged = captureLog(t);
  const response = await write("delete-account", {
    Authorization: `Bearer ${await bearerFor(leaving)}`,
  });
  assert.equal(response.status, 200);
  assert.equal(
    (await db.query('SELECT 1 FROM "user" WHERE id=$1', [leaving])).rowCount,
    0,
  );
  assert.deepEqual(logged, [{ event: "account deleted", userId: leaving }]);
});

test("agreeing records the current version and when, keeps the first time, and replaces an earlier version", async () => {
  const userId = await existingMember();
  const app = { Authorization: `Bearer ${await bearerFor(userId)}` };
  const before = await databaseTime();
  assert.equal((await write("agree-terms", app)).status, 200);
  const first = await agreement(userId);
  assert.equal(first.version, termsVersion);
  assert.ok(first.agreed_at >= before);
  assert.equal((await write("agree-terms", app)).status, 200);
  assert.deepEqual(await agreement(userId), first);

  // An agreement to an earlier version no longer counts.
  await db.query(
    "UPDATE terms_agreement SET version='2026-01-01',agreed_at=now()-interval '1 day' WHERE user_id=$1",
    [userId],
  );
  await assertRouteError(await screen(app), denied.terms);
  const again = await databaseTime();
  assert.equal((await write("agree-terms", app)).status, 200);
  const replaced = await agreement(userId);
  assert.equal(replaced.version, termsVersion);
  assert.ok(replaced.agreed_at >= again);
  assert.equal((await screen(app)).status, 200);
});

test("every iPhone build is asked to agree, even one below build 7 when no minimum build refuses it", async (t) => {
  const minimum = process.env.SCREENR_IOS_MINIMUM_BUILD;
  delete process.env.SCREENR_IOS_MINIMUM_BUILD;
  t.after(() => {
    if (minimum !== undefined) process.env.SCREENR_IOS_MINIMUM_BUILD = minimum;
  });
  // Screenr Dev reports build 1, build 6 is the last before the agreement
  // screen, and build 7 the first with it.
  const builds = [1, 6, 7];
  const member = await existingMember();
  const token = { Authorization: `Bearer ${await bearerFor(member)}` };
  for (const number of builds) {
    const headers = { ...token, ...build(number) };
    await assertRouteError(await screen(headers), denied.terms);
    await assertRouteError(
      await write(
        "discussion-post",
        headers,
        JSON.stringify({ body: "Hi", spoiler: false }),
      ),
      denied.terms,
    );
  }
  assert.equal(await agreement(member), undefined);

  const joining = await newcomer();
  const app = { Authorization: `Bearer ${await bearerFor(joining)}` };
  for (const number of builds)
    await assertRouteError(
      await setup({ ...app, ...build(number) }),
      denied.terms,
    );
  assert.equal(
    (await db.query("SELECT 1 FROM profile WHERE user_id=$1", [joining]))
      .rowCount,
    0,
  );
});
