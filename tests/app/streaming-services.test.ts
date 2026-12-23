import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  useDatabase,
  db,
  denied,
  assertRouteError,
  person,
  friend,
  cookieFor,
} from "./social-fixture";

const { loadScreen } = await import("../../src/server/screens");
const { changeRelationship } = await import("../../src/server/relationships");
const { updateTitleActivity, updateWatchStatus } =
  await import("../../src/server/title-actions");
const { saveServices } = await import("../../src/server/streaming-services");
const { POST, GET } = await import("../../src/app/api/screenr/[action]/route");
const { WatchTogether } = await import("../../src/components/watch-together");
const { Watching } = await import("../../src/components/profile-lists");
const { MyServicesFilter } =
  await import("../../src/components/title-services");
const { StreamingServicesEditor } =
  await import("../../src/components/streaming-services-editor");
useDatabase();

async function save(
  cookie: string,
  serviceIds: unknown,
  extra = {},
  origin = "http://localhost:3000",
) {
  return POST(
    new Request("http://localhost:3000/api/screenr/streaming-services", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Cookie: cookie,
      },
      body: JSON.stringify({ serviceIds, ...extra }),
    }),
    { params: Promise.resolve({ action: "streaming-services" }) },
  );
}

async function account(user: string) {
  const screen = await loadScreen(user, "/account");
  assert.equal(screen.kind, "account");
  if (screen.kind !== "account") throw new Error("Expected account");
  return screen;
}

async function title(
  id: number,
  offers: Record<string, unknown>,
  kind = "movie",
) {
  const key = `${kind}:${id}`;
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    [key, kind, id, `Streaming ${id}`],
  );
  await db.query(
    `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
    VALUES($1,'US',$2,now(),now()+interval '1 day')
    ON CONFLICT(title_id,country) DO UPDATE SET availability=excluded.availability,
      fetched_at=excluded.fetched_at,refresh_after=excluded.refresh_after`,
    [key, { link: null, providers: offers }],
  );
  return key;
}
const offer = (id: number, name: string) => ({
  provider_id: id,
  provider_name: name,
  logo_path: null,
});

test("members save grouped services through the authenticated API and reload or clear their choices", async () => {
  const alice = await person("alice"),
    ben = await person("ben");
  const cookie = await cookieFor(alice);
  assert.equal(
    (await save(cookie, ["service:netflix", "service:amc-plus"])).status,
    200,
  );
  assert.deepEqual((await account(alice)).serviceIds, [
    "service:amc-plus",
    "service:netflix",
  ]);
  assert.deepEqual((await account(ben)).serviceIds, []);
  const catalog = (await account(alice)).services;
  assert.equal(catalog.filter((s) => s.name === "Netflix").length, 1);
  assert.equal(catalog.filter((s) => s.name === "AMC+").length, 1);
  assert.equal(
    catalog.some((s) => /via Amazon|Netflix with ads/.test(s.name)),
    false,
  );
  assert.equal((await save(cookie, [])).status, 200);
  assert.deepEqual((await account(alice)).serviceIds, []);
});

test("Count free services starts on and saves on its own, and each write changes only what it names", async () => {
  const alice = await person("alice"),
    ben = await person("ben");
  const cookie = await cookieFor(alice);
  assert.equal((await account(alice)).countFreeServices, true);
  assert.equal(
    (await save(cookie, ["service:netflix", "service:kanopy"])).status,
    200,
  );
  const turnedOff = await save(cookie, undefined, {
    countFreeServices: false,
  });
  assert.equal(turnedOff.status, 200);
  assert.deepEqual(await turnedOff.json(), {
    serviceIds: ["service:kanopy", "service:netflix"],
    countFreeServices: false,
  });
  // Installed iPhone builds send only the services, which keep the setting.
  assert.equal((await save(cookie, ["service:hulu"])).status, 200);
  const saved = await account(alice);
  assert.deepEqual(
    [saved.serviceIds, saved.countFreeServices],
    [["service:hulu"], false],
  );
  assert.equal((await account(ben)).countFreeServices, true);
  for (const invalid of [
    { countFreeServices: "no" },
    { countFreeServices: null },
    {},
  ])
    assert.equal((await save(cookie, undefined, invalid)).status, 400);
  assert.equal(
    (await save(cookie, ["service:unknown"], { countFreeServices: true }))
      .status,
    400,
  );
  const both = await save(cookie, ["service:netflix"], {
    countFreeServices: true,
  });
  assert.deepEqual(await both.json(), {
    serviceIds: ["service:netflix"],
    countFreeServices: true,
  });
});

// With Count free services off, a title counts only through a service the
// viewer saved, by subscription or free, wherever access decides what they
// can watch; with it on, any free option counts too. Saved services that
// offer a title free are marked either way.
test("Count free services decides whether free options from unsaved services count in Find a title and profile lists", async () => {
  const alice = await person("alice"),
    ben = await person("ben"),
    cam = await person("cam"),
    dan = await person("dan");
  for (const other of [ben, cam, dan]) await friend(alice, other);
  const netflix = await title(9321, { flatrate: [offer(8, "Netflix")] });
  const tubi = await title(9322, { ads: [offer(73, "Tubi TV")] });
  const kanopy = await title(9323, { free: [offer(191, "Kanopy")] }, "tv");
  const hulu = await title(9324, { flatrate: [offer(15, "Hulu")] });
  const all = [netflix, tubi, kanopy, hulu];
  for (const id of all) {
    await updateTitleActivity(ben, id, "want_to_watch", true);
    await updateWatchStatus(cam, id, "watching");
    await updateTitleActivity(dan, id, "recommended", true);
  }
  const cookie = await cookieFor(alice);
  assert.equal(
    (await save(cookie, ["service:netflix", "service:kanopy"])).status,
    200,
  );
  type Listed = { id: string; access: string; matchingServiceIds: string[] };
  const access = (titles: Listed[]) =>
    Object.fromEntries(
      titles.map((t) => [t.id, [t.access, t.matchingServiceIds]]),
    );
  const lists = async () => {
    const find = await loadScreen(alice, "/search?services=mine");
    const wanted = await loadScreen(alice, "/people/ben/want-to-watch");
    const watching = await loadScreen(alice, "/people/cam/watching");
    const recommends = await loadScreen(alice, "/people/dan/recommends");
    if (
      find.kind !== "search" ||
      wanted.kind !== "want-to-watch" ||
      "mode" in wanted ||
      watching.kind !== "watching" ||
      recommends.kind !== "recommends"
    )
      throw new Error("Expected each list");
    return {
      settings: [find, wanted, watching, recommends].map(
        (screen) => screen.countFreeServices,
      ),
      // My services narrows Find a title's lists on the server.
      suggestions: find.suggestions.map((t) => t.id).sort(),
      recommendations: find.recommendations.map((t) => t.id).sort(),
      pages: [wanted, watching, recommends].map((page) => access(page.titles)),
    };
  };
  const marked = {
    [netflix]: ["available", ["service:netflix"]],
    [kanopy]: ["available", ["service:kanopy"]],
    [hulu]: ["unmatched", []],
  };

  const on = await lists();
  assert.deepEqual(on.settings, [true, true, true, true]);
  assert.deepEqual(on.suggestions, [netflix, tubi, kanopy].sort());
  assert.deepEqual(on.recommendations, [netflix, tubi, kanopy].sort());
  for (const page of on.pages)
    assert.deepEqual(page, { ...marked, [tubi]: ["available", []] });

  assert.equal(
    (await save(cookie, undefined, { countFreeServices: false })).status,
    200,
  );
  const off = await lists();
  assert.deepEqual(off.settings, [false, false, false, false]);
  assert.deepEqual(off.suggestions, [netflix, kanopy].sort());
  assert.deepEqual(off.recommendations, [netflix, kanopy].sort());
  for (const page of off.pages)
    assert.deepEqual(page, { ...marked, [tubi]: ["unmatched", []] });

  // A free service the viewer saves counts again.
  assert.equal(
    (
      await save(cookie, [
        "service:netflix",
        "service:kanopy",
        "service:tubi-tv",
      ])
    ).status,
    200,
  );
  const saved = await lists();
  assert.deepEqual(saved.suggestions, [netflix, tubi, kanopy].sort());
  for (const page of saved.pages)
    assert.deepEqual(page, {
      ...marked,
      [tubi]: ["available", ["service:tubi-tv"]],
    });
});

// In Watch together, either participant's saved services count, saved free
// ones included, and each viewer's own setting decides whether other free
// options count in their view.
test("Watch together counts other free options by the viewer's own Count free services setting", async () => {
  const alice = await person("alice"),
    ben = await person("ben");
  await friend(alice, ben);
  const tubi = await title(9331, { ads: [offer(73, "Tubi TV")] });
  const pluto = await title(9332, { free: [offer(300, "Pluto TV")] }, "tv");
  const hulu = await title(9333, { flatrate: [offer(15, "Hulu")] });
  for (const user of [alice, ben])
    for (const id of [tubi, pluto, hulu])
      await updateTitleActivity(user, id, "want_to_watch", true);
  const aliceCookie = await cookieFor(alice),
    benCookie = await cookieFor(ben);
  assert.equal((await save(benCookie, ["service:tubi-tv"])).status, 200);
  assert.equal(
    (await save(aliceCookie, undefined, { countFreeServices: false })).status,
    200,
  );
  const read = async (viewer: string, other: string) => {
    const screen = await loadScreen(viewer, `/watch-together?with=${other}`);
    if (screen.kind !== "watch-together" || "mode" in screen)
      throw new Error("Expected Watch together");
    return {
      countFreeServices: screen.countFreeServices,
      titles: Object.fromEntries(
        screen.titles.map((t) => [t.id, [t.access, t.matchingServiceIds]]),
      ),
    };
  };
  assert.deepEqual(await read(alice, "ben"), {
    countFreeServices: false,
    titles: {
      [tubi]: ["available", ["service:tubi-tv"]],
      [pluto]: ["unmatched", []],
      [hulu]: ["unmatched", []],
    },
  });
  assert.deepEqual(await read(ben, "alice"), {
    countFreeServices: true,
    titles: {
      [tubi]: ["available", ["service:tubi-tv"]],
      [pluto]: ["available", []],
      [hulu]: ["unmatched", []],
    },
  });
  assert.equal((await save(benCookie, [])).status, 200);
  assert.deepEqual((await read(alice, "ben")).titles[tubi], ["unmatched", []]);
});

// The web names free options only while they count: the services note and
// switch, My services once it is on, and Watch together. Off, as profile lists
// start, My services shows every title either way.
test("the web's wording names free options only while the viewer's setting counts them", async () => {
  const alice = await person("alice"),
    ben = await person("ben");
  await friend(alice, ben);
  const tubi = await title(9341, { ads: [offer(73, "Tubi TV")] });
  for (const user of [alice, ben])
    await updateTitleActivity(user, tubi, "want_to_watch", true);
  const pluto = await title(9342, { free: [offer(300, "Pluto TV")] }, "tv");
  await updateWatchStatus(ben, pluto, "watching");
  const user = {
    user_id: alice,
    username: "alice",
    display_name: "alice",
    photo: null,
  };
  const text = (element: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(element)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  const pages = async () => {
    const together = await loadScreen(alice, "/watch-together?with=ben");
    const watching = await loadScreen(alice, "/people/ben/watching");
    const settings = await account(alice);
    if (
      together.kind !== "watch-together" ||
      "mode" in together ||
      watching.kind !== "watching"
    )
      throw new Error("Expected Watch together and Watching");
    return [
      text(
        createElement(WatchTogether, {
          data: together,
          route: { kind: "watch-together", with: ["ben"] },
        }),
      ),
      text(createElement(Watching, { data: watching, user })),
      text(
        createElement(MyServicesFilter, {
          on: true,
          onChange: () => {},
          countFreeServices: watching.countFreeServices,
        }),
      ),
      text(
        createElement(StreamingServicesEditor, {
          services: settings.services,
          serviceIds: settings.serviceIds,
          countFreeServices: settings.countFreeServices,
          save: async () => {},
        }),
      ),
    ].join("\n");
  };

  const on = await pages();
  for (const words of [
    "Your services and free options first, then your other shared titles.",
    "On a service either of you has, or free. Newest shared matches first.",
    "Showing all titles. Edit services",
    "Showing only titles that are free or on your saved services. Edit services",
    "Choose the services you have. ",
    "Count free services",
    "Free services usually show ads. Your saved services always count.",
  ])
    assert.ok(on.includes(words), words);
  assert.equal(on.includes("Free options are always included"), false);

  await saveServices(alice, { countFreeServices: false });
  const off = await pages();
  for (const words of [
    "then everything you both want to watch. Your services first, then your other shared titles.",
    "No listed options match your saved services. ",
    "Showing all titles. Edit services",
    "Showing only titles on your saved services. Edit services",
  ])
    assert.ok(off.includes(words), words);
  for (const words of ["or free", "free options", "offer free viewing"])
    assert.equal(off.includes(words), false, words);
});

test("Watch together identifies free shared titles without saved subscriptions", async () => {
  const alice = await person("alice"),
    ben = await person("ben");
  await friend(alice, ben);
  const free = await title(9301, { ads: [offer(73, "Tubi TV")] });
  const paid = await title(9302, { flatrate: [offer(8, "Netflix")] }, "tv");
  for (const user of [alice, ben])
    for (const id of [free, paid])
      await updateTitleActivity(user, id, "want_to_watch", true);
  const screen = await loadScreen(alice, "/watch-together?with=ben");
  assert.equal(screen.kind, "watch-together");
  if (screen.kind !== "watch-together" || "mode" in screen)
    throw new Error("Expected Watch together");
  assert.equal(screen.titles.find((t) => t.id === free)?.access, "available");
  assert.equal(screen.titles.find((t) => t.id === paid)?.access, "unmatched");
  assert.equal(screen.titles.length, 2);
});

test("invalid, cross-origin, and signed-out preference writes preserve both members' services", async () => {
  const alice = await person("alice"),
    ben = await person("ben");
  const cookie = await cookieFor(alice);
  assert.equal(
    (await save(cookie, ["service:netflix"], { userId: ben })).status,
    200,
  );
  assert.deepEqual((await account(alice)).serviceIds, ["service:netflix"]);
  assert.deepEqual((await account(ben)).serviceIds, []);
  for (const invalid of [
    null,
    "netflix",
    [8],
    ["service:unknown"],
    ["service:hulu", false],
    Array(300).fill("service:netflix"),
  ])
    assert.equal((await save(cookie, invalid)).status, 400);
  await assertRouteError(
    await save(cookie, [], {}, "https://untrusted.example"),
    denied.origin,
  );
  await assertRouteError(await save("", []), denied.signedOut);
  const read = await GET(
    new Request("http://localhost:3000/api/screenr/screen?path=/account"),
    { params: Promise.resolve({ action: "screen" }) },
  );
  await assertRouteError(read, denied.signedOut);
  assert.deepEqual((await account(alice)).serviceIds, ["service:netflix"]);
  assert.deepEqual((await account(ben)).serviceIds, []);
});

test("Watch together combines either member's services, preserves other picks, and conceals unrelated preferences", async () => {
  const alice = await person("alice"),
    ben = await person("ben");
  await friend(alice, ben);
  const aliceCookie = await cookieFor(alice),
    benCookie = await cookieFor(ben);
  assert.equal((await save(aliceCookie, ["service:netflix"])).status, 200);
  assert.equal(
    (await save(benCookie, ["service:amc-plus", "service:hulu"])).status,
    200,
  );
  const netflix = await title(9311, {
    flatrate: [offer(1796, "Netflix with ads")],
  });
  const channel = await title(
    9312,
    { flatrate: [offer(528, "AMC+ Amazon Channel")] },
    "tv",
  );
  const distinct = await title(9313, { flatrate: [offer(80, "AMC")] });
  const rental = await title(9314, {
    rent: [offer(8, "Netflix")],
    buy: [offer(528, "AMC+")],
  });
  const unknown = await title(9315, {});
  await db.query(
    "UPDATE title_availability SET availability=NULL,fetched_at=NULL WHERE title_id=$1",
    [unknown],
  );
  const stale = await title(9316, { free: [offer(73, "Tubi TV")] });
  await db.query(
    "UPDATE title_availability SET fetched_at=now()-interval '2 days' WHERE title_id=$1",
    [stale],
  );
  for (const user of [alice, ben])
    for (const id of [netflix, channel, distinct, rental, unknown, stale])
      await updateTitleActivity(user, id, "want_to_watch", true);
  const read = async (viewer = alice, other = "ben") => {
    const screen = await loadScreen(viewer, `/watch-together?with=${other}`);
    if (screen.kind !== "watch-together" || "mode" in screen)
      throw new Error("Expected Watch together");
    return screen;
  };
  const screen = await read();
  assert.deepEqual(
    Object.fromEntries(screen.titles.map((t) => [t.id, t.access])),
    {
      [netflix]: "available",
      [channel]: "available",
      [distinct]: "unmatched",
      [rental]: "unmatched",
      [unknown]: "unknown",
      [stale]: "available",
    },
  );
  assert.deepEqual(
    screen.titles.find((t) => t.id === channel)?.matchingServiceIds,
    ["service:amc-plus"],
  );
  assert.equal(
    screen.titles.find((t) => t.id === channel)?.viewing.sections[0].services[0]
      .name,
    "AMC+",
  );
  assert.equal(
    screen.titles.find((t) => t.id === stale)?.viewing.status,
    "stale",
  );
  assert.equal(JSON.stringify(screen).includes("service:hulu"), false);
  // Only the viewer's own saved services decide the prompt to save some.
  assert.equal(screen.viewerHasServices, true);
  assert.equal((await save(aliceCookie, [])).status, 200);
  const unsaved = await read();
  assert.equal(unsaved.viewerHasServices, false);
  assert.equal((await read(ben, "alice")).viewerHasServices, true);
  assert.equal(
    unsaved.titles.find((t) => t.id === channel)?.access,
    "available",
  );
  assert.equal(
    unsaved.titles.find((t) => t.id === netflix)?.access,
    "unmatched",
  );
  assert.equal((await save(benCookie, [])).status, 200);
  assert.equal(
    (await read()).titles.find((t) => t.id === channel)?.access,
    "unmatched",
  );
  await changeRelationship(alice, ben, "block");
  await assert.rejects(read, denied.watchTogether);
});
