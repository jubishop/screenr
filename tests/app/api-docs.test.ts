import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { V1Route } from "../../src/server/api-v1";

// The member API's public documentation at /docs/api
// (docs/data-and-access.md#member-api): its guides, and a reference that
// renders every v1 route from the declarations that build
// /api/v1/openapi.json.

const { default: ApiDocs } = await import("../../src/app/docs/api/page");
const { ApiReference } = await import("../../src/app/docs/api/reference");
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
  const { paths } = openApiDocument();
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
        section.includes(`${limits[route.limit].burst} requests at once`),
        name,
      );
    for (const field of Object.keys(
      (route.response.properties as object | undefined) ?? {},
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

test("the API documentation's guides cover keys, pages, dates, limits, and errors", () => {
  for (const id of [
    "getting-started",
    "keys",
    "pagination",
    "dates",
    "request-limits",
    "errors",
    "reference",
  ]) {
    assert.match(page, new RegExp(`<h2 id="${id}">`), id);
    assert.ok(page.includes(`href="#${id}"`), id);
  }
  assert.ok(page.includes("<code>https://screenr.club/api/v1</code>"));
  assert.ok(page.includes('href="/api/v1/openapi.json"'));
  const { burst } = limits["key-reads"];
  assert.ok(page.includes(`share one: ${burst} requests at once`));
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
    body: ["description", "content", "headers"],
    header: ["description", "schema"],
    schema: [
      "$ref",
      "type",
      "description",
      "enum",
      "properties",
      "required",
      "items",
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
  };
  type Body = {
    content?: Record<string, { schema: Record<string, unknown> }>;
    headers?: Record<string, { schema?: Record<string, unknown> }>;
  };
  const checkBody = (body: Body, where: string) => {
    check("body", body, where);
    assert.deepEqual(
      Object.keys(body.content ?? {}).sort(),
      body.content ? ["application/json"] : [],
    );
    if (body.content)
      checkSchema(body.content["application/json"].schema, where);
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

// Parameters, request bodies, nested fields, response headers, and a
// success other than 200, which list and write routes will use.
test("the reference shows parameters, bodies, nested fields, and headers", () => {
  const route: V1Route = {
    method: "GET",
    path: "/things/{id}",
    operationId: "getThing",
    summary: "A thing",
    description: "One `thing`.",
    key: true,
    limit: "search",
    response: {},
    run: async () => ({}),
  };
  const document = {
    components: {
      schemas: {
        Error: { type: "object", properties: { error: { type: "string" } } },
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
  const html = renderToStaticMarkup(
    createElement(ApiReference, { routes: [route], document }),
  );
  const section = routeSections(html).get("getThing")!;
  for (const text of [
    "<code>GET /api/v1/things/{id}</code>",
    "One <code>thing</code>.",
    "20 requests at once, then 1 more each second, shared by every search",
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
  ])
    assert.ok(section.includes(text), text);
  assert.ok(
    section.indexOf("<h4>Response</h4>") < section.indexOf("<h4>Errors</h4>"),
  );
  assert.ok(!section.includes("<code>201</code></dt>"));
});
