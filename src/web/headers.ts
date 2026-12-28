import { parseMemberRoute } from "../member-routes";

// Deny browser features Screenr does not use: docs/deployment.md#provisioning
// Unlisted features, such as the clipboard and sharing, keep browser defaults.
// Only list features every supported browser build recognizes: Linux Chromium
// reports `bluetooth` as an unrecognized feature, and Chromium 159 reports
// `browsing-topics`, so both are left out.
const denied = [
  "accelerometer",
  "autoplay",
  "camera",
  "display-capture",
  "encrypted-media",
  "fullscreen",
  "gamepad",
  "geolocation",
  "gyroscope",
  "hid",
  "identity-credentials-get",
  "idle-detection",
  "local-fonts",
  "magnetometer",
  "microphone",
  "midi",
  "otp-credentials",
  "payment",
  "picture-in-picture",
  "publickey-credentials-get",
  "screen-wake-lock",
  "serial",
  "usb",
  "window-management",
  "xr-spatial-tracking",
];

const contentSecurityPolicy = [
  "default-src 'self'",
  // The pages have no scripts.
  "script-src 'none'",
  // TMDB's logo, public/tmdb.svg, styles itself inline.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const always = {
  "Content-Security-Policy": contentSecurityPolicy,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  // One year, without the browser preload list. Cloudflare adds none.
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": denied.map((feature) => `${feature}=()`).join(", "),
};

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

type Address = Pick<URL, "pathname" | "search">;

// Every member link opens in the app, or gets one page that says so. `/` is
// one only with the post it links to; without it, it's the landing page.
export function isMemberLink({ pathname, search }: Address) {
  const route = parseMemberRoute(pathname + search);
  return route.kind === "feed" ? !!route.item : route.kind !== "not-found";
}

/** The headers that every answer to a request for the address carries. */
export function siteHeaders(address: Address): Record<string, string> {
  if (indexed.has(address.pathname) && !isMemberLink(address)) return always;
  return { ...always, "X-Robots-Tag": "noindex, nofollow, noarchive" };
}
