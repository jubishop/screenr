import type { PoolClient } from "pg";
import { applePrivateKey, signAppleJWT } from "./apple-jwt";
import { db } from "./db";
import { logFailure } from "./log";
import { seal, unseal } from "./sealing";

// Sign in with Apple for the iPhone app: docs/data-and-access.md#native-sign-in.
// Better Auth verifies Apple's ID token. Screenr exchanges the authorization
// code from the same sign-in for a refresh token (apple-sign-in.ts), so
// account deletion can revoke the person's authorization as Apple requires.

// The Release app and the Dev variant, whose Sign in with Apple is grouped
// with Release, so a person has the same Apple subject in both. Each app's
// tokens name its own bundle ID as their audience, and Apple's token and
// revoke endpoints take that bundle ID as the client ID.
export const appleBundleIds = [
  "com.artisanalsoftware.Screenr",
  "com.artisanalsoftware.Screenr.dev",
];

const apple = "https://appleid.apple.com";

function settings() {
  const {
    APPLE_TEAM_ID: teamId,
    APPLE_KEY_ID: keyId,
    APPLE_PRIVATE_KEY: privateKey,
  } = process.env;
  return teamId && keyId && privateKey ? { teamId, keyId, privateKey } : null;
}

// Without all three settings, as in development and CI, Screenr offers no
// Sign in with Apple.
export const appleConfigured = () => settings() !== null;

// Thrown for a request to Apple without the settings, which no retry fixes
// until they are restored.
export class AppleSettingsMissing extends Error {
  constructor() {
    super("Sign in with Apple is not configured.");
  }
}

// Apple's client secret is a short-lived JWT naming the app as its subject.
function clientSecret(clientId: string) {
  const configured = settings();
  if (!configured) throw new AppleSettingsMissing();
  const now = Math.floor(Date.now() / 1000);
  return signAppleJWT(
    applePrivateKey(configured.privateKey),
    configured.keyId,
    {
      iss: configured.teamId,
      iat: now,
      exp: now + 300,
      aud: apple,
      sub: clientId,
    },
  );
}

export function post(
  path: string,
  clientId: string,
  fields: Record<string, string>,
) {
  return fetch(`${apple}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret(clientId),
      ...fields,
    }),
    signal: AbortSignal.timeout(10_000),
  });
}

const sealPurpose = "screenr-apple-token";
type StoredToken = { clientId: string; refreshToken: string };
// Seals a refresh token, with the app it was issued to, for the Apple account
// row's refreshToken column.
export const sealToken = (stored: StoredToken) =>
  seal(sealPurpose, JSON.stringify(stored));
// Throws for a token sealed under an earlier BETTER_AUTH_SECRET.
const unsealToken = (sealed: string): StoredToken =>
  JSON.parse(unseal(sealPurpose, sealed));

// Revokes the person's Sign in with Apple tokens, which ends Screenr's
// authorization in their Apple ID settings. Account deletion calls this
// before deleting the user, whose account rows hold the tokens. It throws if
// Apple does not confirm, and keeps that token so a retry can revoke it.
// Without the settings, it throws AppleSettingsMissing. A token sealed under
// an earlier BETTER_AUTH_SECRET can never be read or revoked, so it is logged
// and skipped rather than blocking deletion.
export async function revokeAppleTokens(userId: string) {
  const { rows } = await db.query<{ id: string; refreshToken: string }>(
    `SELECT id, "refreshToken" FROM account
    WHERE "userId"=$1 AND "providerId"='apple' AND "refreshToken" IS NOT NULL`,
    [userId],
  );
  for (const row of rows) {
    let stored: StoredToken;
    try {
      stored = unsealToken(row.refreshToken);
    } catch (error) {
      logFailure("apple token unreadable", {}, error);
      continue;
    }
    const { clientId, refreshToken } = stored;
    const response = await post("/auth/revoke", clientId, {
      token: refreshToken,
      token_type_hint: "refresh_token",
    });
    if (!response.ok)
      throw new Error(
        `Apple did not revoke the Sign in with Apple token (HTTP ${response.status}).`,
      );
    // A sign-in during revocation may have stored a newer token; keep it
    // for appleTokenStored to find.
    await db.query(
      `UPDATE account SET "refreshToken"=NULL WHERE id=$1 AND "refreshToken"=$2`,
      [row.id, row.refreshToken],
    );
  }
}

// Whether the person still has an Apple token that revokeAppleTokens could
// read, such as one a sign-in stored after revocation began. Account deletion
// asks in its erase transaction. Until that transaction ends, the user row's
// lock holds back a new account row's foreign key check, and the Apple rows'
// locks hold back a sign-in storing a newer token, so none is stored unseen.
export async function appleTokenStored(client: PoolClient, userId: string) {
  await client.query('SELECT 1 FROM "user" WHERE id=$1 FOR UPDATE', [userId]);
  const { rows } = await client.query<{ refreshToken: string }>(
    `SELECT "refreshToken" FROM account
    WHERE "userId"=$1 AND "providerId"='apple' AND "refreshToken" IS NOT NULL
    FOR UPDATE`,
    [userId],
  );
  return rows.some(({ refreshToken }) => {
    try {
      unsealToken(refreshToken);
      return true;
    } catch {
      return false;
    }
  });
}
