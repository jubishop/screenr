import { expect, type Page } from "@playwright/test";
import { browserConfig } from "../../scripts/browser-config";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { prepareFriendship, userId } from "./member-fixture";

// Title mentions in the web composers and the mentioned-in cards on the
// mentioned title's page (docs/title-feed.md#mentions,
// docs/title-feed.md#mentioned-in-cards). The application tests cover which
// titles each writer can mention, saving, and who sees each card; these
// cover the composer's # list, the title link, and the card, with its link
// and spoiler cover.

const suggestions = (page: Page) =>
  page.getByRole("listbox", { name: "Titles to mention" });
const names = (page: Page) =>
  suggestions(page).locator(".mention-suggestion-name");

test("# lists the writer's titles, most recent first, and the mentioned title's page shows a card that opens the post", async ({
  member,
}) => {
  test.setTimeout(120_000);
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name,overview,release_date) VALUES
    ('movie:998371','movie',998371,'Lumen Drift','A fictional film.','2020-05-01'),
    ('tv:998372','tv',998372,'Harbor Watch','A fictional show.','2023-01-15'),
    ('movie:998373','movie',998373,'Lumen Gate','A fictional film.','2019-02-02')
    ON CONFLICT DO NOTHING`);
  const writer = await member("titlementioner", { displayName: "Maya Writer" });
  const reader = await member("titlementionreader", {
    displayName: "Ben Ortiz",
  });
  await prepareFriendship(writer, reader);
  // Maya ruled out Lumen Drift, then Harbor Watch; she never touched Lumen
  // Gate.
  await db.query(
    `INSERT INTO not_interested(user_id,title_id,created_at) VALUES
      ($1,'movie:998371',now()-interval '2 days'),($1,'tv:998372',now()-interval '1 day')`,
    [await userId(writer)],
  );

  await writer
    .getByRole("button", { name: "Start a conversation", exact: true })
    .click();
  const composer = writer.getByRole("form", { name: "New post" });
  const field = composer.getByLabel("Your post", { exact: true });
  await field.pressSequentially("Tonight: #");
  await expect(names(writer)).toHaveText(["Harbor Watch", "Lumen Drift"]);
  await expect(
    suggestions(writer).getByRole("option", { name: /Harbor Watch/ }),
  ).toContainText("TV show · 2023");
  await field.pressSequentially("lum");
  await expect(names(writer)).toHaveText(["Lumen Drift"]);
  await field.press("Enter");
  await expect(field).toHaveValue("Tonight: Lumen Drift ");
  await field.pressSequentially("with snacks.");
  await composer.getByRole("button", { name: "Post", exact: true }).click();
  await expect(composer).toHaveCount(0);

  // The post links the title's name to its page.
  const post = writer
    .locator("[data-item-id]")
    .filter({ hasText: "Tonight: Lumen Drift" });
  const link = post.locator(".comment-body a.mention");
  await expect(link).toHaveText("Lumen Drift");
  await expect(link).toHaveAttribute("href", "/titles/movie/998371");
  const id = await post.getAttribute("data-item-id");

  // Ben, Maya's friend, sees a card on the title's page whose place opens
  // the post on the friends feed.
  await reader.goto("/titles/movie/998371");
  const card = reader.locator(`#mention-${id}`);
  await expect(card).toContainText(
    "Maya Writer mentioned Lumen Drift in a post",
  );
  await expect(card.locator(".mention-card-excerpt")).toHaveText(
    "Tonight: Lumen Drift with snacks.",
  );
  await card.getByRole("link", { name: "in a post", exact: true }).click();
  await expect(reader).toHaveURL(new RegExp(`/\\?item=${id}$`));

  // A spoiler-flagged post's card covers its excerpt until revealed.
  const body = "Lumen Drift's ending is a dream.";
  const response = await writer.request.post("/api/screenr/discussion-post", {
    headers: { Origin: browserConfig.baseURL },
    data: {
      body,
      spoiler: true,
      mentions: [
        { type: "title", start: 0, length: 11, titleId: "movie:998371" },
      ],
    },
  });
  expect(response.status()).toBe(200);
  const spoiler = (await response.json()).id as string;
  await reader.goto("/titles/movie/998371");
  const covered = reader.locator(`#mention-${spoiler}`);
  await expect(covered.locator(".mention-card-excerpt")).toHaveCount(0);
  await covered
    .getByRole("button", { name: "Contains spoilers · Reveal excerpt" })
    .click();
  await expect(covered.locator(".mention-card-excerpt")).toHaveText(body);
});
