import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import Failure from "../app/failure";
import NotFound from "../app/not-found";
import { logFailure } from "../server/log";
import { siteHeaders } from "./headers";
import { findRoute, pageResponse, routes, type Routes } from "./routes";

// screenr.club's server: Node's own HTTP server, handing each request to its
// route as a web Request and sending the web Response it answers
// (docs/application-stack.md).

// The site's own origin, which every request's URL gets whatever its Host
// header says.
const origin = () =>
  new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;

/** Starts the server, on a free port for port 0. */
export async function startServer({
  host,
  port,
  routes: served = routes,
}: {
  host: string;
  port: number;
  routes?: Routes;
}) {
  const answering = new Set<Promise<void>>();
  let stopping = false;
  const server = createServer((incoming, outgoing) => {
    // The proxy keeps its connections open, so say when one ends.
    if (stopping) outgoing.setHeader("Connection", "close");
    const answered = answer(served, incoming, outgoing).finally(() =>
      answering.delete(answered),
    );
    answering.add(answered);
  });
  server.listen(port, host);
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port,
    /** Takes no new connections and finishes the requests in progress. */
    async stop() {
      stopping = true;
      const closed = once(server, "close");
      server.close();
      while (answering.size) await Promise.allSettled(answering);
      server.closeAllConnections();
      await closed;
    },
  };
}

// Answers one request, and resolves once the answer is sent or the client is
// gone.
async function answer(
  routes: Routes,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
) {
  const closed = new Promise<void>((resolve) =>
    outgoing.once("close", resolve),
  );
  // With a listener, Node keeps the error of a connection that closed early,
  // so a body read that starts afterward still fails with it.
  incoming.on("error", () => {});
  // A path can begin with `//`, so it's joined to the origin as text: as a
  // relative URL, it would name another host.
  const target = incoming.url ?? "";
  const url = target.startsWith("/") ? URL.parse(origin() + target) : null;
  const response = url
    ? await respond(routes, url, incoming, outgoing)
    : new Response(null, { status: 400 });
  const body = response.body && Buffer.from(await response.arrayBuffer());
  if (!outgoing.destroyed) {
    outgoing.statusCode = response.status;
    if (url)
      for (const [name, value] of Object.entries(siteHeaders(url)))
        outgoing.setHeader(name, value);
    outgoing.setHeaders(response.headers);
    outgoing.end(body);
  }
  await closed;
}

async function respond(
  routes: Routes,
  url: URL,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
): Promise<Response> {
  // Each address has one form, without repeated or trailing slashes.
  const path = url.pathname.replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1");
  if (path !== url.pathname)
    return new Response(null, {
      status: 308,
      headers: { Location: path + url.search },
    });
  const found = findRoute(routes, url);
  if (!found) return pageResponse(NotFound(), 404);
  const { pattern, route, params } = found;
  const method = incoming.method as keyof typeof route;
  const handler = route[method] ?? (method === "HEAD" ? route.GET : undefined);
  if (!handler) {
    const allowed = new Set([...Object.keys(route), "OPTIONS"]);
    if (route.GET) allowed.add("HEAD");
    return new Response(null, {
      status: method === "OPTIONS" ? 204 : 405,
      headers: { Allow: [...allowed].sort().join(", ") },
    });
  }
  try {
    return await handler(webRequest(url, incoming, outgoing), {
      params: Promise.resolve(params),
    });
  } catch (error) {
    // The handlers that catch their own failures, such as /api/screenr's,
    // never reach this. The line names the pattern, such as
    // /api/photos/[user]/[version], never the requested path, which can name
    // people or search terms.
    logFailure("route failed", { route: pattern, method }, error);
    return pattern.startsWith("/api/")
      ? new Response(null, { status: 500 })
      : pageResponse(Failure(), 500);
  }
}

// The request as handlers read it. Its signal aborts when the connection
// closes before the answer is sent.
function webRequest(
  url: URL,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers))
    for (const each of [value ?? []].flat()) headers.append(name, each);
  const connection = new AbortController();
  outgoing.once("close", () => {
    if (!outgoing.writableFinished) connection.abort();
  });
  const { method = "GET" } = incoming;
  return new Request(url, {
    method,
    headers,
    signal: connection.signal,
    ...(method !== "GET" &&
      method !== "HEAD" && { body: bodyOf(incoming), duplex: "half" }),
  });
}

// Reads the body only as a handler asks for it. Readable.toWeb would start at
// once, and would close the connection when a handler refuses the rest of a
// body, before its answer is sent.
function bodyOf(incoming: IncomingMessage) {
  const chunks = incoming.iterator({ destroyOnReturn: false });
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { value, done } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      async cancel() {
        await chunks.return?.();
        incoming.resume();
      },
    },
    { highWaterMark: 0 },
  );
}
