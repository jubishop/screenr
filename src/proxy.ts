import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { parseMemberRoute } from "./member-routes";

// The enforced policy from docs/deployment.md#provisioning. Next reads the
// nonce from the request's policy and adds it to the scripts it renders, so
// every page must render per request (see the layouts in src/app).
function contentSecurityPolicy(nonce: string) {
  // React's development builds use eval for error stacks; production never does.
  const evaluation =
    process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${evaluation}`,
    // Next's own error page styles itself inline.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

// The pages that search engines may index: the landing page and the
// documentation. Everything else, from invitations and member links to API
// responses, stays out of them (docs/website.md#search-engines).
const indexed = new Set([
  "/",
  "/privacy",
  "/terms",
  "/support",
  "/credits",
  "/docs/api",
  "/docs/recommendations",
]);

export function proxy(request: NextRequest) {
  const policy = contentSecurityPolicy(randomBytes(16).toString("base64"));
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const { pathname, search } = request.nextUrl;
  // Every member link opens in the app, or gets one page that says so. `/` is
  // one only with the post it links to; without it, it's the landing page.
  const route = parseMemberRoute(pathname + search);
  const memberLink =
    route.kind === "feed" ? !!route.item : route.kind !== "not-found";
  const response = memberLink
    ? NextResponse.rewrite(new URL("/member-link", request.url), {
        request: { headers },
      })
    : NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  if (memberLink || !indexed.has(pathname))
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return response;
}

// Build assets never render a document.
export const config = {
  matcher: "/((?!_next/static/).*)",
};
