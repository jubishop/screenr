import { keyHolder } from "../../../../server/api-keys";
import { apiRoute } from "../../../../server/api-route";
import { findV1Route } from "../../../../server/api-v1";
import { AppError } from "../../../../server/db";
import { clientClosed, logFailure } from "../../../../server/log";
import { member } from "../../../../server/profiles";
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
//    completed profile (403), as the apps' actions do.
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
  const found = findV1Route(segments, request.method);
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
    const result = await route.run({
      userId,
      user,
      path: "path" in found ? found.path : {},
      query: new URL(request.url).searchParams,
    });
    // An image route answers with the image itself.
    if (result instanceof Response) {
      for (const [name, value] of Object.entries(headers))
        result.headers.set(name, value);
      return result;
    }
    return json(result);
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
export const GET = apiRoute(handle, { appClients: false });
export const POST = apiRoute(handle, { appClients: false });
