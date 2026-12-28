import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Agent, request } from "node:http";
import { readFile } from "node:fs/promises";
import { fileUrl } from "../../src/web/files";
import { Html, jsx } from "../../src/web/html";
import type { Routes } from "../../src/web/routes";
import { startServer } from "../../src/web/server";
import { AppError } from "../../src/server/db";
import { readBody } from "../../src/server/request-body";

// How src/web serves any route: addresses, methods, bodies, files, and
// stopping. tests/site/site.test.ts covers what the site's own routes answer.
process.env.BETTER_AUTH_URL = "https://screenr.club";

async function serve(t: TestContext, routes?: Routes) {
  const server = await startServer({ host: "127.0.0.1", port: 0, routes });
  let stopped: Promise<void> | undefined;
  const stop = () => (stopped ??= server.stop());
  t.after(stop);
  return {
    stop,
    port: server.port,
    get: (path: string, init: RequestInit = {}) =>
      fetch(`http://127.0.0.1:${server.port}${path}`, {
        redirect: "manual",
        ...init,
      }),
  };
}

// Answers with the parameters its pattern found and what the request says.
const echo = async (
  { method, url }: Request,
  { params }: { params: Promise<unknown> },
) => Response.json({ method, url, params: await params });

test("a route gets its pattern's segments decoded, and a path that no pattern matches gets 404", async (t) => {
  const { get } = await serve(t, {
    "/one/[name]": { GET: echo },
    "/one/[name]/fixed": { GET: echo },
    "/some/[...rest]": { GET: echo },
    "/any/[[...rest]]": { GET: echo },
  });
  for (const [path, params] of [
    ["/one/a%2Fb%20c", { name: "a/b c" }],
    ["/one/%00", { name: "\0" }],
    ["/one/x/fixed", { name: "x" }],
    ["/some/a/b%3F", { rest: ["a", "b?"] }],
    ["/any", {}],
    ["/any/a", { rest: ["a"] }],
  ] as const)
    assert.deepEqual((await (await get(path)).json()).params, params, path);
  for (const path of [
    "/one",
    "/one/x/other",
    "/one/x/fixed/more",
    "/some",
    "/One/x",
    "/one/%zz",
    "/any/%zz",
    "/none",
  ])
    assert.equal((await get(path)).status, 404, path);
});

test("a request's URL has the site's origin whatever its Host header names", async (t) => {
  const { port } = await serve(t, { "/one": { GET: echo } });
  const sent = request({
    port,
    host: "127.0.0.1",
    path: "/one?q=1",
    headers: { Host: "other.example" },
  }).end();
  const [response] = await once(sent, "response");
  const { url } = JSON.parse((await response.toArray()).join(""));
  assert.equal(url, "https://screenr.club/one?q=1");
});

test("a request that names no client address, as one past the proxy does, gets its connection's", async (t) => {
  const { get } = await serve(t, {
    "/one": {
      GET: ({ headers }) => new Response(headers.get("X-Forwarded-For")),
    },
  });
  assert.equal(await (await get("/one")).text(), "127.0.0.1");
  const proxied = { headers: { "X-Forwarded-For": "192.0.2.1" } };
  assert.equal(await (await get("/one", proxied)).text(), "192.0.2.1");
});

test("an address with repeated or trailing slashes redirects to its one form on this site", async (t) => {
  const { port } = await serve(t, { "/one": { GET: echo } });
  // Sent as they are: fetch would read `//` as a host.
  for (const [path, location] of [
    ["/one/", "/one"],
    ["/one/?q=a%2F/", "/one?q=a%2F/"],
    ["//other.example/x", "/other.example/x"],
    ["/\\other.example//", "/other.example"],
    ["//", "/"],
  ]) {
    const sent = request({ port, host: "127.0.0.1", path }).end();
    const [response] = await once(sent, "response");
    response.resume();
    assert.equal(response.statusCode, 308, path);
    assert.equal(response.headers.location, location, path);
  }
  // A proxy request names a whole URL, which is no address here.
  const sent = request({
    port,
    host: "127.0.0.1",
    path: "http://other.example/one",
  }).end();
  const [response] = await once(sent, "response");
  response.resume();
  assert.equal(response.statusCode, 400);
});

test("HEAD answers as GET without the body, and a method the route lacks gets the ones it has", async (t) => {
  const { get } = await serve(t, {
    "/read": { GET: echo },
    "/write": { POST: echo },
  });
  const head = await get("/read", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Type"), "application/json");
  assert.equal(await head.text(), "");
  for (const [path, method, status, allow] of [
    ["/read", "OPTIONS", 204, "GET, HEAD, OPTIONS"],
    ["/read", "POST", 405, "GET, HEAD, OPTIONS"],
    ["/write", "HEAD", 405, "OPTIONS, POST"],
    ["/write", "PROPFIND", 405, "OPTIONS, POST"],
  ] as const) {
    const response = await get(path, { method });
    assert.equal(response.status, status, `${method} ${path}`);
    assert.equal(response.headers.get("Allow"), allow, `${method} ${path}`);
    assert.equal(await response.text(), "");
  }
});

test("a route that refuses a body partway or never reads it still answers, and its connection goes on", async (t) => {
  const { port } = await serve(t, {
    "/refuse": {
      async POST(request) {
        const refused = await readBody(request, 10).catch((error) => error);
        assert.ok(refused instanceof AppError);
        return new Response(refused.message, { status: refused.status });
      },
    },
    "/ignore": { POST: () => new Response("ignored") },
    // Copying a request, as src/server/auth.ts does, begins to read its body.
    "/copy": {
      POST: (request) => new Response(new Request(request).method),
    },
  });
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const sockets = new Set();
  for (const [path, status, body] of [
    ["/refuse", 413, "Request too large."],
    ["/ignore", 200, "ignored"],
    ["/copy", 200, "POST"],
    ["/refuse", 413, "Request too large."],
  ] as const) {
    const sent = request({
      agent,
      port,
      host: "127.0.0.1",
      path,
      method: "POST",
    });
    sent.end(Buffer.alloc(1_000_000));
    const [response] = await once(sent, "response");
    sockets.add(response.socket);
    assert.equal(response.statusCode, status, path);
    assert.equal((await response.toArray()).join(""), body, path);
  }
  assert.equal(sockets.size, 1);
});

test("stopping finishes the request in progress, closes its connection, and takes no new one", async (t) => {
  const reached = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const { get, stop } = await serve(t, {
    "/fast": { GET: () => new Response("fast") },
    "/slow": {
      async GET() {
        reached.resolve();
        await finish.promise;
        return new Response("finished");
      },
    },
  });
  // Leaves a connection open and idle.
  assert.equal(await (await get("/fast")).text(), "fast");
  const slow = get("/slow");
  await reached.promise;
  let stopped = false;
  const stopping = stop().then(() => {
    stopped = true;
  });
  await assert.rejects(get("/fast"));
  assert.equal(stopped, false, "The server waits for the request.");
  finish.resolve();
  assert.equal(await (await slow).text(), "finished");
  await stopping;
});

test("a file keeps its bytes and type, and a browser may hold one version for good", async (t) => {
  const { get } = await serve(t);
  const file = await get("/icon.svg");
  assert.equal(file.headers.get("Content-Type"), "image/svg+xml");
  assert.equal(await file.text(), await readFile("public/icon.svg", "utf8"));
  assert.equal(
    file.headers.get("Cache-Control"),
    "public, max-age=0, must-revalidate",
  );
  const etag = file.headers.get("ETag")!;
  // A proxy that compresses the answer may mark the tag weak.
  for (const held of [etag, `W/${etag}`, `"other", ${etag}`]) {
    const again = await get("/icon.svg", {
      headers: { "If-None-Match": held },
    });
    assert.equal(again.status, 304, held);
    assert.equal(again.headers.get("ETag"), etag);
  }
  assert.equal(
    (await get("/icon.svg", { headers: { "If-None-Match": '"other"' } }))
      .status,
    200,
  );
  for (const [path, cache] of [
    [fileUrl("/icon.svg"), "public, max-age=31536000, immutable"],
    ["/icon.svg?older", "public, max-age=0, must-revalidate"],
  ])
    assert.equal((await get(path)).headers.get("Cache-Control"), cache, path);
  // Only files of the types the site serves, by their exact paths.
  for (const path of ["/.DS_Store", "/images", "/images/..%2Ficon.svg"])
    assert.equal((await get(path)).status, 404, path);
});

test("JSX escapes text and attributes, keeps nested HTML, and shows nothing for missing values", () => {
  const Note = ({ label }: { label: string }) => [
    jsx("b", { children: label }),
    " & more",
  ];
  const html = jsx("p", {
    className: "a",
    title: `"<'&>"`,
    lang: undefined,
    children: [
      "<script>",
      jsx(Note, { label: "x < y" }),
      0,
      false,
      true,
      null,
      undefined,
      jsx("br", {}),
    ],
  });
  assert.ok(html instanceof Html);
  assert.equal(
    html.text,
    '<p class="a" title="&quot;&lt;&#x27;&amp;&gt;&quot;">&lt;script&gt;<b>x &lt; y</b> &amp; more0<br/></p>',
  );
});
