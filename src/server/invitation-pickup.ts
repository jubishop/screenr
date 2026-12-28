import { activeInvitation, invitationHash } from "./invitations";

// Invitation links install the app on iPhone
// (docs/ios-app.md#invitation-links-install-the-app-on-iphone--2026-11-07).
// On an iPhone without Screenr, /join saves the invitation in the
// `screenr-invite` cookie and goes to the App Store. After the install the app
// picks the invitation up from Safari: its web authentication session shares
// Safari's persistent cookies, opens `pickupPath`, and ends at
// `pickupCallbackPath`, which iOS hands only to an app this domain lists for
// its web credentials.
export const pickupPath = "/api/invitation-pickup";
export const pickupCallbackPath = "/api/invitation-pickup/done";

// Every invitation token is 32 random bytes in base64url.
export const invitationFormat = /^[a-zA-Z0-9_-]{43}$/;

/** The invitation a request's cookies save, if any. */
export const savedInvitation = (headers: Headers) =>
  /(?:^|;\s*)screenr-invite=([^;]*)/.exec(headers.get("cookie") ?? "")?.[1];

/** The Set-Cookie header that saves an invitation, or clears it with none. */
export const saveInvitation = (token?: string) =>
  [
    `screenr-invite=${token ?? ""}`,
    "Path=/",
    `Max-Age=${token ? 30 * 86400 : 0}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(process.env.BETTER_AUTH_URL!.startsWith("https:") ? ["Secure"] : []),
  ].join("; ");

/** Whether someone can still join with the invitation. */
export const invitationAvailable = async (token: string) =>
  invitationFormat.test(token) &&
  !!(await activeInvitation(invitationHash(token)));

// iPhone browsers name it in their User-Agent; an iPad's Safari presents
// itself as a Mac.
export const iphoneBrowser = (headers: Headers) =>
  /\biPhone\b/.test(headers.get("user-agent") ?? "");
