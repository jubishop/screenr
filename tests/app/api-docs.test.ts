import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Schema, V1Route } from "../../src/server/api-v1";
import type { Document } from "../../src/app/(documents)/docs/api/reference";

// The member API's public documentation at /docs/api
// (docs/data-and-access.md#member-api): its guides, and a reference that
// renders every v1 route from the declarations that build
// /api/v1/openapi.json.

const { default: ApiDocs } =
  await import("../../src/app/(documents)/docs/api/page");
const { defaultLimit, maximumLimit } =
  await import("../../src/server/api-v1-pages");
const { activityIdLimit, activityOverlap } =
  await import("../../src/server/api-v1-activity");
const { ApiReference, wholeLists } =
  await import("../../src/app/(documents)/docs/api/reference");
const { openApiDocument, v1Routes } = await import("../../src/server/api-v1");
const { limits } = await import("../../src/server/request-limits");

// Each route's part of a rendered reference, by its ID.
function routeSections(html: string) {
  return new Map(
    [
      ...html.matchAll(
        /<section id="([^"]+)" class="api-route"[^>]*>([\s\S]*?)<\/section>/g,
      ),
    ].map(([, id, section]) => [id, section]),
  );
}
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const page = renderToStaticMarkup(createElement(ApiDocs));

test("the API reference shows every v1 route with its key, limit, fields, and errors", () => {
  const sections = routeSections(page);
  assert.deepEqual(
    [...sections.keys()],
    v1Routes.map((route) => route.operationId),
  );
  const { paths, components } = openApiDocument();
  const schemas: Record<string, Schema | undefined> = components.schemas;
  for (const route of v1Routes) {
    const section = sections.get(route.operationId)!;
    const name = `${route.method} /api/v1${route.path}`;
    assert.match(
      section,
      new RegExp(`<h3 [^>]*><code>${escaped(name)}</code></h3>`),
    );
    assert.ok(page.includes(`href="#${route.operationId}"`), name);
    assert.ok(section.includes(route.key ? "Your API key" : "None"), name);
    if (route.key)
      assert.ok(
        section.includes(`${limits[route.limit].burst} requests in a row`),
        name,
      );
    // A response that names a component shows the component's fields.
    // A write that answers without a body declares no response.
    const { $ref } = (route.response ?? {}) as { $ref?: string };
    const response = $ref
      ? schemas[$ref.replace("#/components/schemas/", "")]
      : (route.response ?? {});
    assert.ok(response, `${name} declares a known component`);
    for (const field of Object.keys(
      (response.properties as object | undefined) ?? {},
    ))
      assert.ok(section.includes(`<code>${field}</code>`), `${name} ${field}`);
    const operation = paths[route.path][route.method.toLowerCase()] as {
      responses: Record<string, unknown>;
    };
    for (const status of Object.keys(operation.responses))
      if (!status.startsWith("2"))
        assert.ok(
          section.includes(`<code>${status}</code>`),
          `${name} ${status}`,
        );
  }
});

test("the API documentation's guides cover keys, pages, dates, changes, limits, and errors", () => {
  for (const id of [
    "getting-started",
    "keys",
    "pagination",
    "dates",
    "copy",
    "changes",
    "request-limits",
    "errors",
    "reference",
  ]) {
    assert.match(page, new RegExp(`<h2 id="${id}">`), id);
    assert.ok(page.includes(`href="#${id}"`), id);
  }
  assert.ok(page.includes("<code>https://screenr.club/api/v1</code>"));
  assert.ok(page.includes('href="/api/v1/openapi.json"'));
  for (const [text, limit] of [
    ["share one", "key-reads"],
    ["limit for changes", "writes"],
  ] as const)
    assert.ok(
      page.includes(`${text}: ${limits[limit].burst} requests in a row`),
      limit,
    );
  // A key's hard limits, with the codes and headers a script reads.
  const requestLimits = page.slice(
    page.indexOf('<h2 id="request-limits">'),
    page.indexOf('<h2 id="errors">'),
  );
  for (const text of [
    "1,000 requests a day",
    "at most 2 of its connections",
    "<code>DAILY_LIMIT_REACHED</code>",
    "<code>REQUEST_IN_PROGRESS</code>",
    "<code>Screenr-Daily-Limit</code>",
    "<code>Screenr-Daily-Remaining</code>",
    "<code>Retry-After</code>",
  ])
    assert.ok(requestLimits.includes(text), text);
  // The Errors guide explains every status an endpoint answers with.
  const errors = page.slice(
    page.indexOf('<h2 id="errors">'),
    page.indexOf('<h2 id="reference">'),
  );
  for (const methods of Object.values(openApiDocument().paths))
    for (const operation of Object.values(methods))
      for (const status of Object.keys(
        (operation as { responses: object }).responses,
      ))
        if (!status.startsWith("2"))
          assert.ok(errors.includes(`<code>${status}</code>`), status);
  // Pagination names the pages' limits and every list that answers whole.
  const pagination = page.slice(
    page.indexOf('<h2 id="pagination">'),
    page.indexOf('<h2 id="dates">'),
  );
  assert.ok(
    pagination.includes(`${defaultLimit} unless you say otherwise`) &&
      pagination.includes(`at most ${maximumLimit}`) &&
      pagination.includes(
        `up to ${activityIdLimit.toLocaleString("en-US")} a page`,
      ),
  );
  // Keeping a copy names its two reads and how far the next time reaches back.
  const copy = page.slice(
    page.indexOf('<h2 id="copy">'),
    page.indexOf('<h2 id="changes">'),
  );
  for (const text of [
    'href="#listActivity"',
    'href="#listActivityIds"',
    "<code>nextSince</code>",
    `${activityOverlap / 60_000} minutes before the read began`,
  ])
    assert.ok(copy.includes(text), text);
  assert.deepEqual(
    wholeLists.map((route) => route.operationId),
    [
      "listFriendsRecommend",
      "listTitleSuggestions",
      "listPeopleSuggestions",
      "listWatchTogether",
      "listSeasons",
      "listEpisodes",
      "searchTitles",
    ].sort((a, b) =>
      v1Routes.findIndex((route) => route.operationId === a) <
      v1Routes.findIndex((route) => route.operationId === b)
        ? -1
        : 1,
    ),
  );
  for (const route of wholeLists)
    assert.ok(
      pagination.includes(`href="#${route.operationId}"`),
      route.operationId,
    );
});

// The reference shows what the document describes, so a route that adds a
// part the page doesn't show must add it to the page first.
test("the reference shows every part of the OpenAPI document that routes use", () => {
  const shown = {
    operation: [
      "operationId",
      "summary",
      "description",
      "security",
      "parameters",
      "requestBody",
      "responses",
    ],
    parameter: ["name", "in", "required", "description", "schema"],
    body: ["description", "required", "content", "headers"],
    header: ["description", "schema"],
    schema: [
      "$ref",
      "type",
      "description",
      "enum",
      "properties",
      "required",
      "items",
      "oneOf",
      "anyOf",
      "allOf",
      "format",
      "minimum",
      "maximum",
      "default",
      "pattern",
      "maxLength",
    ],
  };
  const check = (kind: keyof typeof shown, value: object, where: string) => {
    for (const key of Object.keys(value))
      assert.ok(shown[kind].includes(key), `${where} has ${kind} field ${key}`);
  };
  const checkSchema = (schema: Record<string, unknown>, where: string) => {
    check("schema", schema, where);
    for (const [name, field] of Object.entries(
      (schema.properties as Record<string, Record<string, unknown>>) ?? {},
    ))
      checkSchema(field, `${where}.${name}`);
    if (schema.items)
      checkSchema(schema.items as Record<string, unknown>, `${where}[]`);
    // A oneOf refuses a value that fits two of its choices, and an object can
    // have fields its shape doesn't name, so several objects need an anyOf.
    const objects = ((schema.oneOf as Record<string, unknown>[]) ?? []).filter(
      (choice) => choice.$ref || choice.type === "object",
    );
    assert.ok(objects.length <= 1, `${where} has a oneOf of several objects`);
    for (const keyword of ["oneOf", "anyOf", "allOf"])
      for (const [index, part] of (
        (schema[keyword] as Record<string, unknown>[]) ?? []
      ).entries())
        checkSchema(part, `${where} ${keyword}[${index}]`);
  };
  type Body = {
    content?: Record<string, { schema: Record<string, unknown> }>;
    headers?: Record<string, { schema?: Record<string, unknown> }>;
  };
  // A body is JSON, or an image the reference names by its types.
  const checkBody = (body: Body, where: string) => {
    check("body", body, where);
    const types = Object.keys(body.content ?? {});
    assert.ok(
      types.every((type) => type.startsWith("image/")) ||
        (types.length === 1 && types[0] === "application/json"),
      `${where} has types ${types}`,
    );
    for (const type of types) checkSchema(body.content![type].schema, where);
    for (const [name, header] of Object.entries(body.headers ?? {})) {
      check("header", header, `${where} ${name}`);
      if (header.schema) checkSchema(header.schema, `${where} ${name}`);
    }
  };
  const document = openApiDocument();
  for (const [name, schema] of Object.entries(document.components.schemas))
    checkSchema(schema as Record<string, unknown>, name);
  for (const [path, methods] of Object.entries(document.paths))
    for (const [method, value] of Object.entries(methods)) {
      const where = `${method} ${path}`;
      const operation = value as {
        parameters?: { schema?: Record<string, unknown> }[];
        requestBody?: Body;
        responses: Record<string, Body>;
      };
      check("operation", operation, where);
      for (const parameter of operation.parameters ?? []) {
        check("parameter", parameter, where);
        if (parameter.schema) checkSchema(parameter.schema, where);
      }
      if (operation.requestBody) checkBody(operation.requestBody, where);
      for (const [status, response] of Object.entries(operation.responses)) {
        checkBody(response, `${where} ${status}`);
        // Errors share one shape, which the Errors guide describes.
        if (!status.startsWith("2"))
          assert.deepEqual(
            response.content?.["application/json"].schema,
            { $ref: "#/components/schemas/Error" },
            `${where} ${status}`,
          );
      }
    }
});

// Parameters with their constraints, request bodies, nested and nullable
// fields, merged objects, response headers, images, and a success other
// than 200, which list and write routes use.
test("the reference shows parameters, bodies, nested fields, and headers", () => {
  const declared = (path: string, operationId: string): V1Route => ({
    method: "GET",
    path,
    operationId,
    summary: "A thing",
    description: "One `thing`.",
    key: true,
    limit: "search",
    response: {},
    run: async () => ({}),
  });
  const route = declared("/things/{id}", "getThing");
  const photo = declared("/things/{id}/photo", "getThingPhoto");
  const merged = declared("/things/{id}/merged", "getMergedThing");
  const json = (schema: object) => ({
    description: "A thing",
    content: { "application/json": { schema } },
  });
  const document: Document = {
    components: {
      schemas: {
        Error: { type: "object", properties: { error: { type: "string" } } },
        Maker: {
          type: "object",
          required: ["name"],
          description: "Who made it.",
          properties: { name: { type: "string" } },
        },
      },
    },
    paths: {
      "/things/{id}": {
        get: {
          description: "One `thing`.",
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
            {
              name: "order",
              in: "query",
              description: "Which comes first.",
              schema: { enum: ["newest", "oldest"] },
            },
            {
              name: "limit",
              in: "query",
              schema: {
                type: "integer",
                minimum: 1,
                maximum: 200,
                default: 50,
              },
            },
            {
              name: "code",
              in: "query",
              schema: { type: "string", pattern: "^[a-z]+$", maxLength: 12 },
            },
            {
              name: "since",
              in: "query",
              schema: { type: "string", format: "date-time" },
            },
            {
              name: "page",
              in: "query",
              schema: { type: "integer", minimum: 1 },
            },
          ],
          requestBody: {
            description: "What to change.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["note"],
                  properties: { note: { type: ["string", "null"] } },
                },
              },
            },
          },
          responses: {
            "400": {
              description: "The `note` is too long.",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Error" },
                },
              },
            },
            "201": {
              description: "A thing",
              headers: {
                "Screenr-Count": {
                  description: "How many.",
                  schema: { type: "integer" },
                },
              },
              content: {
                "application/json": {
                  schema: {
                    type: "array",
                    items: {
                      type: "object",
                      required: ["owner"],
                      properties: {
                        owner: {
                          type: "object",
                          description: "Who has it.",
                          properties: { name: { type: "string" } },
                        },
                        tags: { type: "array", items: { type: "string" } },
                        maker: {
                          oneOf: [
                            { $ref: "#/components/schemas/Maker" },
                            { type: "null" },
                          ],
                        },
                        stars: { type: "integer", maximum: 5 },
                        // One of several objects names no one's fields.
                        part: {
                          description: "A maker or a place.",
                          anyOf: [
                            { $ref: "#/components/schemas/Maker" },
                            {
                              type: "object",
                              properties: { town: { type: "string" } },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  document.paths["/things/{id}/photo"] = {
    get: {
      description: "Its photo.",
      responses: {
        "200": {
          description: "A thing",
          content: Object.fromEntries(
            ["image/jpeg", "image/png"].map((type) => [
              type,
              { schema: { type: "string", format: "binary" } },
            ]),
          ),
        },
      },
    },
  };
  document.paths["/things/{id}/merged"] = {
    get: {
      description: "It and its count.",
      responses: {
        "200": json({
          allOf: [
            { $ref: "#/components/schemas/Maker" },
            {
              type: "object",
              required: ["count"],
              properties: { count: { type: "integer" } },
            },
          ],
        }),
      },
    },
  };
  const html = renderToStaticMarkup(
    createElement(ApiReference, {
      routes: [route, photo, merged],
      document,
    }),
  );
  const sections = routeSections(html);
  const section = sections.get("getThing")!;
  for (const text of [
    "<code>GET /api/v1/things/{id}</code>",
    "One <code>thing</code>.",
    "20 requests in a row, then 1 more each second, shared by every search",
    '<code>id</code> <span class="muted">path, string</span>',
    '<code>order</code> <span class="muted">query, one of &quot;newest&quot;, &quot;oldest&quot;, optional</span>',
    "Which comes first.",
    "What to change.",
    '<code>note</code> <span class="muted">string or null</span>',
    "<code>Screenr-Count</code> (integer): How many.",
    "A JSON array of objects with these fields:",
    '<code>owner</code> <span class="muted">object</span>',
    "Who has it.",
    '<code>name</code> <span class="muted">string, optional</span>',
    '<code>tags</code> <span class="muted">array of string, optional</span>',
    "Status <code>201</code>.",
    "<h4>Errors</h4>",
    "<dt><code>400</code></dt><dd>The <code>note</code> is too long.</dd>",
    '<code>limit</code> <span class="muted">query, integer, from 1 to 200, default 50, optional</span>',
    '<code>code</code> <span class="muted">query, string, matching ^[a-z]+$, at most 12 characters, optional</span>',
    '<code>since</code> <span class="muted">query, string (date-time), optional</span>',
    '<code>page</code> <span class="muted">query, integer, at least 1, optional</span>',
    '<code>maker</code> <span class="muted">object or null, optional</span>',
    "Who made it.",
    '<code>name</code> <span class="muted">string</span>',
    '<code>stars</code> <span class="muted">integer, at most 5, optional</span>',
    '<code>part</code> <span class="muted">object, optional</span></dt><dd>A maker or a place.</dd>',
  ])
    assert.ok(section.includes(text), text);
  assert.ok(
    sections
      .get("getThingPhoto")!
      .includes(
        "An image, as <code>image/jpeg</code> or <code>image/png</code>.",
      ),
  );
  for (const text of [
    '<code>name</code> <span class="muted">string</span>',
    '<code>count</code> <span class="muted">integer</span>',
  ])
    assert.ok(sections.get("getMergedThing")!.includes(text), text);
  assert.ok(
    section.indexOf("<h4>Response</h4>") < section.indexOf("<h4>Errors</h4>"),
  );
  assert.ok(!section.includes("<code>201</code></dt>"));
});
