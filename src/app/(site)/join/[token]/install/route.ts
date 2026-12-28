import { NextResponse } from "next/server";
import { appStoreURL } from "../../../../../app-store";
import {
  invitationAvailable,
  invitationCookie,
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
    return new NextResponse(null, {
      status: 307,
      headers: { ...headers, Location: `/join/${encodeURIComponent(token)}` },
    });
  const response = NextResponse.redirect(appStoreURL, { headers });
  response.cookies.set(invitationCookie, token, {
    httpOnly: true,
    secure: process.env.BETTER_AUTH_URL!.startsWith("https:"),
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 86400,
  });
  return response;
}
