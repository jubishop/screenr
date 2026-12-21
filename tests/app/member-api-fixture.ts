import assert from "node:assert/strict";
import { bearerFor } from "./social-fixture";

// Requests to the apps' actions and the member API at /api/v1, for suites
// that make and use members' API keys (docs/data-and-access.md#api-keys,
// docs/data-and-access.md#member-api). Import social-fixture first.

const actionRoute = await import("../../src/app/api/screenr/[action]/route");
const v1Route = await import("../../src/app/api/v1/[[...path]]/route");

const origin = "http://localhost:3000";
export const keyFormat = /^screenr_[A-Za-z0-9_-]{43}$/;

// An app action, as the iPhone app sends it with its session token.
export function action(name: string, token: string) {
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
export async function makeKey(userId: string, token?: string) {
  const response = await action("api-key", token ?? (await bearerFor(userId)));
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json();
  assert.match(body.key, keyFormat);
  return body as {
    key: string;
    apiKey: { start: string; createdAt: string; lastUsedAt: string | null };
  };
}

// A request to the member API at `path` after /api/v1, which may carry a
// query, with its segments as Next.js decodes them.
export function v1(
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
) {
  const request = new Request(`${origin}/api/v1${path}`, { method, headers });
  const pathname = new URL(request.url).pathname.slice("/api/v1".length);
  const context = {
    params: Promise.resolve({
      path:
        pathname === "" || pathname === "/"
          ? undefined
          : pathname.slice(1).split("/").map(decodeURIComponent),
    }),
  };
  return method === "POST"
    ? v1Route.POST(request, context)
    : v1Route.GET(request, context);
}

export const withKey = (key: string) => ({ Authorization: `Bearer ${key}` });

// The JSON body of a successful member API read of `path` with `key`.
export async function read<Body = any>(key: string, path: string) {
  const response = await v1(path, withKey(key));
  assert.equal(
    response.status,
    200,
    `${path}: ${await response.clone().text()}`,
  );
  return (await response.json()) as Body;
}

// Every item of the list at `path`, read a page of `limit` at a time.
export async function readAll<Item = any>(
  key: string,
  path: string,
  limit = 2,
) {
  const items: Item[] = [];
  let cursor: string | null = null;
  const join = path.includes("?") ? "&" : "?";
  do {
    const page: { items: Item[]; nextCursor: string | null } = await read(
      key,
      `${path}${join}limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`,
    );
    assert.ok(page.items.length <= limit);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}
