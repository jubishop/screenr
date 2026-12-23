import {
  expect,
  type BrowserContext,
  type Page,
  type Response,
} from "@playwright/test";

const interactive = "data-page-interactive";

// Makes each page load a test asks for end once the page answers input. The
// server's HTML shows controls that React answers only later, which can be
// after the load event on a busy machine. Until then the controls are
// disabled, which a click waits out, but focus and key presses do nothing, so
// the test would wait for a result that never comes (#1015).
export async function loadUntilInteractive(context: BrowserContext) {
  await context.addInitScript((attribute) => {
    const mark = () => document.documentElement.setAttribute(attribute, "");
    const page = window as unknown as Record<string, unknown> & {
      commits: number;
    };
    // `next dev` renders its own tools in roots besides the page's.
    type Root = { containerInfo: Node };
    page.commits = 0;
    // React reports to the DevTools hook, also in production builds. Its
    // report after a commit's effects follows the render those effects cause,
    // which enables the controls that `useInteractive` disables.
    page.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      onScheduleFiberRoot: () => {},
      onCommitFiberRoot: (_: number, root: Root) => {
        if (root.containerInfo === document) page.commits++;
      },
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: (_: number, root: Root) => {
        if (root.containerInfo === document) mark();
      },
      checkDCE: () => {},
    };
    // A page that Next.js didn't render, such as the offline page, has no
    // React to wait for.
    document.addEventListener("DOMContentLoaded", () => {
      if (!("__next_f" in window)) mark();
    });
  }, interactive);
  context.on("page", (page) => {
    page.goto = untilInteractive(page, page.goto);
    page.reload = untilInteractive(page, page.reload);
    page.goBack = untilInteractive(page, page.goBack);
    page.goForward = untilInteractive(page, page.goForward);
  });
}

// A load with its own `waitUntil`, such as "commit", ends there instead, for a
// test of the page before it answers input.
function untilInteractive<Arguments extends unknown[]>(
  page: Page,
  load: (...args: Arguments) => Promise<Response | null>,
) {
  return async (...args: Arguments) => {
    const response = await Reflect.apply(load, page, args);
    const options = args.at(-1) as { waitUntil?: string } | string | undefined;
    if (typeof options !== "object" || !options.waitUntil)
      await expect(
        page.locator("html"),
        "the loaded page should answer input",
      ).toHaveAttribute(interactive);
    return response;
  };
}

// How many times React has rendered the page since it loaded, which shows
// whether a refresh rendered it again.
export const commits = (page: Page) =>
  page.evaluate(() => (window as unknown as { commits: number }).commits);
