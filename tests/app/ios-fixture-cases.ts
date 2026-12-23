import assert from "node:assert/strict";
import { db } from "./social-fixture";
import { mention, type Viewer, type World } from "./ios-fixture-world";

// What the iPhone API fixture tables share (docs/testing.md#iphone-api-fixtures):
// the shape of a case and the helpers that build one, how a case's request
// reaches the API, and the changes to the world that cases in more than one
// table make.

const { GET, POST } = await import("../../src/app/api/screenr/[action]/route");
const { addComment } = await import("../../src/server/comments");
const { changePick } = await import("../../src/server/picks");
const { addRecommendations } = await import("../../src/server/recommendations");

type Query = Record<string, string | string[]>;
export type Body = Record<string, unknown>;
type ApiRequest = {
  action: string;
  query?: Query;
  headers?: Record<string, string>;
  body?: Body;
  upload?: { contentType: string; bytes: Buffer };
};
export type Case = {
  method: "GET" | "POST";
  description: string;
  viewer: Viewer | null;
  status: number;
  request: (world: World) => ApiRequest | Promise<ApiRequest>;
  // A read whose request changes the world, so it starts from the saved
  // world like a write.
  changesWorld?: true;
  // The failure events that answering the request logs, which the case
  // captures and checks.
  failures?: string[];
  // What answering the request prints with console.log, such as an account
  // deletion's journal record, which the case captures and checks.
  logs?: (world: World) => unknown[];
};
type Maybe<T> = T | ((world: World) => T | Promise<T>);
const resolve = <T>(value: Maybe<T>, world: World) =>
  typeof value === "function"
    ? (value as (world: World) => T | Promise<T>)(world)
    : value;

export const screen = (
  viewer: Viewer | null,
  path: Maybe<string>,
  description: string,
  status = 200,
): Case => ({
  method: "GET",
  description,
  viewer,
  status,
  request: async (world) => ({
    action: "screen",
    query: { path: await resolve(path, world) },
  }),
});
export const read = (
  action: string,
  viewer: Viewer | null,
  query: Maybe<Query>,
  description: string,
  status = 200,
): Case => ({
  method: "GET",
  description,
  viewer,
  status,
  request: async (world) => ({ action, query: await resolve(query, world) }),
});
export const write = (
  action: string,
  viewer: Viewer,
  body: Maybe<Body>,
  description: string,
  status = 200,
): Case => ({
  method: "POST",
  description,
  viewer,
  status,
  request: async (world) => ({ action, body: await resolve(body, world) }),
});

// A case whose request also sends these headers.
export const withHeaders = (
  item: Case,
  headers: Maybe<Record<string, string>>,
): Case => ({
  ...item,
  request: async (world) => ({
    ...(await item.request(world)),
    headers: await resolve(headers, world),
  }),
});

// A case whose request first changes the world with `change`, so it starts
// from the saved world like a write.
export const changed = (
  item: Case,
  change: (world: World) => Promise<unknown>,
): Case => ({
  ...item,
  changesWorld: true,
  request: async (world) => {
    await change(world);
    return item.request(world);
  },
});

export const origin = process.env.BETTER_AUTH_URL!;
export async function send(
  world: World,
  viewer: Viewer | null,
  request: ApiRequest,
  method: Case["method"],
) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(request.query ?? {}))
    for (const item of [value].flat()) query.append(name, item);
  const path = `/api/screenr/${request.action}${query.size ? `?${query}` : ""}`;
  // Like the app, a request names its session with a bearer token and sends
  // no cookie or Origin.
  const headers = new Headers(request.headers);
  if (viewer) headers.set("Authorization", `Bearer ${world.tokens[viewer]}`);
  const context = { params: Promise.resolve({ action: request.action }) };
  let response: Response;
  if (method === "GET")
    response = await GET(new Request(origin + path, { headers }), context);
  else {
    headers.set(
      "Content-Type",
      request.upload?.contentType ?? "application/json",
    );
    response = await POST(
      new Request(origin + path, {
        method,
        headers,
        body: request.upload
          ? new Uint8Array(request.upload.bytes)
          : JSON.stringify(request.body ?? {}),
      }),
      context,
    );
  }
  const text = await response.text();
  return {
    path,
    status: response.status,
    etag: response.headers.get("ETag"),
    body: text ? (JSON.parse(text) as unknown) : null,
  };
}

// Ben's new reply on his Night Crossing Recommend mentions Alice. Its
// notification, the newest, is hers alone, so the cases that need it add it
// and the shared world's notifications keep their IDs.
export async function benMentionsAlice(world: World) {
  const body = "Alice Park, the last crossing is your kind of ending.";
  await addComment(
    world.users.ben,
    world.ids.benNight,
    body,
    false,
    undefined,
    [mention(body, "Alice Park", world.users.alice)],
  );
  const { rows } = await db.query<{ id: string }>(
    "SELECT max(id)::text AS id FROM notification WHERE recipient_id=$1 AND kind='mention'",
    [world.users.alice],
  );
  return rows[0].id;
}

// Alice's own AI agent recommends four titles to her in one request. Their
// one notification, the newest, is hers alone, as `benMentionsAlice`'s is.
export async function agentNotifiesAlice(world: World) {
  await addRecommendations(world.users.alice, [
    { title: "movie:105", reason: "Quiet and strange, like Night Crossing." },
    { title: "movie:104" },
    { title: "tv:204" },
    { title: "movie:102" },
  ]);
  const { rows } = await db.query<{ id: string }>(
    "SELECT id::text FROM notification WHERE recipient_id=$1 AND kind='recommendation'",
    [world.users.alice],
  );
  assert.equal(rows.length, 1);
  return rows[0].id;
}

// Ben saves Harbor Lights to watch with Alice. Its notification, the newest,
// is hers alone, as `benMentionsAlice`'s is.
export async function benPicksWithAlice(world: World) {
  await changePick(world.users.ben, "tv:201", world.users.alice, "save");
  const { rows } = await db.query<{ id: string }>(
    "SELECT id::text FROM notification WHERE recipient_id=$1 AND kind='pick'",
    [world.users.alice],
  );
  assert.equal(rows.length, 1);
  return rows[0].id;
}

// A Dev build's registration, which uses the sandbox APNs environment.
export const pushDevice = {
  action: "register",
  token: "5ce7e1d2a0b94c3f8e6d7a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556",
  environment: "sandbox",
  topic: "com.artisanalsoftware.Screenr.dev",
  build: 42,
};

// Removes a member's agreement to the terms, as for someone who hasn't
// agreed to the current version (docs/data-and-access.md#terms-agreement).
export const withoutAgreement = (item: Case, viewer: Viewer): Case => ({
  ...item,
  changesWorld: true,
  request: async (world) => {
    await db.query("DELETE FROM terms_agreement WHERE user_id=$1", [
      world.users[viewer],
    ]);
    return item.request(world);
  },
});

// Alice has an API key she made two days ago and last used yesterday.
export async function aliceHasKey(world: World) {
  await db.query(
    `INSERT INTO api_key(user_id,hash,start,created_at,last_used_at)
    VALUES($1,$2,'screenr_Fx2kQa',now()-interval '2 days',now()-interval '1 day')`,
    [world.users.alice, "0".repeat(64)],
  );
}
