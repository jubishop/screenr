import { keyHolder, requestKeyHash } from "../../../../server/api-keys";
import { apiRoute } from "../../../../server/api-route";
import { findV1Route, type MemberRoute } from "../../../../server/api-v1";
import { AppError, holdsNul, withConnections } from "../../../../server/db";
import {
  busyWait,
  keyConnections,
  keyDay,
  startKeyRequest,
} from "../../../../server/key-limits";
import { clientClosed, logFailure } from "../../../../server/log";
import { member } from "../../../../server/profiles";
import { jsonBody, readBody } from "../../../../server/request-body";
import {
  RequestLimited,
  limitRequest,
} from "../../../../server/request-limits";

// The member API (docs/data-and-access.md#member-api). It serves only the
// routes src/server/api-v1.ts declares, and signs in only with a member's API
// key: cookies and the app's session tokens never count, so no Origin check
// applies. In order, a request:
//
// 1. names a declared route (404) with its method (405);
// 2. carries a valid key, unless the route needs none (401), and before the
//    key is looked up, runs alone for it (429, `REQUEST_IN_PROGRESS`) and
//    gets a turn on the keys' database connections (503);
// 3. draws on the member's requests for the day (429,
//    `DAILY_LIMIT_REACHED`) and their request limits (429);
// 4. needs the current terms agreement (403, `TERMS_NOT_AGREED`) and a
//    completed profile (403), as the app's actions do;
// 5. holds no U+0000 in its query (400), and for a write, a body the route
//    can read (400 or 413).
//
// A key's requests record no active days for usage telemetry.

// Responses depend on the key, and no cache may store them.
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const json = (data: unknown, status = 200, extra?: HeadersInit) =>
  Response.json(data, { status, headers: { ...headers, ...extra } });

const invalidKey = () =>
  json({ error: "A valid API key is required." }, 401, {
    "WWW-Authenticate": "Bearer",
  });

async function handle(
  request: Request,
  { params }: { params: Promise<{ path?: string[] }> },
) {
  const { path: segments = [] } = await params;
  // HEAD reads a GET route. No path holds U+0000, which PostgreSQL text
  // can't, so a segment that does names nothing.
  const found = holdsNul(segments)
    ? { allowed: [] }
    : findV1Route(segments, request.method === "HEAD" ? "GET" : request.method);
  if (!("route" in found))
    return found.allowed.length
      ? json({ error: "Method not allowed." }, 405, {
          Allow: found.allowed.join(", "),
        })
      : json({ error: "Not found." }, 404);
  const { route, path } = found;
  const failed = (error: unknown) => failure(request, route.path, error);
  try {
    if (!route.key) return json(await route.run());
    const hash = requestKeyHash(request.headers);
    if (!hash) return invalidKey();
    const end = startKeyRequest(hash, request);
    try {
      return await withConnections(keyConnections(), async () => {
        const holder = await keyHolder(hash);
        if (!holder) return invalidKey();
        const day = keyDay(holder);
        const answer = async () => {
          day.count();
          limitRequest(holder.userId, route.limit);
          return memberAnswer(request, route, path, holder.userId);
        };
        const response = await answer().catch(failed);
        await day.finish(response);
        return response;
      });
    } finally {
      end();
    }
  } catch (error) {
    return failed(error);
  }
}

// What a member's route answers their key's request.
async function memberAnswer(
  request: Request,
  route: MemberRoute,
  path: Record<string, string>,
  userId: string,
) {
  const user = await member(userId);
  const query = new URL(request.url).searchParams;
  if (holdsNul([...query])) throw new AppError("Invalid request.");
  const result = await route.run({
    userId,
    user,
    path,
    query,
    body: route.body
      ? await jsonBody(request, { optional: true, limit: route.bodyLimit })
      : {},
    ...(route.upload && {
      upload: await readBody(request, route.upload, { optional: true }),
    }),
  });
  // An image route answers with the image itself.
  if (result instanceof Response) {
    for (const [name, value] of Object.entries(headers))
      result.headers.set(name, value);
    return result;
  }
  if (route.status === 204) return new Response(null, { status: 204, headers });
  return json(result, route.status);
}

// The answer to a request that `error` ended. Only the declared route is
// logged, never the requested path.
function failure(request: Request, route: string, error: unknown) {
  if (error instanceof AppError) {
    const wait =
      error instanceof RequestLimited
        ? error.wait
        : error.status === 503
          ? busyWait
          : undefined;
    return json(
      { error: error.message, ...(error.code && { code: error.code }) },
      error.status,
      wait === undefined ? undefined : { "Retry-After": String(wait) },
    );
  }
  if (!clientClosed(request, error))
    logFailure(
      "request failed",
      { route, method: request.method, status: 500 },
      error,
    );
  return json({ error: "Something went wrong. Please try again." }, 500);
}

// HEAD answers as GET does, without the body.
async function answer(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const response = await handle(request, context);
  if (request.method !== "HEAD") return response;
  await response.body?.cancel();
  return new Response(null, {
    status: response.status,
    headers: response.headers,
  });
}

// Every method goes through the same rules: src/web/server.ts would answer one
// the route doesn't export itself, without them (issue #917).
const handler = apiRoute(answer, { appClients: false });
export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
