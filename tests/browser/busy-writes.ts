import { expect, type Page } from "@playwright/test";
import { browserConfig } from "../../scripts/browser-config";

// A domain write waits at most two seconds for the shared write lock, then
// changes nothing and fails with this message
// (docs/data-and-access.md#write-lock-and-refresh-behavior). Test setup takes
// that lock beside the other worker's setup and the application's writes, and
// a loaded CI runner once stretched their holds past two seconds, failing a
// member's setup before its test began (#725). Setup therefore tries a busy
// write again; the application keeps its bound.
const busyMessage = "Screenr is busy. Please try again.";

// How long setup keeps trying, as long as the suite's expect timeout in
// playwright.config.ts: it only ends a hang, and still names the busy write
// before the test timeout would.
const hang = 60_000;

const isBusy = (error: unknown) =>
  error instanceof Error &&
  error.message === busyMessage &&
  (error as { status?: unknown }).status === 503;

// Runs `write`, and again while it fails as busy, until `hang` has passed.
async function retryBusy<T>(write: () => Promise<T>): Promise<T> {
  const deadline = performance.now() + hang;
  for (;;) {
    try {
      return await write();
    } catch (error) {
      if (!isBusy(error) || performance.now() > deadline) throw error;
    }
  }
}

// Sends a request, and again while the API answers it as busy, as the server
// function behind it fails. Any other answer, such as a proxy's error page,
// returns for the caller to check.
export async function retryBusyRequest<
  R extends { status(): number; json(): Promise<unknown> },
>(send: () => Promise<R>): Promise<R> {
  return retryBusy(async () => {
    const response = await send();
    if (response.status() !== 503) return response;
    const body = (await response.json().catch(() => undefined)) as
      { error?: unknown } | undefined;
    if (body?.error !== busyMessage) return response;
    throw Object.assign(new Error(busyMessage), { status: 503 });
  });
}

// Sends `data` to the API's `action` as `page`'s member, and again while the
// API answers it as busy, returning the response, a refusal included, for the
// caller to check. Browser tests send every API write through it or apiWrite
// (tests/app/browser-harness.test.ts).
export function sendWrite(page: Page, action: string, data?: unknown) {
  return retryBusyRequest(() =>
    page.request.post(`/api/screenr/${action}`, {
      headers: { Origin: browserConfig.baseURL },
      data,
    }),
  );
}

// Sends a write that must succeed, as sendWrite does, and returns the
// response's body.
export async function apiWrite(page: Page, action: string, data?: unknown) {
  const response = await sendWrite(page, action, data);
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// A server module whose functions each try a busy write again, for test setup
// that writes through server functions. Every browser test module loads
// server modules this way (tests/app/browser-harness.test.ts). A function
// that returns no promise, such as a hash, returns as it does.
export function retryBusyWrites<M extends object>(module: M): M {
  return Object.fromEntries(
    Object.entries(module).map(([name, value]) => [
      name,
      typeof value === "function"
        ? (...args: unknown[]) => {
            const result = value(...args);
            return result instanceof Promise
              ? result.catch((error: unknown) => {
                  if (!isBusy(error)) throw error;
                  return retryBusy(() => value(...args));
                })
              : result;
          }
        : value,
    ]),
  ) as M;
}
