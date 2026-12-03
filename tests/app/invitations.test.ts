import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import {
  useDatabase,
  db,
  denied,
  pending,
  person,
  friend,
  setup,
  cookieFor,
} from "./social-fixture";
import { hang } from "./process-waits";
const {
  createInvitation,
  completeSignup,
  invitationHash,
  revokeInvitation,
  listInvitations,
  activeInvitation,
} = await import("../../src/server/invitations");
const { profileFor } = await import("../../src/server/profiles");
const { changeRelationship, people } =
  await import("../../src/server/relationships");
const { thread } = await import("../../src/server/feed");
const { AppError, domainLock, transaction } =
  await import("../../src/server/db");
const { GET, POST } = await import("../../src/app/api/screenr/[action]/route");

useDatabase();

// Holds the shared write lock from another connection, as an activity email
// send does, while `work` runs. Work that waits for the lock without a limit
// finishes only after the release, so it ends "still waiting" at the bound.
// The bound only ends a hang: load can hold work that doesn't wait for the
// lock for many seconds.
async function whileLocked<T>(work: () => Promise<T>) {
  const holder = await db.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT pg_advisory_xact_lock($1)", [domainLock]);
  const started = performance.now();
  const settled = work().then(
    (value) => ({ value, elapsed: performance.now() - started }),
    (error: unknown) => ({ error, elapsed: performance.now() - started }),
  );
  const limit = new AbortController();
  try {
    return await Promise.race([
      settled,
      setTimeout(hang, "still waiting" as const, { signal: limit.signal }),
    ]);
  } finally {
    limit.abort();
    await holder.query("ROLLBACK");
    holder.release();
    await settled;
  }
}

const invitesScreen = (cookie: string) =>
  GET(
    new Request("http://localhost:3000/api/screenr/screen?path=/invites", {
      headers: { Cookie: cookie },
    }),
    { params: Promise.resolve({ action: "screen" }) },
  );

const revoke = (cookie: string, id: string) =>
  POST(
    new Request("http://localhost:3000/api/screenr/revoke-invite", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie,
      },
      body: JSON.stringify({ id }),
    }),
    { params: Promise.resolve({ action: "revoke-invite" }) },
  );

test("Invites refreshes do not wait for the shared write lock", async () => {
  const owner = await person("owner");
  const invitation = await createInvitation(owner, 2);
  const cookie = await cookieFor(owner);
  const outcome = await whileLocked(() => invitesScreen(cookie));
  assert.ok(outcome !== "still waiting" && "value" in outcome);
  assert.equal(outcome.value.status, 200);
  const screen = await outcome.value.json();
  assert.deepEqual(
    screen.invitations.map((item: { url: string }) => item.url),
    [`http://localhost:3000/join/${invitation.token}`],
  );
});

test("shared write lock waits end with a retryable error that changes nothing", async () => {
  const owner = await person("owner");
  const invitation = await createInvitation(owner);
  const cookie = await cookieFor(owner);
  const outcome = await whileLocked(() => revoke(cookie, invitation.id));
  assert.ok(outcome !== "still waiting" && "value" in outcome);
  assert.equal(outcome.value.status, 503);
  assert.deepEqual(await outcome.value.json(), {
    error: "Screenr is busy. Please try again.",
  });
  // Only a lock wait that outlasts the lock_timeout each transaction sets
  // ends with this error, so the request waited out that limit. Read the
  // limit instead of timing the request, which load can hold for many
  // seconds after the wait ends (#646). It ends a queued write before the
  // pool's connection timeout, which session lookups also wait under.
  const lockTimeout = await transaction(async (client) =>
    Number(
      (
        await client.query(
          "SELECT setting FROM pg_settings WHERE name='lock_timeout'",
        )
      ).rows[0].setting,
    ),
  );
  assert.ok(
    outcome.elapsed > lockTimeout * 0.75,
    `${outcome.elapsed} ms for a ${lockTimeout} ms limit`,
  );
  assert.ok(
    lockTimeout > 0 && lockTimeout < db.options.connectionTimeoutMillis!,
    `${lockTimeout} ms`,
  );
  assert.deepEqual(
    (await listInvitations(owner)).map((item) => item.id),
    [invitation.id],
  );
  assert.equal((await revoke(cookie, invitation.id)).status, 200);
  assert.deepEqual(await listInvitations(owner), []);
});

test("old invitations add their share link under the bounded shared lock", async () => {
  const owner = await person("owner");
  const id = randomUUID();
  await db.query(
    "INSERT INTO invitation(id,token_hash,creator_id) VALUES($1,$2,$3)",
    [id, invitationHash(randomBytes(32).toString("base64url")), owner],
  );
  const outcome = await whileLocked(() => listInvitations(owner));
  assert.ok(outcome !== "still waiting" && "error" in outcome);
  assert.ok(outcome.error instanceof AppError);
  assert.equal(outcome.error.status, 503);
  const stored = () =>
    db
      .query("SELECT share_token_hash FROM invitation WHERE id=$1", [id])
      .then(({ rows }) => rows[0].share_token_hash);
  assert.equal(await stored(), null);
  const shared = new URL((await listInvitations(owner))[0].url).pathname
    .split("/")
    .at(-1)!;
  assert.equal(await stored(), invitationHash(shared));
});

test("concurrent completed signups cannot exceed invitation capacity", async () => {
  const owner = await person("owner");
  const { token, id } = await createInvitation(owner, 1);
  const a = await pending("alice", token),
    b = await pending("ben", token);
  const results = await Promise.allSettled([
    completeSignup(a, "Alice", "alice"),
    completeSignup(b, "Ben", "ben"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    (await db.query("SELECT uses FROM invitation WHERE id=$1", [id])).rows[0]
      .uses,
    1,
  );
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM profile")).rows[0].n,
    2,
  );
  const connections = (await people(owner)).connections;
  assert.equal(connections.length, 1);
  assert.ok(connections[0].accepted_at);
  assert.equal(
    connections[0].user_id,
    results[0].status === "fulfilled" ? a : b,
  );
});

test("profile failure rolls back invitation use; repeated completion consumes no extra use", async () => {
  const owner = await person("alice");
  const { token, id } = await createInvitation(owner, 2);
  const b = await pending("ben", token);
  await assert.rejects(completeSignup(b, "Ben", "alice"), /taken/);
  assert.equal(
    (await db.query("SELECT uses FROM invitation WHERE id=$1", [id])).rows[0]
      .uses,
    0,
  );
  assert.deepEqual((await people(owner)).connections, []);
  await completeSignup(b, "Ben", "ben");
  await completeSignup(b, "Ben", "ben");
  assert.equal(
    (await db.query("SELECT uses FROM invitation WHERE id=$1", [id])).rows[0]
      .uses,
    1,
  );
  assert.equal((await people(owner)).connections.length, 1);
  assert.ok((await profileFor(b, "alice")).accepted_at);
});

test("invitation lifetime, revocation, ownership, limits, and email verification are enforced", async () => {
  const owner = await person("owner"),
    other = await person("other");
  for (const limit of [0, 13, 1.5, "2"])
    await assert.rejects(createInvitation(owner, limit), {
      status: 400,
      message: "Choose between 1 and 12 signups.",
    });
  const { token, id } = await createInvitation(owner);
  const a = await pending("alice", token, { verified: false });
  await assert.rejects(completeSignup(a, "Alice", "alice"), denied.unverified);
  await db.query('UPDATE "user" SET "emailVerified"=true WHERE id=$1', [a]);
  await assert.rejects(revokeInvitation(other, id), denied.invitation);
  const span = (
    await db.query(
      "SELECT extract(epoch FROM expires_at-created_at)::int AS seconds FROM invitation WHERE id=$1",
      [id],
    )
  ).rows[0].seconds;
  assert.equal(span, 30 * 86400);
  await db.query(
    "UPDATE invitation SET expires_at=now()-interval '1 second' WHERE id=$1",
    [id],
  );
  await assert.rejects(
    completeSignup(a, "Alice", "alice"),
    denied.unavailableInvitation,
  );
  await db.query(
    "UPDATE invitation SET expires_at=now()+interval '1 day' WHERE id=$1",
    [id],
  );
  await revokeInvitation(owner, id);
  await assert.rejects(
    completeSignup(a, "Alice", "alice"),
    denied.unavailableInvitation,
  );
  assert.deepEqual((await people(owner)).connections, []);
});

test("completed signups become accepted friends with only their inviter and retain normal access controls", async () => {
  const { alice: owner, conversation } = await setup();
  assert.deepEqual(
    (await people(owner)).connections,
    [],
    "Bootstrap has no inviter",
  );
  const { token } = await createInvitation(owner, 3);
  const a = await pending("guesta", token);
  assert.deepEqual(
    (await people(owner)).connections,
    [],
    "Pending signup is not a friend",
  );
  await Promise.all([
    completeSignup(a, "Guest A", "guesta"),
    completeSignup(a, "Guest A", "guesta"),
  ]);
  const b = await pending("guestb", token);
  await completeSignup(b, "Guest B", "guestb");
  for (const [guest, username] of [
    [a, "guesta"],
    [b, "guestb"],
  ]) {
    const inviter = await profileFor(guest, "alice");
    assert.equal(inviter.can_read, true);
    assert.ok(inviter.accepted_at);
    assert.equal((await profileFor(owner, username)).can_read, true);
    assert.deepEqual(
      (await people(guest)).connections.map((p) => p.user_id),
      [owner],
    );
    assert.equal(
      (await thread(guest, conversation)).conversation.id,
      conversation,
    );
  }
  assert.equal((await people(owner)).connections.length, 2);
  assert.equal((await profileFor(a, "guestb")).can_read, false);
  assert.equal((await listInvitations(owner))[0].uses, 2);
  assert.deepEqual(
    (await listInvitations(owner))[0].joined
      .map((p: { username: string }) => p.username)
      .sort(),
    ["guesta", "guestb"],
  );
  await changeRelationship(a, owner, "remove");
  await completeSignup(a, "Guest A", "guesta", token);
  assert.equal((await profileFor(a, "alice")).can_read, false);
  await assert.rejects(thread(a, conversation), denied.conversation);
  await friend(a, owner);
  await changeRelationship(a, owner, "block");
  await completeSignup(a, "Guest A", "guesta", token);
  await assert.rejects(profileFor(a, "alice"), denied.person);
  await assert.rejects(thread(a, conversation), denied.conversation);
  assert.deepEqual((await people(a)).connections, []);
  assert.deepEqual(
    (await listInvitations(owner))[0].joined.map(
      (p: { username: string }) => p.username,
    ),
    ["guestb"],
  );
  assert.equal((await listInvitations(owner))[0].uses, 2);
});

test("active invitations expose stable working links only to their creator", async () => {
  const owner = await person("owner"),
    other = await person("other");
  const invitation = await createInvitation(owner, 2);
  const first = (await listInvitations(owner))[0];
  assert.equal(first.url, `http://localhost:3000/join/${invitation.token}`);
  assert.equal((await listInvitations(owner))[0].url, first.url);
  assert.deepEqual(await listInvitations(other), []);
  assert.deepEqual(await activeInvitation(invitationHash(invitation.token)), {
    id: invitation.id,
  });
  const member = await pending("newmember", invitation.token);
  await completeSignup(member, "New member", "newmember", invitation.token);
  const remaining = (await listInvitations(owner))[0];
  assert.equal(remaining.url, first.url);
  assert.equal(remaining.uses, 1);
  assert.equal(remaining.max_uses, 2);
  assert.equal(remaining.joined[0].username, "newmember");
});

test("old invitations gain a working share link without breaking the original or resetting capacity", async () => {
  const owner = await person("owner");
  const original = randomBytes(32).toString("base64url"),
    id = randomUUID();
  // Model a pre-upgrade row: only the original one-way hash exists.
  await db.query(
    "INSERT INTO invitation(id,token_hash,creator_id,max_uses) VALUES($1,$2,$3,2)",
    [id, invitationHash(original), owner],
  );
  const listed = (await listInvitations(owner))[0];
  assert.equal(typeof listed.url, "string");
  const shared = new URL(listed.url).pathname.split("/").at(-1)!;
  assert.match(shared, /^[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(shared, original);
  assert.equal((await listInvitations(owner))[0].url, listed.url);
  for (const token of [original, shared])
    assert.deepEqual(await activeInvitation(invitationHash(token)), { id });
  const first = await pending("originalguest", original);
  await completeSignup(first, "Original guest", "originalguest");
  assert.equal((await listInvitations(owner))[0].uses, 1);
  const second = await pending("sharedguest", shared);
  await completeSignup(second, "Shared guest", "sharedguest", shared);
  for (const guest of [first, second]) {
    assert.equal((await profileFor(guest, "owner")).can_read, true);
    assert.ok((await profileFor(guest, "owner")).accepted_at);
  }
  assert.deepEqual(await listInvitations(owner), []);
  for (const token of [original, shared])
    assert.equal(await activeInvitation(invitationHash(token)), undefined);
  assert.equal(
    (await db.query("SELECT uses FROM invitation WHERE id=$1", [id])).rows[0]
      .uses,
    2,
  );
});

test("revoked, expired, and exhausted invitations disappear while their records remain", async () => {
  const owner = await person("owner");
  const active = await createInvitation(owner);
  const revoked = await createInvitation(owner);
  const expired = await createInvitation(owner);
  const exhausted = await createInvitation(owner);
  await revokeInvitation(owner, revoked.id);
  await db.query("UPDATE invitation SET expires_at=now() WHERE id=$1", [
    expired.id,
  ]);
  const guest = await pending("guest", exhausted.token);
  await completeSignup(guest, "Guest", "guest");
  assert.deepEqual(
    (await listInvitations(owner)).map((item) => item.id),
    [active.id],
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM invitation WHERE creator_id=$1",
        [owner],
      )
    ).rows[0].n,
    4,
  );
});

for (const condition of ["revoked", "expired"]) {
  test(`both URLs of an old ${condition} invitation reject new signups`, async () => {
    const owner = await person("owner");
    const original = randomBytes(32).toString("base64url"),
      id = randomUUID();
    await db.query(
      "INSERT INTO invitation(id,token_hash,creator_id,max_uses) VALUES($1,$2,$3,2)",
      [id, invitationHash(original), owner],
    );
    const listed = (await listInvitations(owner))[0];
    assert.equal(typeof listed.url, "string");
    const shared = new URL(listed.url).pathname.split("/").at(-1)!;
    const guest = await pending("guest", shared);
    if (condition === "revoked") await revokeInvitation(owner, id);
    else
      await db.query("UPDATE invitation SET expires_at=now() WHERE id=$1", [
        id,
      ]);
    assert.deepEqual(await listInvitations(owner), []);
    for (const token of [original, shared]) {
      assert.equal(await activeInvitation(invitationHash(token)), undefined);
      await assert.rejects(
        completeSignup(guest, "Guest", "guest", token),
        denied.unavailableInvitation,
      );
    }
  });
}

test("replacement invitations authorize pending accounts and retain completion idempotency", async () => {
  const originalOwner = await person("originalowner");
  const replacementOwner = await person("replacementowner");
  const original = await createInvitation(originalOwner);
  const replacement = await createInvitation(replacementOwner);
  const user = await pending("replacement", original.token);
  await db.query("UPDATE invitation SET revoked_at=now() WHERE id=$1", [
    original.id,
  ]);
  await completeSignup(user, "Replacement", "replacement", replacement.token);
  await completeSignup(user, "Replacement", "replacement", original.token);
  assert.deepEqual((await people(originalOwner)).connections, []);
  assert.deepEqual(
    (await people(user)).connections.map((p) => p.user_id),
    [replacementOwner],
  );
  assert.equal((await profileFor(user, "replacementowner")).can_read, true);
  assert.ok((await profileFor(replacementOwner, "replacement")).accepted_at);
  const uses = (
    await db.query("SELECT id,uses FROM invitation WHERE id=ANY($1::uuid[])", [
      [original.id, replacement.id],
    ])
  ).rows;
  assert.equal(uses.find((row) => row.id === original.id).uses, 0);
  assert.equal(uses.find((row) => row.id === replacement.id).uses, 1);
  assert.equal(
    (
      await db.query(
        "SELECT invitation_id FROM invitation_signup WHERE user_id=$1",
        [user],
      )
    ).rows[0].invitation_id,
    replacement.id,
  );
});

test("replacement invitations preserve verification, availability, and rollback checks", async () => {
  for (const condition of [
    "unverified",
    "revoked",
    "expired",
    "exhausted",
  ] as const) {
    const original = await createInvitation(null);
    const replacement = await createInvitation(null);
    const user = await pending(condition, original.token, {
      verified: condition !== "unverified",
    });
    if (condition === "revoked")
      await db.query("UPDATE invitation SET revoked_at=now() WHERE id=$1", [
        replacement.id,
      ]);
    if (condition === "expired")
      await db.query(
        "UPDATE invitation SET expires_at=now()-interval '1 second' WHERE id=$1",
        [replacement.id],
      );
    if (condition === "exhausted")
      await db.query("UPDATE invitation SET uses=max_uses WHERE id=$1", [
        replacement.id,
      ]);
    await assert.rejects(
      completeSignup(user, condition, condition, replacement.token),
      condition === "unverified"
        ? denied.unverified
        : denied.unavailableInvitation,
    );
    assert.equal(
      (await db.query("SELECT uses FROM invitation WHERE id=$1", [original.id]))
        .rows[0].uses,
      0,
    );
    assert.equal(
      (await db.query("SELECT 1 FROM profile WHERE user_id=$1", [user]))
        .rowCount,
      0,
    );
  }
  await person("takenhandle");
  const original = await createInvitation(null);
  const replacement = await createInvitation(null);
  const user = await pending("conflict", original.token);
  await assert.rejects(
    completeSignup(user, "Conflict", "takenhandle", replacement.token),
    /taken/,
  );
  assert.equal(
    (
      await db.query("SELECT uses FROM invitation WHERE id=$1", [
        replacement.id,
      ])
    ).rows[0].uses,
    0,
  );
});

test("concurrent replacement signups cannot exceed the replacement invitation's capacity", async () => {
  const original = await createInvitation(null, 2);
  const replacement = await createInvitation(null, 1);
  const a = await pending("replacementa", original.token),
    b = await pending("replacementb", original.token);
  const results = await Promise.allSettled([
    completeSignup(a, "A", "replacementa", replacement.token),
    completeSignup(b, "B", "replacementb", replacement.token),
  ]);
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    (
      await db.query("SELECT uses FROM invitation WHERE id=$1", [
        replacement.id,
      ])
    ).rows[0].uses,
    1,
  );
  assert.equal(
    (await db.query("SELECT uses FROM invitation WHERE id=$1", [original.id]))
      .rows[0].uses,
    0,
  );
});
