import {
  invitationFormat,
  pickupCallbackPath,
  savedInvitation,
  saveInvitation,
} from "../../../server/invitation-pickup";

// The iPhone app's web authentication session opens this page to pick up the
// invitation that /join saved in Safari before it sent the person to install
// the app (docs/data-and-access.md#invitation-pickup). It redirects to the
// callback with the token, or without one when Safari saved none. The session
// hands the callback to the app without loading it, and only an app this
// domain lists for its web credentials can receive it. The cookie goes, so the
// invitation is picked up once.
export function GET(request: Request) {
  const callback = new URL(pickupCallbackPath, process.env.BETTER_AUTH_URL!);
  const saved = savedInvitation(request.headers);
  if (saved && invitationFormat.test(saved))
    callback.searchParams.set("token", saved);
  return new Response(null, {
    status: 307,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      Location: callback.href,
      ...(saved !== undefined && { "Set-Cookie": saveInvitation() }),
    },
  });
}
