import { expect, type Page } from "@playwright/test";
import { apiWrite } from "./busy-writes";
import { db } from "./database-fixture";
import { prepareFriendship } from "./member-fixture";
import { test } from "./monitored-test";
import { holdScripts } from "./page-loads";

// Holds React's start until a second after each page's load event, as a busy
// machine can. React schedules its work with messages, which wait meanwhile.
async function holdReact(page: Page) {
  await page.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    const held: (() => void)[] = [];
    let holding = true;
    MessagePort.prototype.postMessage = function (...args: unknown[]) {
      const send = () => void Reflect.apply(post, this, args);
      if (holding) held.push(send);
      else send();
    };
    addEventListener("load", () =>
      setTimeout(() => {
        holding = false;
        for (const send of held) send();
      }, 1000),
    );
  });
}

test("a page load ends once the page answers a key press", async ({
  page,
  signIn,
}) => {
  await signIn(page, "interactiveload");
  await holdReact(page);
  const bell = page.getByRole("button", { name: /^Notifications/ });
  // Neither focus nor a key press waits for a control, so each load must.
  const answers = async () => {
    await bell.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
  };
  await page.goto("/people");
  await answers();
  await page.reload();
  await answers();
  await page.goto("/account");
  await answers();
  await page.goBack();
  await answers();
  await page.goForward();
  await answers();
});

test("server-rendered buttons wait for the page to answer them", async ({
  member,
}) => {
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name,overview,release_date) VALUES
    ('movie:998391','movie',998391,'Slow Harbor','A fictional film.','2021-03-04')
    ON CONFLICT DO NOTHING`);
  const owner = await member("slowowner", { displayName: "Maya Owner" });
  const page = await member("slowreader", { serviceWorkers: "block" });
  await prepareFriendship(owner, page);
  const discuss = async (body: string, spoiler: boolean) =>
    (
      await apiWrite(owner, "title-comment", {
        title: "movie:998391",
        body,
        spoiler,
      })
    ).id as string;
  await discuss("A covered discussion.", true);
  const conversation = await discuss("An open discussion.", false);
  const comment = async (body: string, spoiler = false, replyTo?: string) =>
    (await apiWrite(owner, "comment", { conversation, body, spoiler, replyTo }))
      .id as string;
  await comment("The first comment, which the preview leaves out.");
  const parent = await comment("A comment with a reply.");
  await comment("The reply.", false, parent);
  await comment("A covered comment.", true);
  await comment("The last comment.");
  await apiWrite(owner, "discussion-post", {
    body: "Slow Harbor's ending is a dream.",
    spoiler: true,
    mentions: [
      { type: "title", start: 0, length: 11, titleId: "movie:998391" },
    ],
  });

  const discussion = [
    "Contains spoilers · Reveal discussion",
    "Contains spoilers · Reveal comment",
    "Show earlier comments (1)",
    "View 1 reply",
  ];
  for (const { path, names } of [
    { path: "/", names: discussion },
    {
      path: "/titles/movie/998391",
      names: [...discussion, "Contains spoilers · Reveal excerpt"],
    },
    { path: "/people", names: ["Find"] },
    // Without a friend to watch with, the page is an error.
    { path: "/watch-together", names: ["Try again"] },
  ]) {
    const buttons = names.map((name) =>
      page.getByRole("button", { name, exact: true }).first(),
    );
    const release = await holdScripts(page);
    try {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      for (const button of buttons) await expect(button).toBeVisible();
      await expect(
        page.locator("button:enabled").filter({ visible: true }),
        `${path} should show no enabled button yet`,
      ).toHaveText([]);
    } finally {
      release();
    }
    for (const button of buttons) await expect(button).toBeEnabled();
  }
});
