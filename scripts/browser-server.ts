import { Client, type Pool } from "pg";
import { browserConfig } from "./browser-config";
import { prepareTestDatabase } from "./checkout";
import streamingTitles from "../tests/fixtures/streaming-titles.json" with { type: "json" };
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { promisify, stripVTControlCharacters } from "node:util";
import { createServer, type Server as HTTPServer } from "node:http";
import { createBrowserProxy } from "./browser-proxy";
import { releaseTitles } from "../tests/browser/release-titles";
import { createServer as reservePort, type Server } from "node:net";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { failureRecord } from "./failure-lines";

const execute = promisify(execFile);
const reservations = new Map<number, Server>();
const adminURL = new URL(browserConfig.databaseURL);
adminURL.pathname = "/postgres";
const admin = new Client({ connectionString: adminURL.href });
let app: ChildProcess | undefined;
let db: Pool | undefined;
let catalog: HTTPServer | undefined;
let google: HTTPServer | undefined;
let proxy: HTTPServer | undefined;
let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  // Keep database locks until the app has stopped using its fixtures.
  if (app?.pid && app.exitCode === null && app.signalCode === null) {
    const exited = once(app, "exit");
    app.kill("SIGTERM");
    const timer = setTimeout(() => app?.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(timer);
  }
  for (const server of [catalog, google, proxy]) {
    server?.closeAllConnections();
    server?.close();
  }
  for (const server of reservations.values()) server.close();
  await db?.end();
  await admin.end();
  process.exit(code);
}
process.on("SIGINT", () => void stop(0));
process.on("SIGTERM", () => void stop(0));
admin.on("error", (error) => {
  console.error("Browser database lock connection failed:", error.message);
  void stop(1);
});
async function releasePort(port: number) {
  await new Promise<void>((resolve, reject) =>
    reservations
      .get(port)!
      .close((error) => (error ? reject(error) : resolve())),
  );
  reservations.delete(port);
}
// Names each process that holds the port, for the message that refuses it.
// lsof shows no process for a closed connection's port or, without root, for
// another user's. When lsof is missing or fails, this adds nothing. The run
// has failed by now, so the timeout only bounds a hang.
async function describeHolders(port: number) {
  let result: { code?: unknown; stdout?: string; stderr?: string };
  try {
    result = await execute("lsof", ["-nP", `-iTCP:${port}`, "-Fpcn"], {
      timeout: 60_000,
    });
  } catch (error) {
    result = error as typeof result;
  }
  const { code = 0, stdout = "", stderr = "" } = result;
  // Each line is a field, led by its letter: a process's ID and command, then
  // the name of each of its sockets, as "local" or "local->remote".
  const holders = new Set<string>();
  let pid = "";
  let command = "";
  for (const line of stdout.split("\n")) {
    const value = line.slice(1);
    if (line.startsWith("p")) pid = value;
    else if (line.startsWith("c")) command = value;
    else if (line.startsWith("n") && value.split("->")[0].endsWith(`:${port}`))
      holders.add(`${command} (PID ${pid})`);
  }
  if (holders.size) return `, held by ${[...holders].join(" and ")}`;
  // lsof exits 1 when it finds no socket, and also, with an error, when it
  // can't look for one.
  return (code === 0 || code === 1) && !stderr
    ? ", though lsof shows no process that holds it"
    : "";
}
// Every warning the production build prints fails the browser check, so a new
// one can't hide among warnings that print on every build (#815): a `⚠` line
// of Next's, or Turbopack's warning summary, named by each issue's location
// and title. Allow a `⚠` line only by name below, with its reason, and a
// Turbopack warning with next.config.ts's turbopack.ignoreIssue, which keeps
// it out of the build's output.
const allowedBuildWarnings = [
  // Next prints this in CI, where no job keeps a .next/cache. It describes
  // the build machine's cache, not the code or its dependencies.
  "⚠ No build cache found.",
];
const turbopackWarnings = /^Turbopack build encountered \d+ warnings?:$/;
function collectBuildWarnings(output: Readable, warnings: string[]) {
  let summary = false;
  let previous = "";
  createInterface({ input: output }).on("line", (printed) => {
    const line = stripVTControlCharacters(printed).trim();
    if (turbopackWarnings.test(line)) {
      summary = true;
      warnings.push(line);
    } else if (summary && line.startsWith("Warning: ")) {
      // An issue's location, when it has one, prints just before its title.
      warnings.push(
        previous && !turbopackWarnings.test(previous)
          ? `${previous} ${line}`
          : line,
      );
    } else if (
      line.includes("⚠") &&
      !allowedBuildWarnings.some((allowed) => line.startsWith(allowed))
    )
      warnings.push(line);
    previous = line;
  });
}
try {
  // Reserve all four ports before any migration, reset, or capture-file write.
  // Hold each reservation until its owning server is ready to listen.
  for (const port of [
    browserConfig.port,
    browserConfig.catalogPort,
    browserConfig.googlePort,
    browserConfig.appPort,
  ]) {
    // Readiness probes may reach a reservation before the real server.
    // Close them immediately so they cannot delay release of the port.
    const server = reservePort((socket) => socket.destroy());
    reservations.set(port, server);
    server.listen(port, "127.0.0.1");
    try {
      await once(server, "listening");
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      if (code !== "EADDRINUSE")
        throw new Error(
          `Browser fixture port ${port} could not be reserved: ${message}`,
        );
      throw new Error(
        `Browser fixture port ${port} is in use (EADDRINUSE)${await describeHolders(port)}. Stop its owner or set SCREENR_BROWSER_PORT to a free four-port range.`,
      );
    }
  }
  await admin.connect();
  // Session locks on the common admin database also protect explicit database
  // overrides and prevent two runs in one checkout from sharing capture files.
  // Test database cleanup in scripts/checkout.ts keeps a database whose lock
  // is held.
  for (const resource of [
    `checkout:${browserConfig.root}`,
    `database:${browserConfig.databaseName}`,
  ]) {
    const { rows } = await admin.query(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired",
      [`screenr-browser:${resource}`],
    );
    if (!rows[0].acquired)
      throw new Error(
        `Browser fixture ${resource} is already in use by another run.`,
      );
  }
  await prepareTestDatabase(admin, browserConfig.databaseName);
  // Each run starts the checkout's failure line capture over.
  await mkdir(dirname(browserConfig.failureLines), { recursive: true });
  await writeFile(browserConfig.failureLines, "");
  process.env.DATABASE_URL = browserConfig.databaseURL;
  // The local identity provider owns file email capture. Only the Next child
  // uses the selected application serving mode.
  Object.assign(process.env, { NODE_ENV: "test" });
  process.env.TZ = "UTC";
  process.env.BETTER_AUTH_URL = browserConfig.baseURL;
  process.env.BETTER_AUTH_SECRET =
    "screenr-browser-test-only-secret-at-least-32-characters";
  process.env.EMAIL_TRANSPORT = "file";
  process.env.GOOGLE_CLIENT_ID = "screenr-browser-test";
  process.env.GOOGLE_CLIENT_SECRET = "screenr-browser-test";
  process.env.SCREENR_TEST_TMDB_URL = browserConfig.catalogURL;
  // The catalog server answers Wikidata's statement paths too.
  process.env.SCREENR_TEST_WIKIDATA_URL = browserConfig.catalogURL;
  process.env.SCREENR_BROWSER_TEST = "1";
  // The owner who reviews reports (tests/browser/reports.spec.ts). Pushover
  // stays off, and no worker sends the owner's queued email alerts.
  process.env.SCREENR_OWNER_EMAIL = "reviewowner.browser@example.test";
  process.env.PUSHOVER_API_KEY = "";
  process.env.PUSHOVER_USER_KEY = "";
  // Never send an inherited provider credential to a fixture. Explicit empty
  // values also prevent Next's dotenv loading from filling these settings.
  process.env.TMDB_READ_TOKEN = "";
  process.env.RESEND_API_KEY = "";
  process.env.EMAIL_FROM = "";
  process.env.SENTRY_DSN = "";
  const { migrate } = await import("./migrate");
  db = (await import("../src/server/db")).db;
  await migrate();
  await db.query(
    'TRUNCATE "user", verification, "rateLimit", title, email_job RESTART IDENTITY CASCADE',
  );
  const { startGoogleProvider } =
    await import("../tests/browser/google-provider");
  await releasePort(browserConfig.googlePort);
  google = await startGoogleProvider();
  const fixture = {
    id: 987654,
    title: "The Lantern Room",
    name: "The Lantern Room",
    media_type: "movie",
    overview:
      "A quiet coastal town, an unexpected visitor, and one last summer to remember. A fictional title used only in automated browser tests.",
    release_date: "2026-06-12",
    poster_path: null,
  };
  // What TMDB's details always carry, empty here: a movie's release dates,
  // which Screenr asks for with `append_to_response=release_dates`; a show's
  // season list and creators, and the content ratings Screenr asks for with
  // `append_to_response=content_ratings`; and the external IDs, without a
  // Wikidata item, and credits, which Screenr asks for on both.
  const emptyDetails = (kind: string) => {
    const both = {
      external_ids: { wikidata_id: null },
      credits: { cast: [], crew: [] },
    };
    return kind === "movie"
      ? { release_dates: { results: [] }, ...both }
      : kind === "tv"
        ? {
            seasons: [],
            created_by: [],
            content_ratings: { results: [] },
            ...both,
          }
        : {};
  };
  // Titles with a Wikidata item, which records each one's Rotten Tomatoes ID
  // (tests/browser/title-rotten-tomatoes.spec.ts), by details path.
  const wikidataTitles: Record<
    string,
    { item: string; rottenTomatoes: string; name: string }
  > = {
    "/movie/996720": {
      item: "Q996720",
      rottenTomatoes: "m/the_lantern_room",
      name: "Lantern Room Revisited",
    },
    "/tv/996721": {
      item: "Q996721",
      rottenTomatoes: "tv/harbor_signal",
      name: "Harbor Signal Nights",
    },
  };
  let availabilityFailure = false;
  catalog = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    // Movie details carry
    // `?append_to_response=release_dates,external_ids,credits`, and TV details
    // `?append_to_response=content_ratings,external_ids,credits`.
    const path = new URL(request.url ?? "/", browserConfig.catalogURL).pathname;
    // Wikidata's statements for an item, as SCREENR_TEST_WIKIDATA_URL
    // directs its lookups here. An item no title names doesn't exist.
    const item = /^\/entities\/items\/(Q\d+)\/statements$/.exec(path)?.[1];
    if (item) {
      const linked = Object.values(wikidataTitles).find(
        (title) => title.item === item,
      );
      if (!linked) response.writeHead(404);
      response.end(
        JSON.stringify(
          linked
            ? {
                P1258: [
                  {
                    rank: "normal",
                    property: { id: "P1258", data_type: "external-id" },
                    value: { type: "value", content: linked.rottenTomatoes },
                  },
                ],
              }
            : { code: "resource-not-found" },
        ),
      );
      return;
    }
    // TMDB has no title with this ID.
    if (request.url?.startsWith("/movie/987690")) {
      response.writeHead(404).end(JSON.stringify({ status_code: 34 }));
      return;
    }
    const streamingTitle = streamingTitles.find((title) =>
      request.url?.startsWith(`/${title.media_type}/${title.id}`),
    );
    if (streamingTitle) {
      if (request.url?.endsWith("/watch/providers")) {
        if (!streamingTitle.providers) response.writeHead(503).end();
        else
          response.end(
            JSON.stringify({
              id: streamingTitle.id,
              results: { US: streamingTitle.providers },
            }),
          );
      } else if (request.url?.endsWith("/videos"))
        response.end(JSON.stringify({ results: [] }));
      else {
        const { providers: _providers, ...title } = streamingTitle;
        response.end(
          JSON.stringify({ ...emptyDetails(title.media_type), ...title }),
        );
      }
      return;
    }
    // Titles with release dates, relative to today's US date.
    const releaseTitle = releaseTitles().find(
      (title) => path === `/${title.media_type}/${title.id}`,
    );
    if (releaseTitle) {
      response.end(JSON.stringify(releaseTitle));
      return;
    }
    if (request.url === "/availability-failure") {
      availabilityFailure = request.method === "POST";
      response.end("{}");
      return;
    }
    if (request.url?.endsWith("/watch/providers")) {
      const [, kind, id] = request.url.split("/");
      if (id === "987662" || (id === "987660" && availabilityFailure)) {
        response.writeHead(503).end();
        return;
      }
      const provider = (provider_id: number, provider_name: string) => ({
        provider_id,
        provider_name,
        logo_path: "/test-provider.png",
      });
      response.end(
        JSON.stringify({
          id: Number(id),
          results: {
            CA: { flatrate: [provider(600, "Canada only")] },
            ...(id === "987660"
              ? {
                  US: {
                    link: `https://www.themoviedb.org/${kind}/${id}/watch?locale=US`,
                    flatrate: [
                      provider(1796, "Netflix with ads"),
                      provider(8, "Netflix"),
                      provider(2243, "Apple TV Amazon Channel"),
                      provider(350, "Apple TV"),
                      provider(635, "AMC+ Roku Premium Channel"),
                      provider(528, "AMC+ Amazon Channel"),
                      provider(1854, "AMC Plus Apple TV channel"),
                      provider(990001, "Harbor Stream"),
                      {
                        ...provider(
                          990002,
                          "An exceptionally long service name with aVeryLongUnbrokenPartForNarrowScreens",
                        ),
                        logo_path: null,
                      },
                      provider(
                        2266,
                        "Qello Concerts by Stingray Amazon Channel",
                      ),
                    ],
                    free: [
                      provider(990003, "Lantern Free"),
                      provider(350, "Apple TV"),
                      provider(235, "YouTube Free"),
                    ],
                    ads: [
                      provider(990004, "Coast TV"),
                      provider(192, "YouTube"),
                      provider(235, "YouTube Free"),
                    ],
                    rent: [provider(104, "Harbor Store")],
                    buy: [provider(104, "Harbor Store")],
                  },
                }
              : {}),
          },
        }),
      );
      return;
    }
    if (request.url?.endsWith("/videos")) {
      // An unavailable trailer, on a title that only title-media.spec.ts
      // opens, so no other spec prints its failure line.
      if (request.url === "/movie/987663/videos") {
        response.writeHead(503).end();
        return;
      }
      response.end(
        JSON.stringify({
          results:
            request.url === "/movie/987654/videos"
              ? [
                  {
                    site: "YouTube",
                    type: "Trailer",
                    key: "Abcdef_1234",
                    name: "Official trailer",
                    official: true,
                  },
                ]
              : request.url === "/movie/987656/videos"
                ? [
                    {
                      site: "YouTube",
                      type: "Trailer",
                      key: "invalid?autoplay=1",
                      name: "Invalid trailer",
                      official: true,
                    },
                  ]
                : [],
        }),
      );
      return;
    }
    // TMDB's season and episode lists for discussion labels. Other TV
    // fixtures list no seasons, so they offer no pickers, except that
    // tv:998021's details lack a season list, so its pickers are unavailable.
    const season = request.url?.match(/^\/tv\/998020\/season\/(\d+)$/);
    if (season) {
      const names = ["Departure", "Fog Bank", "Night Crossing", "Landfall"];
      response.end(
        JSON.stringify({
          season_number: Number(season[1]),
          episodes: names
            .slice(0, season[1] === "1" ? 3 : 4)
            .map((name, index) => ({ episode_number: index + 1, name })),
        }),
      );
      return;
    }
    const searchQuery = new URL(
      request.url ?? "/",
      browserConfig.catalogURL,
    ).searchParams.get("query");
    const searchResults =
      searchQuery === "streaming choices"
        ? streamingTitles.map(({ providers: _providers, ...title }) => title)
        : searchQuery === "release dates"
          ? releaseTitles()
          : searchQuery === "no matching suggestions"
            ? []
            : [
                {
                  ...fixture,
                  ...(searchQuery === "first suggestion fixture"
                    ? { id: 998011, title: "The First Signal" }
                    : {}),
                  ...(searchQuery === "second suggestion fixture"
                    ? { id: 998012, title: "The Second Signal" }
                    : {}),
                },
              ];
    response.end(
      JSON.stringify(
        request.url?.startsWith("/search/")
          ? { results: searchResults }
          : {
              ...fixture,
              id: Number(path.split("/")[2]) || fixture.id,
              ...emptyDetails(path.split("/")[1]),
              // An answer without the season list, which Screenr logs as an
              // invalid answer, for the composer's unavailable pickers.
              ...(path === "/tv/998021" ? { seasons: undefined } : {}),
              ...(path === "/tv/998001"
                ? { name: "The Harbor Signal", first_air_date: "2025-09-01" }
                : {}),
              ...(path === "/tv/998020"
                ? {
                    name: "The Night Ferry",
                    first_air_date: "2024-03-01",
                    seasons: [
                      { season_number: 0, name: "Specials" },
                      { season_number: 1, name: "Season 1" },
                      { season_number: 2, name: "Season 2" },
                    ],
                  }
                : {}),
              ...(path === "/movie/987658"
                ? {
                    title: "The Painted Sky",
                    name: "The Painted Sky",
                    poster_path: "/test-poster.png",
                  }
                : {}),
              ...(wikidataTitles[path] && {
                title: wikidataTitles[path].name,
                name: wikidataTitles[path].name,
                vote_average: 7.3,
                vote_count: 120,
                external_ids: { wikidata_id: wikidataTitles[path].item },
              }),
            },
      ),
    );
  });
  await releasePort(browserConfig.catalogPort);
  catalog.listen(browserConfig.catalogPort, "127.0.0.1");
  await once(catalog, "listening");
  const nextEnv = { ...process.env, NODE_ENV: browserConfig.mode };
  if (browserConfig.mode === "production") {
    // Build under the same checkout/database locks as the server. Every real
    // browser invocation builds current files; an existing artifact is never
    // accepted as proof of freshness. Next may reuse its local compiler cache.
    console.log("Building the current checkout for browser validation.");
    app = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "build"],
      {
        cwd: browserConfig.root,
        stdio: ["inherit", "pipe", "pipe"],
        env: nextEnv,
      },
    );
    const warnings: string[] = [];
    app.stdout!.pipe(process.stdout, { end: false });
    app.stderr!.pipe(process.stderr, { end: false });
    collectBuildWarnings(app.stdout!, warnings);
    collectBuildWarnings(app.stderr!, warnings);
    // "close" follows the exit once the build's output has ended.
    const [code] = await once(app, "close");
    if (code !== 0)
      throw new Error(`Browser production build failed (${code}).`);
    if (warnings.length)
      throw new Error(
        `Browser production build printed warnings. Fix each, or allow it as scripts/browser-server.ts says:\n${warnings.join("\n")}`,
      );
    // Standalone output excludes static/public assets, just as in release
    // packaging. Serve the supported generated entry point with those assets.
    await cp(".next/static", ".next/standalone/.next/static", {
      recursive: true,
    });
    await cp("public", ".next/standalone/public", { recursive: true });
  }
  await releasePort(browserConfig.appPort);
  app = spawn(
    process.execPath,
    browserConfig.mode === "production"
      ? [".next/standalone/server.js"]
      : [
          "node_modules/next/dist/bin/next",
          "dev",
          "--hostname",
          "127.0.0.1",
          "--port",
          String(browserConfig.appPort),
        ],
    {
      cwd: browserConfig.root,
      stdio: ["inherit", "inherit", "pipe"],
      env: {
        ...nextEnv,
        HOSTNAME: "127.0.0.1",
        PORT: String(browserConfig.appPort),
      },
    },
  );
  // The application's failure lines go to the capture file, with when each
  // printed, for tests/browser/failure-line-reporter.ts to check against the
  // lines specs expect once the run ends. Its other error output passes
  // through.
  createInterface({ input: app.stderr! }).on("line", (line) => {
    if (failureRecord(line))
      appendFileSync(
        browserConfig.failureLines,
        `${JSON.stringify({ at: Date.now(), line })}\n`,
      );
    else process.stderr.write(`${line}\n`);
  });
  app.on("error", (error) => {
    console.error(error);
    void stop(1);
  });
  app.on("exit", (code) => void stop(code ?? 1));
  // Route OAuth at the HTTP server, including redirects back from the provider.
  // Browser request interception does not reliably cover redirected requests.
  proxy = createBrowserProxy(browserConfig);
  await releasePort(browserConfig.port);
  proxy.listen(browserConfig.port, "127.0.0.1");
  await once(proxy, "listening");
  console.log(
    `Browser fixture: ${browserConfig.baseURL} (${browserConfig.databaseName})`,
  );
} catch (error) {
  console.error(error);
  await stop(1);
}
