// Universal links open these paths in the iPhone app when it is installed:
// docs/ios-app.md#universal-links-for-member-routes-and-invitations--2026-10-13
// Apple applies the first matching component, so exclusions come first. Only
// the Release app is listed; Screenr Dev uses its screenr-dev:// scheme.
const releaseApp = "34TKMKM889.com.artisanalsoftware.Screenr";
const excluded = [
  "/api/*",
  "/credits",
  "/terms",
  "/privacy",
  "/support",
  "/docs/*",
  // The browser's step from /join to the App Store, which the app can't read.
  "/join/*/install",
];
// Member routes, as src/member-routes.ts parses them, and invitations. Title
// permalinks are title paths with query parameters, which match too.
const claimed = [
  "/search",
  "/titles/*",
  "/filmography/*",
  "/people",
  "/people/*",
  "/invites",
  "/account",
  "/watch-together",
  "/conversations/*",
  "/join/*",
];

export function GET() {
  return Response.json({
    applinks: {
      details: [
        {
          appIDs: [releaseApp],
          components: [
            ...excluded.map((path) => ({ "/": path, exclude: true })),
            // The friends feed's permalinks name their post in a query. `/`
            // without one is the landing page, which stays in the browser.
            { "/": "/", "?": { item: "?*" } },
            ...claimed.map((path) => ({ "/": path })),
          ],
        },
      ],
    },
    // Web credentials let the invitation pickup's web authentication session
    // end at an https callback here, which iOS hands only to this app:
    // docs/data-and-access.md#invitation-pickup
    webcredentials: { apps: [releaseApp] },
  });
}
