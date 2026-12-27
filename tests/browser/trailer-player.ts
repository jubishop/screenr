import type { Page } from "@playwright/test";

// The open trailer player, on a title page or over a For you list
// (src/components/title-trailer.tsx).
export const player = (page: Page) => page.locator("iframe");
export const youtubeLink = (page: Page) =>
  page.getByRole("link", { name: "Watch on YouTube", exact: true });
export const fallback = (page: Page) =>
  page.getByText("If the trailer cannot play here, watch it on YouTube.");

// Answers YouTube's player with a page of the test's own, and records the
// referrer each load of it sends.
export async function servePlayer(page: Page) {
  const referrers: string[] = [];
  await page.route("https://www.youtube.com/embed/**", async (route) => {
    referrers.push((await route.request().allHeaders()).referer);
    await route.fulfill({
      contentType: "text/html",
      body: "Trailer player fixture",
    });
  });
  return referrers;
}

// The URL of every request the page sends YouTube from now on.
export function youtubeRequests(page: Page) {
  const urls: string[] = [];
  page.on("request", (request) => {
    const host = new URL(request.url()).hostname;
    if (/(^|\.)(youtube|youtube-nocookie|ytimg|googlevideo)\.com$/.test(host))
      urls.push(request.url());
  });
  return urls;
}

// Artwork that is light at the left and dark at the right.
export const servePosters = (page: Page) =>
  page.route("**/_next/image?**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="#fff"/><rect x="270" width="72" height="513" fill="#000"/></svg>',
    }),
  );
