import { bearerRequest, requestSession } from "../../../../server/auth";
import { findAction } from "../../../../server/actions";
import {
  apiRoute,
  asksForTerms,
  requestClient,
} from "../../../../server/api-route";
import { AppError, holdsNul } from "../../../../server/db";
import { clientClosed, logFailure } from "../../../../server/log";
import { member } from "../../../../server/profiles";
import { RequestLimited, requestWait } from "../../../../server/request-limits";
import { readVersion } from "../../../../server/screens";
import { requireAgreement } from "../../../../server/terms";
import {
  changeMark,
  rememberedVersion,
  rememberVersion,
} from "../../../../server/screen-versions";
import { recordActiveDay } from "../../../../server/usage";

// Responses depend on the session, and no cache may store them.
const headers = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie, Authorization",
};
const json = (data: unknown, status = 200, extra?: HeadersInit) =>
  Response.json(data, { status, headers: { ...headers, ...extra } });
// A successful read carries its version. A request whose If-None-Match lists
// it, compared weakly, gets 304 without a body.
const holds = (request: Request, version: string) =>
  (request.headers.get("If-None-Match")?.split(",") ?? []).some(
    (tag) => tag.trim().replace(/^W\//, "") === version.slice(2),
  );
const notModified = (version: string) =>
  new Response(null, { status: 304, headers: { ...headers, ETag: version } });
function versioned(request: Request, body: string, version: string) {
  if (holds(request, version)) return notModified(version);
  return new Response(body, {
    headers: { ...headers, ETag: version, "Content-Type": "application/json" },
  });
}
async function read(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new AppError("A request body is required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new AppError("Request too large.", 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
// A body or query that carries U+0000 is refused (holdsNul).
async function body(request: Request) {
  const bytes = await read(request, 16_000);
  try {
    const parsed = JSON.parse(bytes.toString());
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      holdsNul(parsed)
    )
      throw new Error("Expected an object without U+0000");
    return parsed as Record<string, unknown>;
  } catch {
    throw new AppError("Invalid request.");
  }
}
function readQuery(request: Request) {
  const params = new URL(request.url).searchParams;
  if (holdsNul([...params])) throw new AppError("Invalid request.");
  return params;
}
async function handle(
  request: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  const { action: name } = await params;
  const action = findAction(name, request.method);
  try {
    // A browser never adds a bearer token on its own, so only cookie
    // requests need the Origin check against cross-site forgery.
    if (
      request.method === "POST" &&
      !bearerRequest(request.headers) &&
      request.headers.get("origin") !==
        new URL(process.env.BETTER_AUTH_URL!).origin
    )
      throw new AppError("Invalid request origin.", 403);
    const session = await requestSession(request.headers);
    if (!session) throw new AppError("Sign in to continue.", 401);
    // Before the work a flood would repeat: the terms, profile, and usage
    // reads and writes, and the action itself.
    const wait = requestWait(session.user.id, name, request.method);
    if (wait) throw new RequestLimited(wait);
    const context = {
      userId: session.user.id,
      sessionId: session.session.id,
      headers: request.headers,
    };
    const client = requestClient(request.headers);
    const terms = asksForTerms(request.headers);
    const query = readQuery(request);
    if (action && !action.profile) {
      if (action.terms && terms) await requireAgreement(context.userId);
      if (action.method === "GET")
        return json((await action.respond(query, context)) ?? { ok: true });
      if (action.usage) await recordActiveDay(context.userId, client);
      const input = action.upload
        ? { upload: await read(request, action.upload) }
        : await body(request);
      return json((await action.respond(input, context)) ?? { ok: true });
    }
    // A read that changes only with the database reads the change mark
    // before anything it sends, the reader's own profile included.
    const key =
      action?.method === "GET" && action.profile
        ? action.remembers?.(query, context.userId)
        : undefined;
    const remembered = key && { key, mark: await changeMark() };
    const user = await member(context.userId, terms);
    if (!action) throw new AppError("Action not found.", 404);
    // A visit records the day before the read, so an unchanged screen's 304
    // records it too.
    if (
      action.usage ||
      (action.method === "GET" &&
        action.visits &&
        request.headers.get("Screenr-Visit") === "1")
    )
      await recordActiveDay(context.userId, client);
    if (action.method === "GET") {
      const unchanged = remembered && rememberedVersion(remembered);
      if (unchanged && holds(request, unchanged)) return notModified(unchanged);
      const result = await action.respond(query, { ...context, user });
      const body = JSON.stringify(result ?? { ok: true });
      const version = readVersion(body);
      if (remembered) rememberVersion(remembered, version);
      return versioned(request, body, version);
    }
    const result = await action.respond(await body(request), {
      ...context,
      user,
    });
    return json(result ?? { ok: true });
  } catch (error) {
    // A refused request, here or in a title page's first fetch, says when
    // its bucket has a token.
    if (error instanceof AppError)
      return json(
        { error: error.message, ...(error.code && { code: error.code }) },
        error.status,
        error instanceof RequestLimited
          ? { "Retry-After": String(error.wait) }
          : undefined,
      );
    // The path segment is client input; only a known action is named.
    if (!clientClosed(request, error))
      logFailure(
        "request failed",
        { action: action && name, method: request.method, status: 500 },
        error,
      );
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
export const GET = apiRoute(handle);
export const POST = apiRoute(handle);
