import type { Child } from "./html";
import type { Metadata } from "../app/head";
import { DocumentLayout } from "../app/(documents)/layout";
import * as credits from "../app/(documents)/credits/page";
import * as apiDocs from "../app/(documents)/docs/api/page";
import * as recommendations from "../app/(documents)/docs/recommendations/page";
import * as privacy from "../app/(documents)/privacy/page";
import * as support from "../app/(documents)/support/page";
import * as terms from "../app/(documents)/terms/page";
import { SitePage } from "../app/(site)/layout";
import Join from "../app/(site)/join/[token]/page";
import * as install from "../app/(site)/join/[token]/install/route";
import MemberLink from "../app/(site)/member-link/page";
import Landing from "../app/(site)/page";
import * as appSiteAssociation from "../app/.well-known/apple-app-site-association/route";
import * as authentication from "../app/api/auth/[...all]/route";
import * as health from "../app/api/health/route";
import * as invitationPickupDone from "../app/api/invitation-pickup/done/route";
import * as invitationPickup from "../app/api/invitation-pickup/route";
import * as photos from "../app/api/photos/[user]/[version]/route";
import * as actions from "../app/api/screenr/[action]/route";
import * as memberApi from "../app/api/v1/[[...path]]/route";
import { fileHandler } from "./files";
import { isMemberLink } from "./headers";
import { jsx, type Html } from "./html";

type Params = Record<string, string | string[] | undefined>;
// Each handler names the parameters of its own pattern.
type Handler = (
  request: Request,
  context: { params: Promise<any> },
) => Response | Promise<Response>;
/** What answers each method of an address, as a route.ts file exports it. */
export type Route = Partial<
  Record<
    "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS",
    Handler
  >
>;
/** The routes by pattern, which failure lines name. */
export type Routes = Record<string, Route>;

/** The answer that shows a whole page. */
export const pageResponse = (page: Html, status = 200) =>
  new Response(`<!DOCTYPE html>${page}`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control":
        "private, no-cache, no-store, max-age=0, must-revalidate",
    },
  });

const sitePage = (children: Child) => pageResponse(jsx(SitePage, { children }));
// The documentation is the same in every answer, so it renders once, when the
// server starts.
function documentation(page: {
  metadata: Metadata;
  default: () => Html;
}): Route {
  const html = jsx(DocumentLayout, {
    ...page.metadata,
    children: page.default(),
  });
  return { GET: () => pageResponse(html) };
}

// Every address but those of the files in public/. The files in src/app are
// at the paths their patterns name: `[name]` is one segment, `[...name]` is one
// or more, and `[[...name]]` is any number.
export const routes: Routes = {
  "/": { GET: () => sitePage(Landing()) },
  "/member-link": { GET: () => sitePage(MemberLink()) },
  "/join/[token]": {
    async GET(request, context) {
      const answer = await Join(request, context);
      return answer instanceof Response ? answer : sitePage(answer);
    },
  },
  "/join/[token]/install": install,
  "/privacy": documentation(privacy),
  "/terms": documentation(terms),
  "/support": documentation(support),
  "/credits": documentation(credits),
  "/docs/api": documentation(apiDocs),
  "/docs/recommendations": documentation(recommendations),
  "/.well-known/apple-app-site-association": appSiteAssociation,
  "/api/auth/[...all]": authentication,
  "/api/health": health,
  "/api/invitation-pickup": invitationPickup,
  "/api/invitation-pickup/done": invitationPickupDone,
  "/api/photos/[user]/[version]": photos,
  "/api/screenr/[action]": actions,
  "/api/v1/[[...path]]": memberApi,
};

/** The pattern, its route, and its parameters for an address, if any. */
export function findRoute(
  routes: Routes,
  address: URL,
): { pattern: string; route: Route; params: Params } | undefined {
  const { pathname } = address;
  const file = fileHandler(pathname);
  if (file) return { pattern: pathname, route: { GET: file }, params: {} };
  // Every member link gets the one page.
  const path = isMemberLink(address) ? "/member-link" : pathname;
  let segments: string[];
  try {
    segments = path.split("/").slice(1).map(decodeURIComponent);
  } catch {
    // Text that doesn't decode, such as `%zz`, names nothing.
    return;
  }
  for (const [pattern, route] of Object.entries(routes)) {
    const params = match(pattern.split("/").slice(1), segments);
    if (params) return { pattern, route, params };
  }
}

function match(pattern: string[], segments: string[]) {
  const params: Params = {};
  for (const [index, part] of pattern.entries()) {
    const [, optional, rest, name] =
      /^\[(\[)?(\.\.\.)?(\w+)\]?\]$/.exec(part) ?? [];
    if (rest) {
      const found = segments.slice(index);
      if (!found.length && !optional) return;
      params[name] = found.length ? found : undefined;
      return params;
    }
    if (index >= segments.length) return;
    if (name) params[name] = segments[index];
    else if (part !== segments[index]) return;
  }
  return segments.length === pattern.length ? params : undefined;
}
