import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  memberPath,
  parseMemberRoute,
  type MemberRoute,
} from "../../src/member-routes";

// Absent and empty parameters both parse as missing.
const parse = (path: string) =>
  Object.fromEntries(
    Object.entries(parseMemberRoute(path)).filter(([, value]) => value),
  );

test("member routes name each screen and its parameters", () => {
  const cases = [
    ["/", { kind: "feed" }],
    [
      "/?item=post&reply=answer",
      { kind: "feed", item: "post", reply: "answer" },
    ],
    ["/?before=now", { kind: "feed", before: "now" }],
    [
      "/?item=post&since=2026-11-01T12%3A00%3A00.000Z",
      { kind: "feed", item: "post", since: "2026-11-01T12:00:00.000Z" },
    ],
    ["/search", { kind: "search" }],
    ["/search?q=Severance", { kind: "search", q: "Severance" }],
    ["/search?q=+The%20Office+", { kind: "search", q: "The Office" }],
    [
      "/search?tab=friends-recommend",
      { kind: "search", tab: "friends-recommend" },
    ],
    [
      "/search?q=Lost&tab=friends-recommend",
      { kind: "search", q: "Lost", tab: "friends-recommend" },
    ],
    [
      "/search?services=mine&type=tv&finished=hidden",
      { kind: "search", services: "mine", type: "tv", finished: "hidden" },
    ],
    ["/search?type=movie", { kind: "search", type: "movie" }],
    [
      "/search?tab=for-you&past=20",
      { kind: "search", tab: "for-you", past: 20 },
    ],
    ["/people", { kind: "people" }],
    ["/invites", { kind: "invites" }],
    ["/account?error=access_denied", { kind: "account" }],
    ["/watch-together", { kind: "watch-together", with: [] }],
    [
      "/watch-together?with=ben&with=&with=cam",
      { kind: "watch-together", with: ["ben", "", "cam"] },
    ],
    [
      "/watch-together?with=ben&mode=theaters",
      { kind: "watch-together", with: ["ben"], mode: "theaters" },
    ],
    ["/titles/movie/42", { kind: "title", id: "movie:42" }],
    [
      "/titles/tv/7?item=post&reply=answer",
      { kind: "title", id: "tv:7", item: "post", reply: "answer" },
    ],
    [
      "/titles/movie/42?from=suggestion",
      { kind: "title", id: "movie:42", from: "suggestion" },
    ],
    [
      "/titles/tv/7?item=post&from=watch_together",
      { kind: "title", id: "tv:7", item: "post", from: "watch_together" },
    ],
    ["/filmography/31", { kind: "filmography", id: "31" }],
    [
      "/filmography/31?item=post&from=for_you",
      { kind: "filmography", id: "31" },
    ],
    ["/people/Alice", { kind: "profile", username: "Alice" }],
    [
      "/people/Alice?before=2026-11-01T12%3A00%3A00.000Z",
      {
        kind: "profile",
        username: "Alice",
        before: "2026-11-01T12:00:00.000Z",
      },
    ],
    ["/people/a%20b", { kind: "profile", username: "a b" }],
    [
      "/people/Alice/want-to-watch",
      { kind: "want-to-watch", username: "Alice" },
    ],
    [
      "/people/a%20b/want-to-watch?item=x",
      { kind: "want-to-watch", username: "a b" },
    ],
    [
      "/people/Alice/want-to-watch?mode=theaters",
      { kind: "want-to-watch", username: "Alice", mode: "theaters" },
    ],
    ["/people/Alice/watching", { kind: "watching", username: "Alice" }],
    [
      "/people/a%20b/watching?mode=theaters",
      { kind: "watching", username: "a b" },
    ],
    ["/people/Alice/recommends", { kind: "recommends", username: "Alice" }],
    [
      "/people/alice/recommends?services=mine&type=tv",
      { kind: "recommends", username: "alice" },
    ],
    [
      "/conversations/legacy?reply=old",
      { kind: "conversation", id: "legacy", reply: "old" },
    ],
  ] as const;
  for (const [path, route] of cases) assert.deepEqual(parse(path), route, path);
  assert.deepEqual(parse("/?item=&reply="), { kind: "feed" });
  assert.deepEqual(parse("/search?q=%20%20"), { kind: "search" });
  // Suggestions is the default tab, so only Friends recommend is named.
  for (const tab of ["", "suggestions", "Friends-Recommend", "other"])
    assert.deepEqual(parse(`/search?tab=${tab}`), { kind: "search" }, tab);
  // Find a title's filters name only what they narrow to.
  for (const [key, value] of [
    ["services", ""],
    ["services", "all"],
    ["services", "Mine"],
    ["type", "all"],
    ["type", "TV"],
    ["type", "person"],
    ["finished", "shown"],
    ["finished", "Hidden"],
  ])
    assert.deepEqual(
      parse(`/search?${key}=${value}`),
      { kind: "search" },
      `${key}=${value}`,
    );
  // At home is the default mode, so only In theaters is named.
  for (const mode of ["", "home", "Theaters", "other"]) {
    assert.deepEqual(
      parse(`/people/alice/want-to-watch?mode=${mode}`),
      { kind: "want-to-watch", username: "alice" },
      mode,
    );
    assert.deepEqual(
      parse(`/watch-together?with=ben&mode=${mode}`),
      { kind: "watch-together", with: ["ben"] },
      mode,
    );
  }
  assert.deepEqual(parse("/titles/movie/42?item="), {
    kind: "title",
    id: "movie:42",
  });
});

test("member routes reject unknown paths and extra segments", () => {
  for (const path of [
    "/unknown",
    "/search/extra",
    "/watch-together/ben",
    "/titles/movie",
    "/titles/movie/42/extra",
    "/filmography",
    "/filmography/31/extra",
    "/Filmography/31",
    "/people/alice/friends",
    "/people/alice/want-to-watch/extra",
    "/people/alice/Want-to-watch",
    "/people/alice/watching/extra",
    "/people/alice/Watching",
    "/people/alice/recommends/extra",
    "/people/alice/recommended",
    "/conversations",
    "/%E0%A4%A",
    // Not a URL at all: a protocol-relative path with an invalid host.
    "//[",
    // U+0000, which no stored name or ID holds, in a segment or a value.
    "/people/al%00ice",
    "/titles/movie/1%00",
    "/watch-together?with=al%00ice",
    "/?item=%00",
  ])
    assert.equal(parseMemberRoute(path).kind, "not-found", path);
});

// The member paths that the iPhone app's Destination and RoutePattern read
// too, so the server and the app name the same screen for every path.
const shared: {
  cases: { path: string; canonical: string; route: string | null }[];
} = JSON.parse(
  readFileSync(
    new URL(
      "../../ios/ScreenrKit/SharedCases/member-routes.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

// The route pattern of each kind of route, as the app's RoutePattern reduces
// its paths, or null for a path that names no member screen.
const routePatterns: Record<MemberRoute["kind"], string | null> = {
  feed: "/",
  search: "/search",
  people: "/people",
  invites: "/invites",
  account: "/account",
  "watch-together": "/watch-together",
  title: "/titles/:kind/:id",
  filmography: "/filmography/:id",
  profile: "/people/:username",
  "want-to-watch": "/people/:username/want-to-watch",
  watching: "/people/:username/watching",
  recommends: "/people/:username/recommends",
  conversation: "/conversations/:id",
  "not-found": null,
};

test("member routes read the paths the iPhone app shares as the app does", () => {
  assert.ok(shared.cases.length);
  for (const { path, route } of shared.cases)
    assert.equal(routePatterns[parseMemberRoute(path).kind], route, path);
});

// Requested paths and their canonical member paths: the shared cases, and
// Find a title's filters, how many past recommendations it asks for, and a
// paged history's window, which only the server's routes hold. The app adds
// them to its screen reads itself.
const canonicalPaths = [
  ...shared.cases.map(({ path, canonical }) => [path, canonical]),
  [
    "/search?finished=hidden&type=movie&q=Lost&services=mine",
    "/search?q=Lost&services=mine&type=movie&finished=hidden",
  ],
  ["/search?type=all&finished=shown", "/search"],
  ["/search?past=20&q=Lost&tab=for-you", "/search?tab=for-you&q=Lost&past=20"],
  ["/search?past=0", "/search"],
  ["/search?past=-1", "/search"],
  ["/search?past=2.5", "/search"],
  ["/people/alice?since=x&before=now", "/people/alice?since=x&before=now"],
  ["/?before=now&reply=a&item=b", "/?item=b&reply=a&before=now"],
];

test("member paths keep only each screen's parameters and round-trip", () => {
  for (const [path, canonical] of canonicalPaths) {
    assert.equal(memberPath(parseMemberRoute(path)), canonical, path);
    assert.deepEqual(
      parseMemberRoute(canonical),
      parseMemberRoute(path),
      canonical,
    );
  }
});
