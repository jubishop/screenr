import type { PoolClient } from "pg";
import { recordKeyUse, type KeyHolder } from "./api-keys";
import { AppError, type OpenConnection } from "./db";
import { logFailure } from "./log";
import { RequestLimited } from "./request-limits";

// Hard limits for API keys, beside the per-second limits in
// request-limits.ts, so scripts that call the member API constantly can't
// slow the apps down (docs/data-and-access.md#api-key-limits, issue #941):
//
// 1. A key runs one request at a time.
// 2. A member's key makes at most `dailyRequestLimit` requests a UTC day.
// 3. All keys together use at most `keyConnectionLimit` of the pool's
//    connections, and no query of theirs runs past `keyQueryLimit`.
//
// Only /api/v1 applies them, so the apps' own requests never count.

export const dailyRequestLimit = 1000;
export const keyConnectionLimit = 2;
// Milliseconds. It is longer than a write's 2-second lock timeout (db.ts), so
// a write that waits that long still answers that Screenr is busy.
export const keyQueryLimit = 3000;
// How long a request waits for its first connection, in milliseconds.
const connectionWait = 1000;
// The Retry-After of an answer that Screenr is busy, in seconds.
export const busyWait = 5;

// The production build can copy this module into several server bundles, so
// the process keeps one of each of these, as request-limits.ts does.
const shared = globalThis as unknown as {
  screenrKeysRunning?: Set<string>;
  screenrKeyDay?: { date: string; used: Map<string, number> };
  screenrKeyConnections?: {
    open: number;
    running: (() => void)[];
    starting: (() => void)[];
  };
};

// The hashes of the keys with a request running.
const running = (shared.screenrKeysRunning ??= new Set<string>());

// Starts a request with the key, or refuses it while another runs. Call the
// function it returns when the request ends. A client that disconnects ends
// its request at once, so its next one isn't refused while the server
// finishes the abandoned work, which still counts toward the connections.
export function startKeyRequest(hash: string, { signal }: Request) {
  if (running.has(hash))
    throw new RequestLimited(
      1,
      "Your API key is still running another request. Send one at a time.",
      "REQUEST_IN_PROGRESS",
    );
  running.add(hash);
  let ended = false;
  const end = () => {
    if (!ended) running.delete(hash);
    ended = true;
  };
  signal.addEventListener("abort", end, { once: true });
  return end;
}

// The current UTC day and each member's requests in it so far. A member it
// lacks, as after a restart, continues from the saved count.
function today() {
  const date = new Date().toISOString().slice(0, 10);
  if (shared.screenrKeyDay?.date !== date)
    shared.screenrKeyDay = { date, used: new Map() };
  return shared.screenrKeyDay;
}
const secondsLeftToday = () =>
  Math.ceil((86_400_000 - (Date.now() % 86_400_000)) / 1000);

// The key's day for one request, which `count` counts and `finish` settles.
export function keyDay({ hash, userId, saved, due }: KeyHolder) {
  const { date, used } = today();
  if (!used.has(userId))
    used.set(userId, saved?.day === date ? saved.requests : 0);
  const requests = () => used.get(userId)!;
  // This request's place in the day, or 0 while it doesn't count.
  let place = 0;
  return {
    // Counts the request, or refuses it once the day's are used up.
    count() {
      if (requests() >= dailyRequestLimit)
        throw new RequestLimited(
          secondsLeftToday(),
          `Your API key has made its ${dailyRequestLimit.toLocaleString("en-US")} requests for today. More start at midnight UTC.`,
          "DAILY_LIMIT_REACHED",
        );
      place = requests() + 1;
      used.set(userId, place);
    },
    // Uncounts a request that its answer refuses, saves the key's use when
    // it is due, and names what is left of the day in the answer's headers.
    // The request's own work is done, so a failed save only logs.
    async finish(response: Response) {
      if (place && [429, 503].includes(response.status)) {
        used.set(userId, requests() - 1);
        place = 0;
      }
      // An abandoned request can end after the day's last one, so only the
      // last one's own place says that the key reached the limit.
      const reached = place === dailyRequestLimit;
      if (reached)
        console.log(
          JSON.stringify({ event: "api key daily limit reached", userId }),
        );
      if (due || reached)
        try {
          await recordKeyUse(hash, date, requests());
        } catch (error) {
          logFailure("api key use not saved", {}, error);
        }
      response.headers.set("Screenr-Daily-Limit", String(dailyRequestLimit));
      response.headers.set(
        "Screenr-Daily-Remaining",
        String(dailyRequestLimit - requests()),
      );
    },
  };
}

// Forgets the day's counts, as a restart does, for tests.
export function forgetKeyDay() {
  delete shared.screenrKeyDay;
}

// The connections that keys' requests hold, and the requests waiting for
// one: those already running, whose turns come first, and those starting.
const connections = (shared.screenrKeyConnections ??= {
  open: 0,
  running: [],
  starting: [],
});

// Waits for one of the keys' connections. Only a request's first wait is
// refused, before it has done anything: refusing a later one could report a
// change that was made as refused.
function connectionTurn(started: boolean) {
  if (connections.open < keyConnectionLimit) {
    connections.open++;
    return;
  }
  return new Promise<void>((resolve, reject) => {
    if (started) {
      connections.running.push(resolve);
      return;
    }
    const start = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      connections.starting.splice(connections.starting.indexOf(start), 1);
      reject(new AppError("Screenr is busy. Please try again.", 503));
    }, connectionWait);
    connections.starting.push(start);
  });
}
function endTurn() {
  const next = connections.running.shift() ?? connections.starting.shift();
  if (next) next();
  else connections.open--;
}

// Takes each connection of one key's request, for withConnections: in its
// turn, and with the keys' query limit until its release.
export function keyConnections(): OpenConnection {
  let started = false;
  return async (connect) => {
    await connectionTurn(started);
    started = true;
    let client: PoolClient | undefined;
    try {
      client = await connect();
      await client.query(`SET statement_timeout=${keyQueryLimit}`);
    } catch (error) {
      client?.release(true);
      endTurn();
      throw error;
    }
    const { release } = client;
    client.release = (broken) => {
      if (broken) {
        release(broken);
        endTurn();
        return;
      }
      client
        .query("RESET statement_timeout")
        .then(
          () => release(),
          () => release(true),
        )
        .finally(endTurn);
    };
    return client;
  };
}
