import { AppError } from "./db";

// Per-member request limits, so one member, or a stolen session, can't take
// the domain lock, TMDB quota, or the server process's memory from everyone else
// (docs/data-and-access.md#request-limits, issues #588 and #829).
// Each limit is a token bucket: a member starts with `burst` requests and
// regains one every `every` milliseconds, up to `burst`. Every POST to
// /api/screenr draws on the writes bucket; `search` and `resolve-title` reads
// draw on their own, and `seasons` and `episodes` reads share one apart from
// `search`, so the discussion composer's pickers and type-ahead never
// compete. A title page draws on `new-title` only when it would fetch a
// title never stored, and a person's page only for a person never stored
// (screens.ts).
// The iPhone app searches as the member types, so `search` covers a
// 25-character title typed at 2 characters a second (issue #825).
// A member API request with their key draws on the same buckets as their
// sessions, and a read that no bucket covers draws on `key-reads`, so a
// script that loops can't flood the database (issue #900). key-limits.ts
// adds hard limits for keys alone. The API reference at /docs/api shows each
// route's limit from this table.
type Limit = { burst: number; every: number };
export const limits = {
  writes: { burst: 30, every: 1000 },
  search: { burst: 20, every: 1000 },
  "resolve-title": { burst: 3, every: 6000 },
  seasons: { burst: 10, every: 2000 },
  "new-title": { burst: 10, every: 2000 },
  "key-reads": { burst: 60, every: 1000 },
} satisfies Record<string, Limit>;
export type LimitName = keyof typeof limits;

const limited = (action: string, method: string): LimitName | undefined =>
  method === "POST"
    ? "writes"
    : action === "search" || action === "resolve-title"
      ? action
      : action === "seasons" || action === "episodes"
        ? "seasons"
        : undefined;

// The production build copies this module into each server bundle that
// imports it, so the process keeps one map for them all, as log.ts does; a
// restart forgets it. A bucket holds its tokens as of `at`, a Date.now().
type Bucket = { limit: Limit; tokens: number; at: number };
const shared = globalThis as unknown as {
  screenrRequestBuckets?: Map<string, Bucket>;
};
const buckets = (shared.screenrRequestBuckets ??= new Map<string, Bucket>());
// Past this many buckets, those full again are dropped, since a missing
// bucket counts as full.
const kept = 1000;

// A clock that steps back refills nothing until it moves forward again.
const tokensAt = ({ limit, tokens, at }: Bucket, now: number) =>
  Math.min(limit.burst, tokens + Math.max(0, now - at) / limit.every);

// Takes a token from the member's bucket, or, when it is empty, returns the
// whole seconds until it has one, for Retry-After.
function take(userId: string, name: LimitName) {
  const limit = limits[name];
  const now = Date.now();
  const key = `${name}\n${userId}`;
  const bucket = buckets.get(key);
  const tokens = bucket ? tokensAt(bucket, now) : limit.burst;
  const allowed = tokens >= 1;
  buckets.set(key, { limit, tokens: allowed ? tokens - 1 : tokens, at: now });
  if (buckets.size > kept)
    for (const [key, bucket] of buckets)
      if (tokensAt(bucket, now) >= bucket.limit.burst) buckets.delete(key);
  if (!allowed) return Math.ceil(((1 - tokens) * limit.every) / 1000);
}

// A request its bucket, an API key's limit (key-limits.ts), or the day's
// reports (reports.ts) refused, which the route answers with 429 and
// Retry-After: `wait`, the whole seconds until a request can pass.
export class RequestLimited extends AppError {
  constructor(
    readonly wait: number,
    message = "Too many tries. Wait a moment, then try again.",
    code?: string,
  ) {
    super(message, 429, code);
  }
}

// Takes a token for the member's API request when its action has a limit,
// or returns the seconds to wait.
export function requestWait(userId: string, action: string, method: string) {
  const name = limited(action, method);
  if (name) return take(userId, name);
}

// Takes a token from the member's bucket `name`, for a member API request, or
// throws RequestLimited.
export function limitRequest(userId: string, name: LimitName) {
  const wait = take(userId, name);
  if (wait) throw new RequestLimited(wait);
}

// Takes a token for the member's page of a title or person never stored,
// before it sends the page's TMDB requests, or throws RequestLimited.
export function limitNewTitle(userId: string) {
  limitRequest(userId, "new-title");
}

// Refills every bucket, for tests that send one member's requests past a
// burst to check something else.
export function refillRequestLimits() {
  buckets.clear();
}
