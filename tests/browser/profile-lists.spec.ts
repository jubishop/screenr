import { expect, type Page } from "@playwright/test";
import { test } from "./monitored-test";
import { prepareFriendship, userId } from "./member-fixture";
import { db } from "./database-fixture";
import { browserConfig } from "../../scripts/browser-config";

async function post(page: Page, action: string, data: unknown) {
  const response = await page.request.post(`/api/screenr/${action}`, {
    headers: { Origin: browserConfig.baseURL },
    data,
  });
  expect(response.status()).toBe(200);
}

// Sets the owner's entries' times, the first newest.
async function newestFirst(owner: Page, titles: string[]) {
  const id = await userId(owner);
  for (const table of ["feed_item", "watch_progress"])
    await db.query(
      `UPDATE ${table} f SET activity_at=now()-(o.n||' minutes')::interval
      FROM unnest($2::text[]) WITH ORDINALITY o(title_id,n)
      WHERE f.owner_id=$1 AND f.title_id=o.title_id`,
      [id, titles],
    );
}

const filter = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

// The streaming fixture titles: Night Crossing on Netflix, Night Harbor on
// AMC+, Night Orchard free on Tubi, Night Market on HBO Max, and Night Signal,
// whose availability cannot be loaded. The first test's own Night Archive has
// older Netflix availability.
const archive = "movie:939313";
const wanted = [
  "movie:939103",
  "tv:939102",
  "tv:939105",
  "movie:939101",
  "movie:939104",
  archive,
];

test("Want to watch opens from own and friends' profiles, lists every title with a My services filter, and follows friendship", async ({
  page,
  signIn,
  member,
}) => {
  await signIn(page, "wantviewer", { displayName: "Vera Viewer" });
  const owner = await member("wantowner", { displayName: "Wren Owner" });
  const path = "/people/wantowner/want-to-watch";
  const links = page.locator(".profile-link");
  const link = page.getByRole("link", { name: "Want to watch", exact: true });
  const heading = page.getByRole("heading", {
    level: 1,
    name: "Want to watch",
    exact: true,
  });

  // A member who is not a friend gets neither the links nor the lists.
  await page.goto("/people/wantowner");
  await expect(
    page.getByRole("button", { name: "Send friend request" }),
  ).toBeVisible();
  await expect(links).toHaveCount(0);
  for (const list of ["want-to-watch", "watching", "recommends"])
    expect(
      (
        await page.request.get(
          `/api/screenr/screen?path=${encodeURIComponent(`/people/wantowner/${list}`)}`,
        )
      ).status(),
    ).toBe(404);

  // The viewer's own profile links to their lists, in order.
  await page.goto("/people/wantviewer");
  await expect(links).toHaveText(["Want to watch", "Watching", "Recommends"]);
  await link.click();
  await expect(page).toHaveURL("/people/wantviewer/want-to-watch");
  await expect(heading).toBeVisible();
  await expect(page).toHaveTitle("Want to watch · Vera Viewer · Screenr");
  await expect(
    page.getByRole("heading", { name: "No Want to watch titles yet." }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: "Find a title", exact: true }),
  ).toBeVisible();

  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name,fetched_at) VALUES($1,'movie',939313,'Night Archive',now())",
    [archive],
  );
  await db.query(
    `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
    VALUES($1,'US',$2,now()-interval '2 days',now()+interval '1 day')`,
    [
      archive,
      {
        link: null,
        providers: {
          flatrate: [
            { provider_id: 8, provider_name: "Netflix", logo_path: null },
          ],
        },
      },
    ],
  );
  await prepareFriendship(page, owner);
  await post(page, "streaming-services", { serviceIds: ["service:netflix"] });
  await post(owner, "streaming-services", {
    serviceIds: ["service:amc-plus"],
  });
  for (const title of wanted)
    await post(owner, "activity", {
      title,
      field: "want_to_watch",
      value: true,
    });
  await newestFirst(owner, wanted);

  // A friend's profile stacks the links as full-width rows, and the first
  // opens from the keyboard.
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/people/wantowner");
  await expect(links).toHaveText(["Want to watch", "Watching", "Recommends"]);
  const rows = await links.evaluateAll((elements) =>
    elements.map((element) => {
      const { left, top, width } = element.getBoundingClientRect();
      return { left, top, width };
    }),
  );
  // As wide as the Friends list beneath them.
  const full = await page
    .locator(".profile-friends")
    .evaluate((element) => element.getBoundingClientRect().width);
  for (const [index, row] of rows.entries()) {
    expect(row.left).toBe(rows[0].left);
    expect(row.width).toBe(full);
    if (index) expect(row.top).toBeGreaterThan(rows[index - 1].top);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.screenshot({ path: ".cache/profile-lists-profile-320.png" });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(path);
  await expect(heading).toBeVisible();
  await expect(page).toHaveTitle("Want to watch · Wren Owner · Screenr");
  await expect(
    page.getByText("Titles Wren Owner wants to watch, newest first."),
  ).toBeVisible();
  const list = page.getByRole("region", {
    name: "Want to watch titles",
    exact: true,
  });
  const listed = list.getByRole("heading", { level: 2 });
  const count = page.locator(".watch-together-count");
  const unknownNote = page.getByText(/unknown viewing options/);
  // Every title appears newest first, marking the viewer's Netflix and never
  // the owner's AMC+.
  await expect(listed).toHaveText([
    "Night Orchard",
    "Night Harbor",
    "Night Signal",
    "Night Crossing",
    "Night Market",
    "Night Archive",
  ]);
  await expect(count).toHaveText("6 titles");
  const card = (name: string) =>
    list.getByRole("link").filter({ hasText: name });
  await expect(
    card("Night Orchard").getByText("Free on Tubi TV", { exact: true }),
  ).toBeVisible();
  await expect(
    card("Night Crossing").getByText("On Netflix ✓", { exact: true }),
  ).toBeVisible();
  await expect(
    card("Night Harbor").getByText("On AMC+", { exact: true }),
  ).toBeVisible();
  await expect(
    card("Night Signal").getByText("Viewing options unknown."),
  ).toBeVisible();
  await expect(
    card("Night Archive").getByText("Older availability. Check title details."),
  ).toBeVisible();
  await expect(
    card("Night Crossing").getByText(/Older availability/),
  ).toHaveCount(0);
  await expect(unknownNote).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: /Save your streaming services/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Want to watch/ })).toHaveCount(
    0,
  );

  // My services starts off and works from the keyboard, keeping newest
  // first. It leaves out titles whose viewing options are unknown and says
  // how many.
  const myServices = filter(page, "My services");
  await expect(myServices).toHaveAttribute("aria-pressed", "false");
  await expect(myServices).toBeEnabled();
  await myServices.focus();
  await page.keyboard.press("Enter");
  await expect(myServices).toHaveAttribute("aria-pressed", "true");
  await expect(listed).toHaveText([
    "Night Orchard",
    "Night Crossing",
    "Night Archive",
  ]);
  await expect(count).toHaveText("3 titles on your services or free");
  await expect(unknownNote).toHaveText(
    "1 title has unknown viewing options. Turn off My services to see it.",
  );

  // The title-type filter narrows the same list. Night Signal is a show, so
  // Movies hides no unknown title.
  await expect(filter(page, "All")).toHaveAttribute("aria-pressed", "true");
  await filter(page, "Movies").focus();
  await page.keyboard.press("Enter");
  await expect(filter(page, "Movies")).toHaveAttribute("aria-pressed", "true");
  await expect(listed).toHaveText([
    "Night Orchard",
    "Night Crossing",
    "Night Archive",
  ]);
  await expect(unknownNote).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(filter(page, "TV")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(list).toHaveCount(0);
  await expect(
    page.getByRole("heading", {
      name: "No TV shows on your services or free.",
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Turn off My services to see all TV shows."),
  ).toBeVisible();
  await expect(count).toHaveText("0 titles on your services or free");
  await expect(unknownNote).toBeVisible();

  // A failed read hides the list but keeps both filters.
  await page.route("**/api/screenr/screen?**", (route) =>
    route.fulfill({ status: 503, json: { error: "Refresh unavailable." } }),
  );
  await expect(page.getByRole("main").locator(".error")).toContainText(
    "Refresh unavailable.",
  );
  await expect(myServices).toHaveCount(0);
  await page.unroute("**/api/screenr/screen?**");
  await expect(filter(page, "TV")).toHaveAttribute("aria-pressed", "true");
  await expect(myServices).toHaveAttribute("aria-pressed", "true");
  await expect(list).toHaveCount(0);
  await myServices.click();
  await expect(listed).toHaveText(["Night Harbor", "Night Signal"]);
  await expect(count).toHaveText("2 titles");
  await filter(page, "All").click();

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: `.cache/profile-lists-want-to-watch-${width}.png`,
      fullPage: true,
    });
  }

  // Selecting a title opens its page, and Back returns to the list.
  await card("Night Crossing").press("Enter");
  await expect(page).toHaveURL("/titles/movie/939101");
  await page.goBack();
  await expect(listed).toHaveCount(6);
  await expect(myServices).toHaveAttribute("aria-pressed", "false");

  // Refreshes drop a title moved off Want to watch, and follow the viewer's
  // services: without any, only free titles count, and the page says why.
  await post(owner, "activity", {
    title: "movie:939103",
    field: "want_to_watch",
    value: false,
  });
  await expect(listed).toHaveCount(5);
  await expect(listed.first()).toHaveText("Night Harbor");
  await myServices.click();
  await expect(listed).toHaveText(["Night Crossing", "Night Archive"]);
  await post(page, "streaming-services", { serviceIds: [] });
  await expect(
    page.getByRole("heading", { name: "No titles on your services or free." }),
  ).toBeVisible();
  await expect(list).toHaveCount(0);
  const prompt = page.getByRole("link", {
    name: "Save your streaming services to see what you can watch right now.",
    exact: true,
  });
  await expect(prompt).toHaveAttribute("href", "/account#streaming-services");
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({
    path: ".cache/profile-lists-nothing-390.png",
    fullPage: true,
  });

  // Unfriending ends access on the next read.
  await post(owner, "relationship", {
    target: await userId(page),
    action: "remove",
  });
  await expect(
    page.locator(".error").filter({ hasText: "Want to watch not found." }),
  ).toBeVisible();
  await expect(myServices).toHaveCount(0);
  expect((await page.reload())?.status()).toBe(404);
  await page.goto("/people/wantowner");
  await expect(
    page.getByRole("button", { name: "Send friend request" }),
  ).toBeVisible();
  await expect(links).toHaveCount(0);
});

test("Watching and Recommends list a friend's titles with the My services filter, marking Caught up shows", async ({
  page,
  signIn,
  member,
}) => {
  await signIn(page, "listviewer", { displayName: "Lena Viewer" });
  const owner = await member("listowner", { displayName: "Lior Owner" });

  // The viewer's own empty lists say so.
  await page.goto("/people/listviewer");
  await page.getByRole("link", { name: "Watching", exact: true }).click();
  await expect(page).toHaveURL("/people/listviewer/watching");
  await expect(page).toHaveTitle("Watching · Lena Viewer · Screenr");
  await expect(
    page.getByRole("heading", { name: "No Watching titles yet." }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "When you mark a title Watching or Caught up, it appears here.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Save your streaming services/ }),
  ).toBeVisible();
  await page.goto("/people/listviewer/recommends");
  await expect(page).toHaveTitle("Recommends · Lena Viewer · Screenr");
  await expect(
    page.getByRole("heading", { name: "No recommended titles yet." }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: "Find a title", exact: true }),
  ).toBeVisible();

  await prepareFriendship(page, owner);
  await post(page, "streaming-services", { serviceIds: ["service:netflix"] });
  for (const [title, status] of [
    ["tv:939102", "caught_up"],
    ["movie:939101", "watching"],
    ["tv:939105", "watching"],
    ["movie:939104", "finished"],
  ])
    await post(owner, "watch-status", { title, status });
  for (const title of ["movie:939104", "movie:939101", "movie:939103"])
    await post(owner, "activity", { title, field: "recommended", value: true });
  await newestFirst(owner, [
    "tv:939102",
    "movie:939104",
    "movie:939101",
    "tv:939105",
    "movie:939103",
  ]);

  // Watching lists Watching titles and Caught up shows together, marking
  // the Caught up one, and opens from the friend's profile.
  await page.goto("/people/listowner");
  await page.getByRole("link", { name: "Watching", exact: true }).click();
  await expect(page).toHaveURL("/people/listowner/watching");
  await expect(page).toHaveTitle("Watching · Lior Owner · Screenr");
  await expect(
    page.getByRole("heading", { level: 1, name: "Watching", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Titles Lior Owner is watching or caught up on, newest first.",
    ),
  ).toBeVisible();
  const watching = page.getByRole("region", { name: "Watching titles" });
  await expect(watching.getByRole("heading", { level: 2 })).toHaveText([
    "Night Harbor",
    "Night Crossing",
    "Night Signal",
  ]);
  await expect(watching.locator(".title-mark")).toHaveText(["Caught up"]);
  await expect(
    watching
      .getByRole("link")
      .filter({ hasText: "Night Harbor" })
      .locator(".title-mark"),
  ).toHaveText("Caught up");
  await expect(page.locator(".watch-together-count")).toHaveText("3 titles");
  await filter(page, "My services").click();
  await expect(watching.getByRole("heading", { level: 2 })).toHaveText([
    "Night Crossing",
  ]);
  await expect(
    page.getByText(
      "1 title has unknown viewing options. Turn off My services to see it.",
    ),
  ).toBeVisible();
  await filter(page, "TV").click();
  await expect(
    page.getByRole("heading", {
      name: "No TV shows on your services or free.",
    }),
  ).toBeVisible();
  await filter(page, "My services").click();
  await expect(watching.getByRole("heading", { level: 2 })).toHaveText([
    "Night Harbor",
    "Night Signal",
  ]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.screenshot({
    path: ".cache/profile-lists-watching-320.png",
    fullPage: true,
  });

  // Recommends lists the friend's Recommends newest first, and a title
  // opens its page.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/people/listowner");
  await page.getByRole("link", { name: "Recommends", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/people/listowner/recommends");
  await expect(page).toHaveTitle("Recommends · Lior Owner · Screenr");
  await expect(
    page.getByText("Titles Lior Owner recommends, newest first."),
  ).toBeVisible();
  const recommends = page.getByRole("region", { name: "Recommended titles" });
  await expect(recommends.getByRole("heading", { level: 2 })).toHaveText([
    "Night Market",
    "Night Crossing",
    "Night Orchard",
  ]);
  await expect(recommends.locator(".title-mark")).toHaveCount(0);
  await filter(page, "My services").click();
  await expect(recommends.getByRole("heading", { level: 2 })).toHaveText([
    "Night Crossing",
    "Night Orchard",
  ]);
  await expect(page.getByText(/unknown viewing options/)).toHaveCount(0);
  await recommends
    .getByRole("link")
    .filter({ hasText: "Night Orchard" })
    .click();
  await expect(page).toHaveURL("/titles/movie/939103");
});
