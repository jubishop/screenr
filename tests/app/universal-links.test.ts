import { test } from "node:test";
import assert from "node:assert/strict";
import { GET } from "../../src/app/.well-known/apple-app-site-association/route";
import {
  entryPath,
  memberPath,
  type MemberRoute,
} from "../../src/member-routes";

type Component = { "/": string; exclude?: boolean };

async function association() {
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/json");
  return (await response.json()) as {
    applinks: { details: { appIDs: string[]; components: Component[] }[] };
    webcredentials: { apps: string[] };
  };
}

// Apple's matching: the first component whose path pattern matches decides,
// `*` matches any run of characters, and queries are ignored.
function claims(components: Component[], url: string) {
  const path = new URL(url, "https://screenr.club").pathname;
  const match = components.find((component) =>
    new RegExp(
      `^${component["/"]
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\?/g, ".")}$`,
    ).test(path),
  );
  return Boolean(match && !match.exclude);
}

test("the association claims member routes and invitations for the Release app", async () => {
  const { applinks } = await association();
  assert.deepEqual(applinks, {
    details: [
      {
        appIDs: ["34TKMKM889.com.artisanalsoftware.Screenr"],
        components: [
          { "/": "/api/*", exclude: true },
          { "/": "/login", exclude: true },
          { "/": "/setup", exclude: true },
          { "/": "/credits", exclude: true },
          { "/": "/terms", exclude: true },
          { "/": "/privacy", exclude: true },
          { "/": "/support", exclude: true },
          { "/": "/docs/*", exclude: true },
          { "/": "/" },
          { "/": "/search" },
          { "/": "/titles/*" },
          { "/": "/people" },
          { "/": "/people/*" },
          { "/": "/invites" },
          { "/": "/account" },
          { "/": "/watch-together" },
          { "/": "/conversations/*" },
          { "/": "/join/*" },
        ],
      },
    ],
  });
});

// The invitation pickup's web authentication session ends at an https
// callback on screenr.club, which iOS hands only to an app listed here.
test("the association lists only the Release app for web credentials", async () => {
  const { webcredentials } = await association();
  assert.deepEqual(webcredentials, {
    apps: ["34TKMKM889.com.artisanalsoftware.Screenr"],
  });
});

test("every member screen, item permalink, and invitation opens in the app", async () => {
  const [{ components }] = (await association()).applinks.details;
  // Typed by route kind, so a new member screen must be added here. The app
  // has no page for a person's movies and shows yet, so those links stay on
  // the web until jubishop/screenr#1084 adds it.
  const screens: Record<
    Exclude<MemberRoute["kind"], "not-found" | "filmography">,
    string
  > = {
    feed: memberPath({ kind: "feed" }),
    search: memberPath({ kind: "search", q: "Severance" }),
    people: memberPath({ kind: "people" }),
    invites: memberPath({ kind: "invites" }),
    account: memberPath({ kind: "account" }),
    "watch-together": memberPath({ kind: "watch-together", with: ["ana"] }),
    title: memberPath({ kind: "title", id: "tv:95396" }),
    profile: memberPath({ kind: "profile", username: "ana" }),
    "want-to-watch": memberPath({ kind: "want-to-watch", username: "ana" }),
    watching: memberPath({ kind: "watching", username: "ana" }),
    recommends: memberPath({ kind: "recommends", username: "ana" }),
    conversation: memberPath({ kind: "conversation", id: "c1", reply: "r1" }),
  };
  for (const path of [
    ...Object.values(screens),
    entryPath({ id: "post", title_id: "movie:603" }, "reply"),
    entryPath({ id: "post", title_id: null }),
    `/join/${"a".repeat(43)}`,
  ])
    assert.ok(claims(components, path), path);
  for (const path of [
    memberPath({ kind: "filmography", id: "31" }),
    "/api/health",
    "/api/screenr/feed",
    "/api/auth/callback/google",
    "/login?next=%2Faccount",
    "/setup",
    "/credits",
    "/terms",
    "/privacy",
    "/support",
    "/docs/api",
    "/docs/recommendations",
    "/.well-known/apple-app-site-association",
    "/manifest.webmanifest",
  ])
    assert.ok(!claims(components, path), path);
});
