import { expect, type Locator, type Page } from "@playwright/test";

// Doubles the size of all the text in `area`, as a browser's text setting
// does.
export const doubleText = (area: Locator) =>
  area.evaluate((root) => {
    const sizes = [root, ...root.querySelectorAll<HTMLElement>("*")].map(
      (element) => [element, parseFloat(getComputedStyle(element).fontSize)],
    ) as [HTMLElement, number][];
    for (const [element, size] of sizes)
      element.style.fontSize = `${size * 2}px`;
  });

// No text in `area` is cut off, by its own box or by the page's edge. A photo,
// or the letter in its place, keeps its size at any text size.
export async function expectWhole(page: Page, area: Locator, width: number) {
  const cut = await area.evaluate((root) =>
    [root, ...root.querySelectorAll<HTMLElement>("*")]
      .filter(
        (element) =>
          !element.closest(".pick-photos, .avatar, svg") &&
          (element.scrollWidth > element.clientWidth + 1 ||
            element.scrollHeight > element.clientHeight + 1) &&
          getComputedStyle(element).display !== "inline",
      )
      .map((element) => element.outerHTML),
  );
  expect(cut).toEqual([]);
  const box = (await area.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
}
