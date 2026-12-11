import { expect, type Locator, type Page } from "@playwright/test";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { friend, person, prepareFriendship, userId } from "./member-fixture";

// Friend mentions in the web composers (docs/title-feed.md#mentions). The
// application tests cover who can be mentioned, saving, rendering, and the
// notification rules; these cover the composer's list and keyboard, a
// picked mention editing as one unit, and the links that posts, replies,
// and reviews show.

const suggestions = (page: Page) =>
  page.getByRole("listbox", { name: "Friends to mention" });
const option = (page: Page, name: RegExp) =>
  suggestions(page).getByRole("option", { name });
// The names the list shows, in order.
const names = (page: Page) =>
  suggestions(page).locator(".mention-suggestion-name");
// The mention links in an entry's own text or a reply's.
const links = (scope: Locator) => scope.locator(".comment-body a.mention");

test("@ lists the friends who can read the conversation, picks one by keyboard or click, and edits it as one unit", async ({
  member,
}) => {
  test.setTimeout(120_000);
  const writer = await member("mentionwriter", { displayName: "Maya Writer" });
  const ben = await member("mentionben", { displayName: "Ben Ortiz" });
  await prepareFriendship(writer, ben);
  const [writerId, benId] = await Promise.all([userId(writer), userId(ben)]);
  // Cam is Maya's friend, Eve only Ben's, and Dee no one's.
  const cam = await person("mentioncam", "Cam Rivera");
  const eve = await person("mentioneve", "Eve Stone");
  await person("mentiondee", "Dee Park");
  await friend(writerId, cam);
  await friend(benId, eve);

  await writer
    .getByRole("button", { name: "Start a conversation", exact: true })
    .click();
  const composer = writer.getByRole("form", { name: "New post" });
  const field = composer.getByLabel("Your post", { exact: true });
  await field.pressSequentially("Movie night with @");
  // Every friend, by display name, with their username.
  await expect(names(writer)).toHaveText(["Ben Ortiz", "Cam Rivera"]);
  await expect(option(writer, /Cam Rivera/)).toContainText("@mentioncam");
  await expect(field).toHaveAttribute(
    "aria-activedescendant",
    (await option(writer, /Ben Ortiz/).getAttribute("id"))!,
  );
  await field.pressSequentially("or");
  // "or" starts Ben's last name, and no word of Cam's.
  await expect(names(writer)).toHaveText(["Ben Ortiz"]);
  await field.press("Enter");
  await expect(suggestions(writer)).toHaveCount(0);
  await expect(field).toHaveValue("Movie night with Ben Ortiz ");
  await expect(field).toBeFocused();

  // Someone who isn't a friend never shows.
  const answered = writer.waitForResponse(
    (response) =>
      response.url().includes("/api/screenr/mention-suggestions") &&
      response.url().endsWith("q=de"),
  );
  await field.pressSequentially("and @de");
  expect(await (await answered).json()).toEqual({ suggestions: [] });
  await expect(suggestions(writer)).toHaveCount(0);
  for (let i = 0; i < 3; i++) await field.press("Backspace");
  await field.pressSequentially("@mentionc");
  await option(writer, /Cam Rivera/).click();
  await expect(field).toHaveValue("Movie night with Ben Ortiz and Cam Rivera ");
  await expect(field).toBeFocused();

  // Deleting into a mention removes all of it.
  await field.press("Backspace");
  await field.press("Backspace");
  await expect(field).toHaveValue("Movie night with Ben Ortiz and ");
  // Escape closes the list, and arrows move through it.
  await field.pressSequentially("@");
  await expect(suggestions(writer)).toBeVisible();
  await field.press("Escape");
  await expect(suggestions(writer)).toHaveCount(0);
  await expect(composer).toBeVisible();
  await field.press("Backspace");
  await field.pressSequentially("@");
  await expect(names(writer)).toHaveText(["Ben Ortiz", "Cam Rivera"]);
  await field.press("ArrowDown");
  await field.press("Tab");
  await expect(field).toHaveValue("Movie night with Ben Ortiz and Cam Rivera ");
  // Typing inside a mention turns it back into plain text.
  await field.evaluate((node: HTMLTextAreaElement) => {
    const at = node.value.indexOf("Rivera");
    node.setSelectionRange(at, at);
  });
  await field.pressSequentially("de ");
  await expect(field).toHaveValue(
    "Movie night with Ben Ortiz and Cam de Rivera ",
  );
  await composer.getByRole("button", { name: "Post", exact: true }).click();
  await expect(composer).toHaveCount(0);

  // The post links Ben's name to his profile, and Cam's is plain text.
  const post = writer
    .locator("[data-item-id]")
    .filter({ hasText: "Movie night with" });
  await expect(post.locator(".comment-body")).toHaveText(
    "Movie night with Ben Ortiz and Cam de Rivera",
  );
  await expect(links(post)).toHaveText(["Ben Ortiz"]);
  const id = await post.getAttribute("data-item-id");

  // Ben's bell says where he was mentioned, and the post's link opens his
  // profile.
  await ben.reload();
  await ben.getByRole("button", { name: /^Notifications/ }).click();
  const panel = ben.getByRole("dialog", { name: "Notifications" });
  await expect(
    panel.getByText("Maya Writer mentioned you in a post."),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Close notifications" }).click();
  const seen = ben.locator(`[data-item-id="${id}"]`);
  await links(seen).click();
  await expect(ben).toHaveURL(/\/people\/mentionben$/);

  // On Maya's post, Ben's @ lists only his friends who can read it: Maya,
  // not Eve.
  await ben.goto("/");
  await seen.getByRole("button", { name: "Comment", exact: true }).click();
  const reply = seen.getByLabel("Add your reply", { exact: true });
  await reply.pressSequentially("Count me in, @");
  await expect(names(ben)).toHaveText(["Maya Writer"]);
  await reply.press("Enter");
  await seen.getByRole("button", { name: "Post reply", exact: true }).click();
  const answer = seen
    .locator(".comment")
    .filter({ hasText: "Count me in, Maya Writer" });
  await expect(links(answer)).toHaveText(["Maya Writer"]);
  await expect(links(answer)).toHaveAttribute("href", "/people/mentionwriter");
});

test("a review's mentions link to the friend, and editing keeps them", async ({
  member,
}) => {
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name,overview,release_date) VALUES
    ('movie:998366','movie',998366,'Harbor Lights','A fictional film.','2021-03-01')
    ON CONFLICT DO NOTHING`);
  const writer = await member("mentionreviewer", { displayName: "Ana Reyes" });
  const reader = await member("mentionrevfriend", { displayName: "Theo Lane" });
  await prepareFriendship(writer, reader);
  await writer.goto("/titles/movie/998366");
  await writer
    .getByRole("button", { name: "Rate or review", exact: true })
    .click();
  const form = writer.getByRole("form", { name: "Your review" });
  const text = form.getByRole("textbox", { name: "Your review (optional)" });
  await text.pressSequentially("For @th");
  await expect(names(writer)).toHaveText(["Theo Lane"]);
  await text.press("Enter");
  await text.pressSequentially("and anyone who loves boats.");
  await form.getByRole("button", { name: "Save review", exact: true }).click();
  await expect(form).toHaveCount(0);
  const review = writer
    .locator(".feed-entry")
    .filter({ hasText: "For Theo Lane and anyone" });
  await expect(links(review)).toHaveText(["Theo Lane"]);

  // The editor starts from the saved mentions, so an edit elsewhere keeps
  // them.
  await writer
    .getByRole("button", { name: "Edit your review", exact: true })
    .click();
  await expect(text).toHaveValue("For Theo Lane and anyone who loves boats.");
  await text.evaluate((node: HTMLTextAreaElement) =>
    node.setSelectionRange(node.value.length, node.value.length),
  );
  await text.pressSequentially(" Bring snacks.");
  await form.getByRole("button", { name: "Save review", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(review.locator(".comment-body")).toHaveText(
    "For Theo Lane and anyone who loves boats. Bring snacks.",
  );
  await expect(links(review)).toHaveText(["Theo Lane"]);
  await expect(links(review)).toHaveAttribute(
    "href",
    "/people/mentionrevfriend",
  );

  // Retyping a selected part of a name keeps what was typed and makes the
  // name plain text.
  await writer
    .getByRole("button", { name: "Edit your review", exact: true })
    .click();
  await text.evaluate((node: HTMLTextAreaElement) => {
    const at = node.value.indexOf("Theo");
    node.setSelectionRange(at, at + "Theo".length);
  });
  await text.pressSequentially("Theodore");
  await expect(text).toHaveValue(
    "For Theodore Lane and anyone who loves boats. Bring snacks.",
  );
  await form.getByRole("button", { name: "Save review", exact: true }).click();
  await expect(form).toHaveCount(0);
  const retyped = writer
    .locator(".feed-entry")
    .filter({ hasText: "For Theodore Lane and anyone" });
  await expect(retyped.locator(".comment-body")).toHaveText(
    "For Theodore Lane and anyone who loves boats. Bring snacks.",
  );
  await expect(links(retyped)).toHaveCount(0);
});
