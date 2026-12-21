import { keyHolder } from "../../../../server/api-keys";
import { apiRoute } from "../../../../server/api-route";
import { findV1Route } from "../../../../server/api-v1";
import { AppError, holdsNul } from "../../../../server/db";
import { clientClosed, logFailure } from "../../../../server/log";
import { member } from "../../../../server/profiles";
import { jsonBody, readBody } from "../../../../server/request-body";
import {
  RequestLimited,
  limitRequest,
} from "../../../../server/request-limits";

// The member API (docs/data-and-access.md#member-api). It serves only the
// routes src/server/api-v1.ts declares, and signs in only with a member's API
// key: cookies and the apps' session tokens never count, so no Origin check
// applies. In order, a request:
//
// 1. names a declared route (404) with its method (405);
// 2. carries a valid key, unless the route needs none (401);
// 3. draws on the member's request limits (429);
// 4. needs the current terms agreement (403, `TERMS_NOT_AGREED`) and a
//    completed profile (403), as the apps' actions do;
// 5. holds no U+0000 in its query (400), and for a write, a body the route
//    can read (400 or 413).
//
// A key's requests record no active days for usage telemetry.

// Responses depend on the key, and no cache may store them.
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const json = (data: unknown, status = 200, extra?: HeadersInit) =>
  Response.json(data, { status, headers: { ...headers, ...extra } });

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
  const route = "route" in found ? found.route : undefined;
  try {
    if (!route) {
      const allowed = "allowed" in found ? found.allowed : [];
      if (!allowed.length) throw new AppError("Not found.", 404);
      return json({ error: "Method not allowed." }, 405, {
        Allow: allowed.join(", "),
      });
    }
    if (!route.key) return json(await route.run());
    const userId = await keyHolder(request.headers);
    if (!userId)
      return json({ error: "A valid API key is required." }, 401, {
        "WWW-Authenticate": "Bearer",
      });
    limitRequest(userId, route.limit);
    const user = await member(userId);
    const query = new URL(request.url).searchParams;
    if (holdsNul([...query])) throw new AppError("Invalid request.");
    const result = await route.run({
      userId,
      user,
      path: "path" in found ? found.path : {},
      query,
      body: route.body ? await jsonBody(request, { optional: true }) : {},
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
    if (route.status === 204)
      return new Response(null, { status: 204, headers });
    return json(result, route.status);
  } catch (error) {
    if (error instanceof AppError)
      return json(
        { error: error.message, ...(error.code && { code: error.code }) },
        error.status,
        error instanceof RequestLimited
          ? { "Retry-After": String(error.wait) }
          : undefined,
      );
    // Only a declared route is named, never the requested path.
    if (!clientClosed(request, error))
      logFailure(
        "request failed",
        {
          route: route?.path,
          method: request.method,
          status: 500,
        },
        error,
      );
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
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

// Every method goes through the same rules: Next.js would answer one the
// route doesn't export itself, without them (issue #917).
const handler = apiRoute(answer, { appClients: false });
export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
