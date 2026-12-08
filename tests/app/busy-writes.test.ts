import { test } from "node:test";
import assert from "node:assert/strict";
import { useDatabase, db, person, cookieFor } from "./social-fixture";
import { retryBusyRequest, retryBusyWrites } from "../browser/busy-writes";
const invitations = await import("../../src/server/invitations");
const { people } = await import("../../src/server/relationships");
const { AppError, domainLock } = await import("../../src/server/db");
const { POST } = await import("../../src/app/api/screenr/[action]/route");

useDatabase();

// Holds the shared write lock from another connection, as another write held
// it on a loaded CI runner (#725), until `write`'s second try starts, so its
// first waits out the two-second bound and fails as busy.
// Returns what the write returned and how many times it was tried.
async function busyOnce<T>(write: (tried: () => Promise<void>) => Promise<T>) {
  const holder = await db.connect();
  let tries = 0;
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT pg_advisory_xact_lock($1)", [domainLock]);
    const value = await write(async () => {
      tries += 1;
      if (tries === 2) await holder.query("ROLLBACK");
    });
    return { value, tries };
  } finally {
    if (tries < 2) await holder.query("ROLLBACK");
    holder.release();
  }
}

test("browser setup tries a server write again once the shared write lock frees", async () => {
  const { value: invitation, tries } = await busyOnce((tried) =>
    retryBusyWrites({
      createInvitation: async (creator: string | null, limit: number) => {
        await tried();
        return invitations.createInvitation(creator, limit);
      },
    }).createInvitation(null, 1),
  );
  assert.equal(tries, 2);
  assert.equal(
    (
      await db.query("SELECT max_uses FROM invitation WHERE id=$1", [
        invitation.id,
      ])
    ).rows[0]?.max_uses,
    1,
  );
});

test("browser setup sends an API write again once the shared write lock frees", async () => {
  const [member, other] = await Promise.all([person("asker"), person("other")]);
  const cookie = await cookieFor(member);
  const { value: response, tries } = await busyOnce((tried) =>
    retryBusyRequest(async () => {
      await tried();
      const response = await POST(
        new Request("http://localhost:3000/api/screenr/relationship", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
            Cookie: cookie,
          },
          body: JSON.stringify({ target: other, action: "request" }),
        }),
        { params: Promise.resolve({ action: "relationship" }) },
      );
      return { status: () => response.status, json: () => response.json() };
    }),
  );
  assert.equal(tries, 2);
  assert.equal(response.status(), 200);
  assert.deepEqual(
    (await people(member)).connections.map((row) => [
      row.user_id,
      row.requested_by,
      row.accepted_at,
    ]),
    [[other, member, null]],
  );
});

test("browser setup stops at once on any other failure and leaves other exports as they are", async () => {
  let calls = 0;
  const module = retryBusyWrites({
    refuse: async () => {
      calls += 1;
      throw new AppError("Choose between 1 and 12 signups.");
    },
    hash: (token: string) => `hash:${token}`,
    limit: 12,
  });
  await assert.rejects(module.refuse(), {
    message: "Choose between 1 and 12 signups.",
  });
  assert.equal(calls, 1);
  assert.equal(module.hash("token"), "hash:token");
  assert.equal(module.limit, 12);
  // A 503 without the busy message, such as a proxy's error page.
  let sends = 0;
  const response = await retryBusyRequest(async () => {
    sends += 1;
    return {
      status: () => 503,
      json: () => Promise.reject(new SyntaxError("Unexpected token '<'")),
    };
  });
  assert.equal(response.status(), 503);
  assert.equal(sends, 1);
});
