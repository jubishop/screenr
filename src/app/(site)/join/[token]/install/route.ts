import { appStoreURL } from "../../../../../app-store";
import {
  invitationAvailable,
  saveInvitation,
} from "../../../../../server/invitation-pickup";

// Where /join sends an iPhone: a page can't set the cookie that saves the
// invitation for the app to pick up after the install.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const headers = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
  if (!(await invitationAvailable(token)))
    return new Response(null, {
      status: 307,
      headers: { ...headers, Location: `/join/${encodeURIComponent(token)}` },
    });
  return new Response(null, {
    status: 307,
    headers: {
      ...headers,
      Location: appStoreURL,
      "Set-Cookie": saveInvitation(token),
    },
  });
}
