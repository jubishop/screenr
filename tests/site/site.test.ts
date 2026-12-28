import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bearerFor,
  db,
  friend,
  person,
  useDatabase,
} from "../app/social-fixture";
import { origin, startSite } from "./server";
const { createInvitation, invitationHash } =
  await import("../../src/server/invitations");

// The production build's own answers for every page, link, and API that
// screenr.club keeps, and for those it no longer has. npm run test:site runs
// this after npm run build: docs/development-workflow.md#checks

let site: Awaited<ReturnType<typeof startSite>>;
useDatabase({
  setUp: async () => {
    site = await startSite();
  },
  cleanUp: async () => {
    const failures = site.failures();
    await site.stop();
    assert.deepEqual(failures, [], "The server printed failure lines.");
    assert.doesNotMatch(site.logs(), /metadataBase property/);
  },
});

const appStore = "https://apps.apple.com/app/id6822501070";
const guides = "https://artisanalsoftware.com/screenr/guides";
const agents = {
  iPhone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  // An iPad's Safari names a Mac.
  Mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  Android:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36",
  Windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  Facebook: "facebookexternalhit/1.1",
  Twitter: "Twitterbot/1.0",
};
const documents = {
  "/privacy": "Privacy policy",
  "/terms": "Terms of Use",
  "/support": "Support",
  "/credits": "Catalog credits",
  "/docs/api": "Screenr API",
  "/docs/recommendations": "Recommendations from your AI agent",
};
const hidden = "noindex, nofollow, noarchive";

const decoded = (text: string) =>
  text
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
// The words a reader sees, without scripts, styles, or tags.
const words = (html: string) =>
  decoded(
    html
      .replace(/<(script|style)\b.*?<\/\1>/gs, " ")
      .replace(/<!--.*?-->/gs, "")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
const body = (html: string) => /<body.*?>(.*)<\/body>/s.exec(html)![1];
const head = (html: string) => /<head>(.*?)<\/head>/s.exec(html)![1];
const heading = (html: string) =>
  words(/<h1\b[^>]*>(.*?)<\/h1>/s.exec(html)?.[1] ?? "");
const links = (html: string) =>
  [...html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].map((link) =>
    decoded(link[1]),
  );
function attribute(tag: string, name: string) {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value === undefined ? undefined : decoded(value);
}
function meta(html: string, name: string) {
  const tag = (html.match(/<meta\b[^>]*>/g) ?? []).find(
    (found) =>
      attribute(found, "property") === name ||
      attribute(found, "name") === name,
  );
  return tag && attribute(tag, "content");
}

// A page's text, once it answers 200 with HTML and sets no cookie.
async function page(path: string, headers?: Record<string, string>) {
  const response = await site.get(path, headers);
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get("Content-Type")!, /^text\/html/, path);
  assert.deepEqual(response.headers.getSetCookie(), [], path);
  return { headers: response.headers, html: await response.text() };
}

test("the landing page introduces Screenr and links to the App Store, the guide, and the documentation", async () => {
  const { html } = await page("/");
  assert.equal(heading(html), "Your next great watch starts with a friend.");
  const text = words(body(html));
  for (const phrase of [
    "See what your friends are watching, what they recommend, and what they thought.",
    "Joining takes an invitation from someone already on Screenr",
    "Shared with friends, not strangers",
    "Invite-only, with no ads",
  ])
    assert.ok(text.includes(phrase), phrase);
  const found = links(html);
  for (const link of [
    appStore,
    guides,
    "/privacy",
    "/terms",
    "/support",
    "/docs/api",
    "https://github.com/jubishop/screenr",
    "https://artisanalsoftware.com",
  ])
    assert.ok(found.includes(link), link);
  assert.ok(!/<(form|input)\b/.test(html), "The page has nothing to sign in.");
});

test("every stylesheet, script, and image the pages use answers", async () => {
  const assets = new Set<string>();
  for (const path of ["/", ...Object.keys(documents), "/account"]) {
    const { html } = await page(path);
    for (const tag of html.match(/<(img|script|link)\b[^>]*>/g) ?? []) {
      if (tag.startsWith("<link") && attribute(tag, "rel") === "canonical")
        continue;
      const source = attribute(tag, "src") ?? attribute(tag, "href");
      if (source) assets.add(source);
      if (!tag.startsWith("<img")) continue;
      assert.notEqual(attribute(tag, "alt"), undefined, `alt text: ${tag}`);
      for (const side of ["width", "height"])
        assert.ok(Number(attribute(tag, side)) > 0, `${side}: ${tag}`);
    }
  }
  assert.ok(assets.size > 5);
  for (const asset of assets) {
    assert.match(asset, /^\//, "Pages load only Screenr's own files.");
    assert.equal((await site.get(asset)).status, 200, asset);
  }
});

test("every documentation page answers at its address and links home", async () => {
  for (const [path, name] of Object.entries(documents)) {
    const { html } = await page(path);
    assert.equal(heading(html), name, path);
    const found = links(html);
    assert.ok(found.includes("/"), path);
    // No page links to one that went with the web app.
    for (const link of found.filter((link) => link.startsWith("/"))) {
      const target = link.split("#")[0];
      assert.ok(
        ["/", "/api/v1/openapi.json"].includes(target) ||
          Object.hasOwn(documents, target),
        `${path} links to ${link}`,
      );
    }
  }
  const { html } = await page("/credits");
  assert.ok(
    words(html).includes(
      "This product uses the TMDB API but is not endorsed or certified by TMDB.",
    ),
  );
});

// Both the header and the page's own robots tag can forbid indexing.
test("search engines may index the landing and documentation pages alone", async () => {
  for (const path of ["/", "/?utm_source=guide", ...Object.keys(documents)]) {
    const { headers, html } = await page(path);
    assert.equal(headers.get("X-Robots-Tag"), null, path);
    assert.equal(meta(html, "robots"), undefined, path);
    assert.ok(meta(html, "description"), path);
  }
  const { token } = await createInvitation(null);
  for (const path of [
    `/join/${token}`,
    "/join/unknown",
    "/?item=post",
    "/titles/movie/603",
    "/account",
    "/login",
    "/api/health",
    "/api/v1",
    "/api/v1/openapi.json",
    "/.well-known/apple-app-site-association",
  ])
    assert.equal(
      (await site.get(path)).headers.get("X-Robots-Tag"),
      hidden,
      path,
    );
});

const joined = async (token: string) =>
  (
    await db.query<{ uses: number }>(
      "SELECT uses FROM invitation WHERE token_hash=$1",
      [invitationHash(token)],
    )
  ).rows[0].uses;

test("an invitation on an iPhone is saved for the app and goes to the App Store", async () => {
  const { token } = await createInvitation(null, 1);
  const headers = { "User-Agent": agents.iPhone };
  // Follow the redirects as Safari does, keeping the cookies they set.
  let path = `/join/${token}`;
  const cookies: string[] = [];
  let response = await site.get(path, headers);
  for (let hop = 0; hop < 3; hop++) {
    assert.ok([302, 303, 307].includes(response.status), path);
    cookies.push(...response.headers.getSetCookie());
    path = response.headers.get("Location")!;
    if (!path.startsWith("/")) break;
    response = await site.get(path, headers);
  }
  assert.equal(path, appStore);
  assert.equal(cookies.length, 1);
  const [value, ...attributes] = cookies[0].split("; ");
  assert.equal(value, `screenr-invite=${token}`);
  assert.deepEqual(
    attributes
      .filter((part) => !part.startsWith("Expires="))
      .map((part) => part.toLowerCase())
      .sort(),
    ["httponly", "max-age=2592000", "path=/", "samesite=lax", "secure"],
  );
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
  // The app then picks the invitation up from Safari's cookie.
  const pickup = await site.get("/api/invitation-pickup", { Cookie: value });
  assert.equal(
    new URL(pickup.headers.get("Location")!, origin).searchParams.get("token"),
    token,
  );
  assert.equal(await joined(token), 0, "Opening a link uses nothing up.");
});

test("an invitation on any other device says to open it on an iPhone and saves nothing", async () => {
  const { token } = await createInvitation(null, 1);
  for (const [name, agent] of Object.entries(agents)) {
    if (name === "iPhone") continue;
    const { html, headers } = await page(`/join/${token}`, {
      "User-Agent": agent,
    });
    assert.equal(heading(html), "Open this invitation on your iPhone.", name);
    assert.match(words(body(html)), /Screenr needs an iPhone/, name);
    assert.match(headers.get("Cache-Control")!, /no-store/, name);
  }
  assert.equal(await joined(token), 0, "Opening a link uses nothing up.");
});

test("an unavailable invitation says so on every device", async () => {
  const [used, revoked, expired] = [
    await createInvitation(null, 1),
    await createInvitation(null, 1),
    await createInvitation(null, 1),
  ];
  const change = (token: string, set: string) =>
    db.query(`UPDATE invitation SET ${set} WHERE token_hash=$1`, [
      invitationHash(token),
    ]);
  await change(used.token, "uses=max_uses");
  await change(revoked.token, "revoked_at=now()");
  await change(expired.token, "expires_at=now() - interval '1 second'");
  for (const token of [
    used.token,
    revoked.token,
    expired.token,
    "a".repeat(43),
    "not-an-invitation",
    "%00",
  ])
    for (const [name, agent] of Object.entries(agents)) {
      const { html } = await page(`/join/${token}`, { "User-Agent": agent });
      assert.equal(
        heading(html),
        "This invitation is no longer available.",
        `${name}: ${token}`,
      );
      assert.match(words(body(html)), /Ask .* for a new link/, name);
    }
  // The step that saves an invitation takes only one that still works.
  const install = await site.get(`/join/${used.token}/install`, {
    "User-Agent": agents.iPhone,
  });
  assert.deepEqual(install.headers.getSetCookie(), []);
  assert.equal(install.headers.get("Location"), `/join/${used.token}`);
});

test("an invitation's preview shows the picture and names neither the inviter nor the link", async () => {
  const inviter = await person("zelda");
  const { token } = await createInvitation(inviter, 1);
  for (const agent of [agents.Mac, agents.Facebook, agents.Twitter]) {
    const { html } = await page(`/join/${token}`, { "User-Agent": agent });
    const shown = head(html);
    assert.equal(
      meta(shown, "og:title"),
      "Your next great watch starts with a friend.",
    );
    assert.equal(
      meta(shown, "og:description"),
      "Find your next movie or show through your friends.",
    );
    assert.equal(meta(shown, "og:site_name"), "Screenr");
    assert.equal(meta(shown, "twitter:card"), "summary_large_image");
    assert.ok(!shown.includes(token));
    assert.ok(!html.includes("zelda"));
    // Clients would replace the shared link with either of these.
    assert.equal(meta(shown, "og:url"), undefined);
    assert.ok(!shown.includes('rel="canonical"'));
    const image = new URL(meta(shown, "og:image")!);
    assert.equal(image.origin, origin);
    assert.equal(meta(shown, "twitter:image"), image.href);
    const picture = await site.get(image.pathname + image.search);
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get("Content-Type"), "image/png");
    const bytes = Buffer.from(await picture.arrayBuffer());
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    assert.deepEqual(
      [bytes.readUInt32BE(16), bytes.readUInt32BE(20)],
      [1200, 630],
    );
  }
});

test("every member link shows the same page, whoever or whatever it names", async () => {
  await person("alice");
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name) VALUES('movie:1','movie',1,'Test Movie')",
  );
  const shown = new Set<string>();
  for (const path of [
    "/people/alice",
    "/people/nobody",
    "/people/alice/want-to-watch",
    "/people/alice/watching",
    "/people/alice/recommends",
    "/titles/movie/1",
    "/titles/movie/2?item=post&reply=comment",
    "/filmography/31",
    "/conversations/anything",
    "/search?q=Severance",
    "/watch-together?with=alice",
    "/people",
    "/invites",
    "/account",
    "/?item=post",
    "/?item=post&reply=comment",
  ]) {
    const { html } = await page(path);
    assert.equal(heading(html), "This link opens in the iPhone app.", path);
    assert.ok(links(html).includes(appStore), path);
    // Scripts carry Next's own copy of the requested path.
    shown.add(
      html
        .replace(/<script\b.*?<\/script>/gs, "")
        .replace(/<link rel="preload" as="script"[^>]*>/g, "")
        .replace(/ nonce="[^"]*"/g, ""),
    );
  }
  assert.equal(shown.size, 1);
});

test("the pages and files that went with the web app are gone", async () => {
  for (const path of [
    "/login",
    "/login?next=%2Faccount",
    "/setup",
    "/reports",
    "/feed",
    "/titles/movie",
    "/people/alice/followers",
    `/join/${"a".repeat(43)}/more`,
  ]) {
    const response = await site.get(path);
    assert.equal(response.status, 404, path);
    const html = await response.text();
    assert.equal(heading(html), "There’s nothing here.", path);
    assert.ok(links(html).includes("/"), path);
  }
  for (const path of [
    "/api/reports",
    "/api/reports/photo/1",
    "/manifest.webmanifest",
    "/icons/icon-192.png",
  ])
    assert.equal((await site.get(path)).status, 404, path);
});

test("icons answer at every address clients ask for", async () => {
  for (const [path, type] of [
    ["/favicon.ico", "image/x-icon"],
    ["/icon.svg", "image/svg+xml"],
    ["/apple-icon.png", "image/png"],
    ["/apple-touch-icon.png", "image/png"],
    ["/apple-touch-icon-precomposed.png", "image/png"],
  ]) {
    const response = await site.get(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("Content-Type"), type, path);
  }
});

test("the old offline worker's address has the script that removes it", async () => {
  const response = await site.get("/sw.js");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type")!, /javascript/);
  assert.match(await response.text(), /registration\.unregister\(\)/);
});

// The decided headers: docs/deployment.md#provisioning
const security = {
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};
const policy = new RegExp(
  `^${[
    "default-src 'self'",
    "script-src 'nonce-NONCE' 'strict-dynamic'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
    .join("; ")
    .replace("NONCE", "([A-Za-z0-9+/]{22}==)")}$`,
);

test("pages, APIs, redirects, and files carry the security headers, and pages' scripts a fresh nonce", async () => {
  const { token } = await createInvitation(null);
  const { html } = await page("/");
  const script = /src="(\/_next\/static\/[^"]+\.js)"/.exec(html)?.[1];
  assert.ok(script);
  const nonces = new Set<string>();
  const pages = [
    "/",
    ...Object.keys(documents),
    "/account",
    "/join/unknown",
    "/login",
  ];
  for (const path of [
    ...pages,
    `/join/${token}`,
    `/join/${token}/install`,
    "/api/health",
    "/api/v1",
    "/sw.js",
    script,
  ]) {
    const response = await site.get(path, {
      "User-Agent": agents.iPhone,
      "Content-Security-Policy": "script-src 'nonce-chosen'",
    });
    for (const [name, value] of Object.entries(security))
      assert.equal(response.headers.get(name), value, `${name} on ${path}`);
    const features = response.headers.get("Permissions-Policy")!.split(", ");
    assert.ok(features.length > 20, path);
    for (const feature of features) assert.match(feature, /=\(\)$/, path);
    const sent = response.headers.get("Content-Security-Policy");
    if (path === script) {
      assert.equal(sent, null);
      continue;
    }
    const nonce = policy.exec(sent!)?.[1];
    assert.ok(nonce, `${path}: ${sent}`);
    assert.ok(!nonces.has(nonce), path);
    nonces.add(nonce);
    if (!pages.includes(path)) continue;
    const scripts = (await response.text()).match(/<script\b[^>]*>/g) ?? [];
    for (const tag of scripts)
      assert.equal(attribute(tag, "nonce"), nonce, `${path}: ${tag}`);
  }
});

test("the kept APIs answer the app, and a session cookie signs no one in", async () => {
  const [alice, ben] = [await person("alice"), await person("ben")];
  await friend(alice, ben);
  await db.query(
    `INSERT INTO profile_photo(user_id,version,image,content_type,source)
    VALUES($1,'0123456789abcdef',$2,'image/jpeg','upload')`,
    [ben, Buffer.from("photo")],
  );
  const token = await bearerFor(alice);
  const photo = `/api/photos/${ben}/0123456789abcdef`;
  const screen = "/api/screenr/screen?path=%2Faccount";
  const signedIn = { Authorization: `Bearer ${token}` };
  for (const path of [photo, screen]) {
    assert.equal((await site.get(path, signedIn)).status, 200, path);
    const names = [
      "better-auth.session_token",
      "__Secure-better-auth.session_token",
    ];
    for (const headers of [
      {},
      ...names.map((name) => ({ Cookie: `${name}=${token}` })),
    ]) {
      const response = await site.get(path, headers);
      assert.equal(response.status, 401, path);
      assert.deepEqual(response.headers.getSetCookie(), [], path);
    }
    const vary = (await site.get(path, signedIn)).headers.get("Vary")!;
    assert.ok(vary.split(", ").includes("Authorization"), `${path}: ${vary}`);
  }
  const session = await site.get("/api/auth/get-session", signedIn);
  assert.equal((await session.json()).user.id, alice);
  assert.deepEqual(session.headers.getSetCookie(), []);
  assert.equal(
    await (
      await site.get("/api/auth/get-session", {
        Cookie: `__Secure-better-auth.session_token=${token}`,
      })
    ).json(),
    null,
  );

  // A request that brings a cookie, as Safari's can, is read whole without it.
  const refused = await site.post(
    "/api/auth/sign-in/email-otp",
    { email: "alice@example.test", otp: "000000" },
    { Cookie: `__Secure-better-auth.session_token=${token}` },
  );
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).code, "INVALID_OTP");

  const { token: invitation } = await createInvitation(null);
  const check = await site.get(`/api/auth/invitation?token=${invitation}`);
  assert.deepEqual(await check.json(), { available: true });
  assert.deepEqual(await (await site.get("/api/health")).json(), { ok: true });
  assert.equal((await site.get("/api/v1/me")).status, 401);
  const openapi = await site.get("/api/v1/openapi.json");
  assert.equal(openapi.status, 200);
  assert.match((await openapi.json()).openapi, /^3\./);
  const association = await site.get("/.well-known/apple-app-site-association");
  assert.equal(association.headers.get("Content-Type"), "application/json");
  assert.ok((await association.json()).applinks);
});
