import type { NextConfig } from "next";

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
const permissionsPolicy = denied.map((feature) => `${feature}=()`).join(", ");

const config: NextConfig = {
  output: "standalone",
  agentRules: false,
  // Agent-run builds don't stop on Next advisories; Dependabot reports them:
  // docs/development-workflow.md#dependency-updates
  experimental: {
    agentUpgrade: false,
    // The pages have two root layouts, so the 404 page has a file of its own.
    globalNotFound: true,
  },
  poweredByHeader: false,
  // Production listens on 127.0.0.1, which Next otherwise changes to localhost
  // in the URL that src/proxy.ts gets. The member link rewrite then looks like
  // another site's, so Next requests it over the HTTPS that Caddy reports,
  // which its own port doesn't speak, and answers 500.
  skipProxyUrlNormalize: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          // One year, without the browser preload list. Cloudflare adds none.
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          { key: "Permissions-Policy", value: permissionsPolicy },
        ],
      },
    ];
  },
  // Some clients request Apple's conventional icon paths without reading the
  // page. Serve the app/apple-icon.png image there too.
  async rewrites() {
    return ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"].map(
      (source) => ({ source, destination: "/apple-icon.png" }),
    );
  },
};
export default config;
