// Per-member request limits on /api/screenr, so one member, or a stolen
// session, can't take the domain lock, TMDB quota, or the web process's memory
// from everyone else (docs/data-and-access.md#request-limits, issue #588).
// Each limit is a token bucket: a member starts with `burst` requests and
// regains one every `every` milliseconds, up to `burst`. Every POST draws on
// the writes bucket; `search` and `resolve-title` reads draw on their own.
// The iPhone app searches as the member types, so `search` covers a
// 25-character title typed at 2 characters a second (issue #825).
type Limit = { burst: number; every: number };
const limits = {
  writes: { burst: 30, every: 1000 },
  search: { burst: 20, every: 1000 },
  "resolve-title": { burst: 3, every: 6000 },
} satisfies Record<string, Limit>;

const limited = (action: string, method: string) =>
  method === "POST"
    ? "writes"
    : action === "search" || action === "resolve-title"
      ? action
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

// Takes a token for the member's request, or, when the bucket is empty,
// returns the whole seconds until it has one, for Retry-After.
export function requestWait(userId: string, action: string, method: string) {
  const name = limited(action, method);
  if (!name) return;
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

// Refills every bucket, for tests that send one member's requests past a
// burst to check something else.
export function refillRequestLimits() {
  buckets.clear();
}
