import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { useDatabase, db, person, cookieFor } from "./social-fixture";
import {
  apiWrite,
  retryBusyRequest,
  retryBusyWrites,
  sendWrite,
} from "../browser/busy-writes";
import { browserConfig } from "../../scripts/browser-config";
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

// A member's page as sendWrite uses it: its request context posts to the
// real API route with the member's session, calling `tried` before each send.
// The browser application answers at browserConfig.baseURL, which sendWrite
// names as the Origin, and this suite's route at http://localhost:3000.
function memberPage(cookie: string, tried: () => Promise<void>) {
  const post = async (
    path: string,
    { headers, data }: { headers: Record<string, string>; data: unknown },
  ) => {
    assert.deepEqual(headers, { Origin: browserConfig.baseURL });
    await tried();
    const response = await POST(
      new Request(`http://localhost:3000${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: cookie,
        },
        body: JSON.stringify(data),
      }),
      { params: Promise.resolve({ action: path.split("/").at(-1)! }) },
    );
    // A Playwright response reads its body as often as asked.
    const body = await response.text();
    return {
      status: () => response.status,
      text: async () => body,
      json: async () => JSON.parse(body),
    };
  };
  return { request: { post } } as unknown as Page;
}

test("browser tests send an API write again once the shared write lock frees", async () => {
  const [member, other] = await Promise.all([person("asker"), person("other")]);
  const cookie = await cookieFor(member);
  const { value: body, tries } = await busyOnce((tried) =>
    apiWrite(memberPage(cookie, tried), "relationship", {
      target: other,
      action: "request",
    }),
  );
  assert.equal(tries, 2);
  assert.deepEqual(body, { ok: true });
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

test("browser tests return an API write's refusal at once", async () => {
  const cookie = await cookieFor(await person("refused"));
  let sends = 0;
  const page = memberPage(cookie, async () => {
    sends += 1;
  });
  const refused = { conversation: randomUUID(), body: "No", spoiler: false };
  const response = await sendWrite(page, "comment", refused);
  assert.equal(response.status(), 404);
  assert.equal(sends, 1);
  await assert.rejects(apiWrite(page, "comment", refused), /Received: 404/);
  assert.equal(sends, 2);
});
