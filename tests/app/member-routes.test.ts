import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  loginPath,
  memberPath,
  memberTitle,
  parseMemberRoute,
  returnPath,
  screenPath,
  setupPath,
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
// too, so the clients name the same screen for every path.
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
  // Web-only until the app reads it (jubishop/screenr#1084).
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
// paged history's window, which only the web's routes hold. The app adds them
// to its screen reads itself. A person's page is web-only too, until
// jubishop/screenr#1084 adds the app's.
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
  ["/filmography/31?item=post&from=for_you&mode=theaters", "/filmography/31"],
  ["/filmography/a%20b", "/filmography/a%20b"],
];

function assertCanonicalPaths() {
  for (const [path, canonical] of canonicalPaths) {
    assert.equal(memberPath(parseMemberRoute(path)), canonical, path);
    assert.deepEqual(
      parseMemberRoute(canonical),
      parseMemberRoute(path),
      canonical,
    );
  }
}

test("member paths keep only each screen's parameters and round-trip", () => {
  assertCanonicalPaths();
});

// Safari before 17, a supported browser, has no URLSearchParams size
// (docs/interface-design.md#supported-browsers--2026-11-01).
test("member paths keep their parameters without URLSearchParams size", (t) => {
  const size = Object.getOwnPropertyDescriptor(
    URLSearchParams.prototype,
    "size",
  )!;
  Reflect.deleteProperty(URLSearchParams.prototype, "size");
  t.after(() => Object.defineProperty(URLSearchParams.prototype, "size", size));
  assert.equal("size" in URLSearchParams.prototype, false);
  assertCanonicalPaths();
});

// The web keeps Find a title's filters out of its address and adds them to
// the path its screen reads, so the server applies them before capping each
// list (docs/title-suggestions.md#implementation).
test("Find a title reads with its current filters, and other screens read their own path", () => {
  for (const [path, filters, read] of [
    ["/search", {}, "/search"],
    ["/search", { finished: "hidden" }, "/search?finished=hidden"],
    [
      "/search?q=Lost&tab=friends-recommend",
      { services: "mine", type: "tv", finished: "hidden" },
      "/search?tab=friends-recommend&q=Lost&services=mine&type=tv&finished=hidden",
    ],
    [
      "/search?tab=for-you",
      { finished: "hidden", past: 40 },
      "/search?tab=for-you&finished=hidden&past=40",
    ],
    // The current filters replace any in the address.
    ["/search?type=tv&services=mine", { type: "movie" }, "/search?type=movie"],
    ["/people", { finished: "hidden" }, "/people"],
    [
      "/titles/movie/42?item=post",
      { type: "tv" },
      "/titles/movie/42?item=post",
    ],
    // The list that opened a title doesn't change its screen.
    [
      "/titles/movie/42?item=post&from=suggestion",
      {},
      "/titles/movie/42?item=post",
    ],
  ] as const)
    assert.equal(screenPath(path, filters), read, `${path} ${read}`);
});

// The web keeps a paged feed's or profile's window out of its address too
// (docs/title-feed.md#paged-histories).
test("the friends feed and profiles read with their current window, and other screens ignore it", () => {
  for (const [path, history, read] of [
    ["/", {}, "/"],
    ["/", { before: "now" }, "/?before=now"],
    ["/?item=post&before=x", { since: "y" }, "/?item=post&since=y"],
    ["/people/alice?since=x", { before: "y" }, "/people/alice?before=y"],
    ["/people/alice", {}, "/people/alice"],
    [
      "/people/alice/want-to-watch",
      { since: "y" },
      "/people/alice/want-to-watch",
    ],
    ["/titles/movie/42", { before: "now" }, "/titles/movie/42"],
    ["/search", { before: "now" }, "/search"],
  ] as const)
    assert.equal(screenPath(path, {}, history), read, `${path} ${read}`);
});

test("return paths keep same-origin member pages in canonical form", () => {
  for (const [next, path] of [
    ["/", "/"],
    ["/?item=post&reply=answer", "/?item=post&reply=answer"],
    [
      "/titles/movie/42?item=post&reply=answer&utm=x",
      "/titles/movie/42?item=post&reply=answer",
    ],
    ["/titles/tv/7?from=suggestion&utm=x", "/titles/tv/7?from=suggestion"],
    ["/search?q=The%20Office", "/search?q=The+Office"],
    ["/search?tab=friends-recommend", "/search?tab=friends-recommend"],
    ["/filmography/31?utm=x", "/filmography/31"],
    ["/people/alice#friends", "/people/alice"],
    ["/people/%2F%2Fevil.example", "/people/%2F%2Fevil.example"],
    ["/conversations/legacy?reply=old", "/conversations/legacy?reply=old"],
    ["/watch-together?with=ben", "/watch-together?with=ben"],
    [
      "/watch-together?with=ben&mode=theaters",
      "/watch-together?with=ben&mode=theaters",
    ],
    ["/people/ben/want-to-watch", "/people/ben/want-to-watch"],
    [
      "/people/ben/want-to-watch?mode=theaters",
      "/people/ben/want-to-watch?mode=theaters",
    ],
    ["/people/ben/watching", "/people/ben/watching"],
    ["/people/ben/recommends?utm=x", "/people/ben/recommends"],
    ["/account?error=access_denied", "/account"],
  ])
    assert.equal(returnPath(next), path, next);
});

test("return paths ignore external, ambiguous, and non-member values", () => {
  for (const next of [
    undefined,
    null,
    "",
    ["/people"],
    "people",
    "https://evil.example/people",
    "http://screenr.local/people",
    "//evil.example/people",
    "///evil.example/people",
    "/\\evil.example/people",
    "\\/evil.example/people",
    "/\tevil.example",
    "/\t/evil.example/people",
    "/\n/evil.example/people",
    "javascript:alert(1)",
    "%2F%2Fevil.example",
    "/%2F%2Fevil.example",
    "/%5Cevil.example",
    "/login",
    "/login?next=%2Fpeople",
    "/setup",
    "/join/token",
    "/api/screenr/screen",
    "/credits",
    "/privacy",
    "/terms",
    "/support",
    "/titles/movie",
    "/unknown",
    "/%E0%A4%A",
  ])
    assert.equal(returnPath(next), undefined, JSON.stringify(next));
});

test("sign-in and setup links carry only a valid return path", () => {
  const reply = "/titles/movie/42?item=post&reply=answer";
  const encoded = "%2Ftitles%2Fmovie%2F42%3Fitem%3Dpost%26reply%3Danswer";
  assert.equal(loginPath(reply), `/login?next=${encoded}`);
  assert.equal(setupPath(reply), `/setup?next=${encoded}`);
  assert.equal(
    new URL(loginPath(reply), "http://screenr.local").searchParams.get("next"),
    reply,
  );
  for (const next of [undefined, "/", "//evil.example/", "/login"]) {
    assert.equal(loginPath(next), "/login", String(next));
    assert.equal(setupPath(next), "/setup", String(next));
  }
});

test("member page titles name each screen, title, or person", () => {
  const title = (path: string, data?: Parameters<typeof memberTitle>[1]) =>
    memberTitle(parseMemberRoute(path), data);
  for (const [path, name] of [
    ["/", "Your circle"],
    ["/?item=post&reply=answer", "Your circle"],
    ["/search", "Find a title"],
    ["/search?q=Severance", "Find a title"],
    ["/people", "Friends"],
    ["/invites", "Invite friends"],
    ["/account?error=access_denied", "Account"],
    ["/watch-together?with=ben", "Watch together"],
    ["/conversations/legacy", "Conversation"],
    ["/unknown", "Page not found"],
    ["/titles/movie/42/extra", "Page not found"],
  ])
    assert.equal(title(path), `${name} · Screenr`, path);
  assert.equal(
    title("/titles/movie/42?item=post", {
      kind: "title",
      title: { name: "The Lantern Room" },
    }),
    "The Lantern Room · Screenr",
  );
  assert.equal(
    title("/people/alice", {
      kind: "profile",
      profile: { display_name: "Alice Smith" },
    }),
    "Alice Smith · Screenr",
  );
  assert.equal(
    title("/filmography/31", {
      kind: "filmography",
      person: { name: "Dee Director" },
    }),
    "Dee Director · Screenr",
  );
  assert.equal(title("/filmography/31"), "Movies and shows · Screenr");
  // Before a title or profile loads, or after it fails, the route names it.
  // Another screen's data never names the page.
  assert.equal(title("/titles/movie/42"), "Movie · Screenr");
  assert.equal(title("/titles/tv/7", null), "TV show · Screenr");
  assert.equal(
    title("/titles/tv/7", { kind: "profile", profile: { display_name: "A" } }),
    "TV show · Screenr",
  );
  assert.equal(title("/people/a%20b"), "@a b · Screenr");
  assert.equal(
    title("/people/alice", { kind: "title", title: { name: "Lost" } }),
    "@alice · Screenr",
  );
  // A Want to watch page names its owner once their profile loads.
  assert.equal(
    title("/people/ben/want-to-watch", {
      kind: "want-to-watch",
      owner: { display_name: "Ben Rivera" },
    }),
    "Want to watch · Ben Rivera · Screenr",
  );
  assert.equal(
    title("/people/ben/want-to-watch"),
    "Want to watch · @ben · Screenr",
  );
  assert.equal(
    title("/people/ben/want-to-watch", {
      kind: "profile",
      profile: { display_name: "Ben Rivera" },
    }),
    "Want to watch · @ben · Screenr",
  );
  // So do Watching and Recommends pages, and only their own data does.
  const owner = { display_name: "Ben Rivera" };
  assert.equal(
    title("/people/ben/watching", { kind: "watching", owner }),
    "Watching · Ben Rivera · Screenr",
  );
  assert.equal(title("/people/ben/watching"), "Watching · @ben · Screenr");
  assert.equal(
    title("/people/ben/recommends", { kind: "recommends", owner }),
    "Recommends · Ben Rivera · Screenr",
  );
  assert.equal(
    title("/people/ben/recommends", { kind: "watching", owner }),
    "Recommends · @ben · Screenr",
  );
});
