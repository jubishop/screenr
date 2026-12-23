import { expect, type Page } from "@playwright/test";
import { test } from "./monitored-test";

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
