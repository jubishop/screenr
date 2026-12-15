import { APIError } from "better-auth/api";
import { post, sealToken } from "./apple";
import { logFailure } from "./log";

// The Sign in with Apple exchange that stores the refresh token account
// deletion revokes (see apple.ts). It answers with Better Auth's errors, so
// it stays out of apple.ts: the worker, which revokes tokens when it erases
// unfinished signups, would otherwise load Better Auth, about 13 MB of heap
// (docs/deployment.md#worker-memory-headroom).

const claims = (jwt: unknown): { sub?: unknown; aud?: unknown } => {
  try {
    return JSON.parse(
      Buffer.from(String(jwt).split(".")[1] ?? "", "base64url").toString(),
    );
  } catch {
    return {};
  }
};

const notConfirmed = () =>
  new APIError("UNAUTHORIZED", {
    message: "Apple did not confirm this sign-in. Try again.",
  });
const unavailable = () =>
  new APIError("SERVICE_UNAVAILABLE", {
    message: "Sign in with Apple is unavailable right now. Try again later.",
  });

// Exchanges a sign-in's authorization code for a refresh token and returns
// it sealed for the Apple account row's refreshToken column, together with
// the app it was issued to. `idToken` must already be verified; its subject
// and audience bind the code to the same person and app.
export async function sealAppleRefreshToken(idToken: unknown, code: unknown) {
  if (typeof code !== "string" || !code)
    throw new APIError("BAD_REQUEST", {
      message: "Sign in with Apple needs its authorization code.",
    });
  const { sub, aud } = claims(idToken);
  if (typeof sub !== "string" || typeof aud !== "string") throw notConfirmed();
  let response: Response;
  let body: { refresh_token?: unknown; id_token?: unknown; error?: unknown };
  try {
    response = await post("/auth/token", aud, {
      code,
      grant_type: "authorization_code",
    });
    body = await response.json().catch(() => ({}));
  } catch (error) {
    logFailure("apple_token_failed", {}, error);
    throw unavailable();
  }
  // An expired, reused, or unknown code. Anything else means Apple or
  // Screenr's key is failing, which every sign-in would hit.
  if (response.status === 400 && body.error === "invalid_grant")
    throw notConfirmed();
  if (!response.ok) {
    logFailure("apple_token_failed", {
      status: response.status,
      reason:
        typeof body.error === "string" && /^\w{1,64}$/.test(body.error)
          ? body.error
          : undefined,
    });
    throw unavailable();
  }
  // This ID token comes straight from Apple over TLS, in answer to a request
  // authenticated with Screenr's key, so its subject needs no signature check.
  if (
    typeof body.refresh_token !== "string" ||
    claims(body.id_token).sub !== sub
  )
    throw notConfirmed();
  return sealToken({ clientId: aud, refreshToken: body.refresh_token });
}
