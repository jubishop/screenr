import { test } from "node:test";
import assert from "node:assert/strict";
import { siteHeaders } from "../../src/web/headers";

const headers = (path: string) =>
  siteHeaders(new URL(`https://screenr.club${path}`));

test("every answer carries the policy that forbids scripts", () => {
  for (const path of ["/", "/privacy", "/people/alice", "/api/health"])
    assert.equal(
      headers(path)["Content-Security-Policy"],
      [
        "default-src 'self'",
        "script-src 'none'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "),
      path,
    );
});

// Search engines read the header on every response, API answers included
// (docs/website.md#search-engines).
test("only the landing and documentation pages may be indexed", () => {
  for (const path of [
    "/",
    "/?utm_source=guide",
    "/privacy",
    "/terms",
    "/support",
    "/credits",
    "/docs/api",
    "/docs/recommendations",
  ])
    assert.equal(headers(path)["X-Robots-Tag"], undefined, path);
  for (const path of [
    "/?item=post",
    `/join/${"a".repeat(43)}`,
    "/people/alice",
    "/privacy/more",
    "/login",
    "/api/v1/openapi.json",
  ])
    assert.equal(
      headers(path)["X-Robots-Tag"],
      "noindex, nofollow, noarchive",
      path,
    );
});
