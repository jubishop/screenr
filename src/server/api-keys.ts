import { createHash, randomBytes } from "node:crypto";
import { freshSignInSeconds } from "./account-deletion";
import { seededDemoAddress } from "./auth";
import { AppError, db, transaction } from "./db";
import { queueNotice } from "./email";
import { signInAgainCode } from "../shared";

// Each member's one personal API key for the member API at /api/v1
// (docs/data-and-access.md#api-keys, docs/member-api.md). A key is a fixed
// prefix and 32 random bytes in base64url. The server stores only its
// SHA-256 hash, which requests look it up by, and its first characters for
// Settings; the key is random, so a slow password hash would add nothing.

const prefix = "screenr_";
const keyFormat = /^screenr_[A-Za-z0-9_-]{43}$/;
// The prefix and six characters of the random part.
const startLength = prefix.length + 6;
// Writing when the key was last used at most this often spares a write on
// every request.
const lastUsedStep = "1 minute";
// Each new key emails the member, so a member makes at most this many keys
// a day, which keeps them from using up the shared Resend allowance that
// sign-in codes need.
export const dailyKeyLimit = 10;

// The key's random bytes. The iPhone fixtures replace them for a known key.
export const keySource = { bytes: () => randomBytes(32) };

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

// What Settings shows of a member's key.
export type ApiKey = {
  start: string;
  createdAt: string;
  lastUsedAt: string | null;
};
type Row = { start: string; created_at: Date; last_used_at: Date | null };
const shown = (row: Row): ApiKey => ({
  start: row.start,
  createdAt: row.created_at.toISOString(),
  lastUsedAt: row.last_used_at?.toISOString() ?? null,
});

export async function apiKey(userId: string): Promise<ApiKey | null> {
  const { rows } = await db.query<Row>(
    "SELECT start,created_at,last_used_at FROM api_key WHERE user_id=$1",
    [userId],
  );
  return rows[0] ? shown(rows[0]) : null;
}

// Makes the member's key, or rotates it, which ends the old key at once.
// It needs a session from a sign-in in the last ten minutes, as account
// deletion does, and emails the member about the new key. A member at the
// daily limit is refused before being asked to sign in again. The full key is
// in this answer alone. The domain lock orders it with suspension and account
// deletion, so neither can commit between the session check and the key.
export async function createApiKey(userId: string, sessionId: string) {
  const key = prefix + keySource.bytes().toString("base64url");
  const start = key.slice(0, startLength);
  return transaction(async (client) => {
    // A notice stays, sent or not, until it expires a day after it was
    // queued, so the unexpired ones are the day's new keys.
    const { made } = (
      await client.query<{ made: number }>(
        "SELECT count(*)::int AS made FROM email_job WHERE notice_recipient=$1 AND expires_at>now()",
        [userId],
      )
    ).rows[0];
    if (made >= dailyKeyLimit)
      throw new AppError(
        "You’ve made a lot of API keys today. Please try again tomorrow.",
        429,
      );
    const { rows } = await client.query<{ email: string }>(
      `SELECT u.email FROM "user" u JOIN session s ON s."userId"=u.id
      WHERE u.id=$1 AND s.id=$2 AND s."createdAt">now()-make_interval(secs=>$3)`,
      [userId, sessionId, freshSignInSeconds],
    );
    if (!rows[0])
      throw new AppError(
        "To make an API key, confirm it’s you again with a new sign-in.",
        403,
        signInAgainCode,
      );
    const saved = await client.query<Row>(
      `INSERT INTO api_key(user_id,hash,start) VALUES($1,$2,$3)
      ON CONFLICT (user_id) DO UPDATE SET hash=excluded.hash,
        start=excluded.start,created_at=now(),last_used_at=NULL
      RETURNING start,created_at,last_used_at`,
      [userId, hash(key), start],
    );
    const { email } = rows[0];
    if (!seededDemoAddress(email))
      await queueNotice(client, userId, {
        to: email,
        subject: "A new Screenr API key was made",
        text: `A new API key starting with ${start} was just made for your Screenr account. It can read and change your Screenr data. If you didn’t make it, revoke it in Account on the Screenr website or in Settings in the Screenr iPhone app.`,
      });
    return { key, apiKey: shown(saved.rows[0]) };
  });
}

// Ends the member's key at once. It needs no recent sign-in.
export async function revokeApiKey(userId: string) {
  await db.query("DELETE FROM api_key WHERE user_id=$1", [userId]);
}

// The member whose key an /api/v1 request's `Authorization: Bearer <key>`
// carries, or null for a missing, malformed, revoked, or rotated-out key.
// Cookies and the apps' session tokens never sign in here. Using the key
// records when it was last used, at most once a minute.
export async function keyHolder(headers: Headers) {
  const [scheme, key, ...rest] = (headers.get("authorization") ?? "").split(
    " ",
  );
  if (
    scheme?.toLowerCase() !== "bearer" ||
    rest.length ||
    !keyFormat.test(key ?? "")
  )
    return null;
  const digest = hash(key);
  const { rows } = await db.query<{ user_id: string; stale: boolean }>(
    `SELECT user_id,last_used_at IS NULL
      OR last_used_at<=now()-interval '${lastUsedStep}' AS stale
    FROM api_key WHERE hash=$1`,
    [digest],
  );
  if (!rows[0]) return null;
  if (rows[0].stale)
    await db.query(
      `UPDATE api_key SET last_used_at=now() WHERE hash=$1
      AND (last_used_at IS NULL OR last_used_at<=now()-interval '${lastUsedStep}')`,
      [digest],
    );
  return rows[0].user_id;
}
