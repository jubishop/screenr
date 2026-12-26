import { expect, type Locator } from "@playwright/test";

// The More actions button and menu of a feed entry or a For you card, whose
// names also have its title's. They hold the actions that its action line
// doesn't.
const name = /^More actions(?: for .+)?$/;
export const entryMenuButton = (entry: Locator) =>
  entry.getByRole("button", { name });
export const entryMenu = (entry: Locator) => entry.getByRole("menu", { name });

// An open menu's action. Recommend, or "Recommended", is a checkbox.
export const entryMenuItem = (entry: Locator, name: string) =>
  entryMenu(entry).getByRole(
    name.startsWith("Recommend") ? "menuitemcheckbox" : "menuitem",
    { name, exact: true },
  );

// Opens the entry's menu and chooses an action, which closes the menu.
export async function chooseEntryAction(entry: Locator, name: string) {
  await entryMenuButton(entry).click();
  await entryMenuItem(entry, name).click();
  await expect(entryMenu(entry)).toHaveCount(0);
}

// Deletes the reader's own post or comment, confirming it.
export async function deleteEntry(entry: Locator) {
  await chooseEntryAction(entry, "Delete");
  await entry
    .getByRole("group", { name: /^Delete / })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
}

// The menu offers exactly these actions, in order; a chosen Recommend reads
// "✓Recommended". Escape closes it and returns focus to its button.
export async function expectEntryActions(entry: Locator, actions: string[]) {
  const button = entryMenuButton(entry);
  await button.click();
  await expect(entryMenu(entry).locator('[role^="menuitem"]')).toHaveText(
    actions,
  );
  await button.press("Escape");
  await expect(entryMenu(entry)).toHaveCount(0);
  await expect(button).toBeFocused();
}
