import { Fragment } from "react";
import {
  openApiDocument,
  v1Routes,
  type V1Route,
} from "../../../../server/api-v1";
import { limits, type LimitName } from "../../../../server/request-limits";

// The member API reference on /docs/api. It renders each route that
// src/server/api-v1.ts declares from the OpenAPI document those declarations
// build, which GET /api/v1/openapi.json serves, so the page and the document
// describe the same routes, parameters, bodies, and responses.
// tests/app/api-docs.test.ts fails when the document uses a field this file
// doesn't show.

// Screenr's own address here, such as https://screenr.club, for the prompt and
// the examples that /docs/api and /docs/recommendations show. A checkout's
// pages name its own server, so an agent testing there calls no other.
export const site = new URL(
  process.env.BETTER_AUTH_URL ?? "https://screenr.club",
).origin;
export const apiBase = `${site}/api/v1`;

// An endpoint's name, linked to its place in the reference, from another page
// with the reference's `page`.
export function EndpointLink({ id, page = "" }: { id: string; page?: string }) {
  const route = v1Routes.find((route) => route.operationId === id);
  if (!route) throw new Error(`The member API has no endpoint ${id}.`);
  return (
    <a href={`${page}#${id}`}>
      <code>
        {route.method} /api/v1{route.path}
      </code>
    </a>
  );
}

// The parts of OpenAPI 3.1 and JSON Schema that the reference shows.
type Schema = {
  $ref?: string;
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  // One of several shapes, such as an object or null.
  oneOf?: Schema[];
  // One of several objects, whose fields its description says where to find.
  anyOf?: Schema[];
  // An object with the fields of each part.
  allOf?: Schema[];
  format?: string;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  pattern?: string;
  maxLength?: number;
};
type Parameter = {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: Schema;
};
type Body = {
  description?: string;
  // Whether a request must send it, for a request body.
  required?: boolean;
  content?: Record<string, { schema?: Schema }>;
  headers?: Record<string, { description?: string; schema?: Schema }>;
};
type Operation = {
  description: string;
  parameters?: Parameter[];
  requestBody?: Body;
  responses: Record<string, Body>;
};
export type Document = {
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
};
type Schemas = Record<string, Schema>;

// The lists that answer whole, without pages or dates, such as rankings
// and catalog searches: those that take no cursor.
export const wholeLists = v1Routes.filter(
  (route) =>
    route.method === "GET" &&
    (route.response?.properties as Record<string, unknown> | undefined)
      ?.items &&
    !route.query?.some((parameter) => parameter.name === "cursor"),
);

// What shares each request limit, as a member reads it.
const sharedBy: Record<LimitName, string> = {
  writes: "every change you make, here and in the app",
  search: "every search, here and in the app",
  "resolve-title": "every title lookup, here and in the app",
  seasons: "season and episode lists, here and in the app",
  "new-title":
    "pages of titles and people Screenr hasn’t stored yet, here and in the app",
  "key-reads": "this API’s reads that have no other limit",
};

// A limit as a member reads it, such as "60 requests in a row, then 1 more
// each second".
export function limitText(name: LimitName) {
  const { burst, every } = limits[name];
  const seconds = every / 1000;
  return `${burst} requests in a row, then 1 more ${
    seconds === 1 ? "each second" : `every ${seconds} seconds`
  }`;
}

// Text with Markdown code spans, as OpenAPI descriptions write them.
function Inline({ text = "" }: { text?: string }) {
  return text
    .split("`")
    .map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}

// A schema with its reference followed, and an allOf merged into one
// object with every part's fields.
function resolve(schemas: Schemas, schema: Schema = {}): Schema {
  if (schema.$ref)
    return resolve(
      schemas,
      schemas[schema.$ref.replace("#/components/schemas/", "")],
    );
  if (!schema.allOf) return schema;
  const parts = schema.allOf.map((part) => resolve(schemas, part));
  return {
    type: "object",
    description:
      schema.description ?? parts.find((part) => part.description)?.description,
    properties: Object.assign({}, ...parts.map((part) => part.properties)),
    required: parts.flatMap((part) => part.required ?? []),
  };
}

// The shape whose fields a value has: the object among a oneOf's choices,
// such as an object or null, or else the value itself.
function shape(schemas: Schemas, schema?: Schema): Schema {
  const resolved = resolve(schemas, schema);
  if (!resolved.oneOf) return resolved;
  const choices = resolved.oneOf.map((choice) => resolve(schemas, choice));
  return (
    choices.find((choice) => choice.properties || choice.items) ?? resolved
  );
}

// A value's limits, as a member reads them beside its type.
function limitsText(schema: Schema) {
  const { minimum, maximum } = schema;
  return [
    minimum !== undefined && maximum !== undefined
      ? `from ${minimum} to ${maximum}`
      : minimum !== undefined
        ? `at least ${minimum}`
        : maximum !== undefined && `at most ${maximum}`,
    schema.pattern !== undefined && `matching ${schema.pattern}`,
    schema.maxLength !== undefined && `at most ${schema.maxLength} characters`,
    schema.default !== undefined && `default ${JSON.stringify(schema.default)}`,
  ].filter(Boolean);
}

function typeText(schemas: Schemas, schema?: Schema): string {
  const resolved = resolve(schemas, schema);
  const choices = resolved.oneOf ?? resolved.anyOf;
  if (choices)
    return [
      ...new Set(choices.map((choice) => typeText(schemas, choice))),
    ].join(" or ");
  if (resolved.enum)
    return `one of ${resolved.enum.map((value) => JSON.stringify(value)).join(", ")}`;
  const types = [resolved.type ?? []].flat();
  if (!types.length) return "any JSON value";
  const type = types
    .map((type) =>
      type === "array" ? `array of ${typeText(schemas, resolved.items)}` : type,
    )
    .join(" or ");
  return [
    resolved.format ? `${type} (${resolved.format})` : type,
    ...limitsText(resolved),
  ].join(", ");
}

// An object's fields, or an array's items' fields, with nested objects'
// fields beneath theirs; any other value as its type.
function Fields({ schemas, schema }: { schemas: Schemas; schema?: Schema }) {
  if (!schema) return <p>No body.</p>;
  const resolved = shape(schemas, schema);
  const object =
    resolved.type === "array" ? shape(schemas, resolved.items) : resolved;
  const fields = Object.entries(object.properties ?? {});
  if (!fields.length)
    return (
      <p>
        A JSON {typeText(schemas, resolved)}.{" "}
        <Inline text={resolved.description} />
      </p>
    );
  return (
    <>
      {object !== resolved && <p>A JSON array of objects with these fields:</p>}
      <dl className="api-fields">
        {fields.map(([name, field]) => {
          const value = shape(schemas, field);
          const nested =
            value.properties ?? shape(schemas, value.items).properties;
          return (
            <div key={name}>
              <dt>
                <code>{name}</code>{" "}
                <span className="muted">
                  {typeText(schemas, field)}
                  {!object.required?.includes(name) && ", optional"}
                </span>
              </dt>
              <dd>
                <Inline
                  text={
                    resolve(schemas, field).description ?? value.description
                  }
                />
                {nested && <Fields schemas={schemas} schema={field} />}
              </dd>
            </div>
          );
        })}
      </dl>
    </>
  );
}

// A response's headers, after its description.
function ResponseHeaders({ schemas, body }: { schemas: Schemas; body: Body }) {
  return Object.entries(body.headers ?? {}).map(([name, header]) => (
    <span key={name}>
      {" "}
      <code>{name}</code> ({typeText(schemas, header.schema)}):{" "}
      <Inline text={header.description} />
    </span>
  ));
}

const json = (body?: Body) => body?.content?.["application/json"]?.schema;

// A body that isn't JSON, such as a photo, by its media types.
function MediaTypes({ body }: { body: Body }) {
  const types = Object.keys(body.content ?? {});
  const named = types.map((type, index) => (
    <Fragment key={type}>
      {index > 0 &&
        (index < types.length - 1 ? ", " : types.length > 2 ? ", or " : " or ")}
      <code>{type}</code>
    </Fragment>
  ));
  return (
    <p>
      {types.every((type) => type.startsWith("image/")) ? "An image" : "A body"}
      , as {named}.
    </p>
  );
}

export function ApiReference({
  routes = v1Routes,
  document = openApiDocument(),
}: {
  routes?: V1Route[];
  document?: Document;
}) {
  const schemas = document.components.schemas as Schemas;
  return routes.map((route) => {
    const operation = document.paths[route.path][
      route.method.toLowerCase()
    ] as Operation;
    // A success, such as 200 or 201, shows its body; the rest are errors.
    const [[status, answer], ...errors] = Object.entries(
      operation.responses,
    ).sort(
      ([a], [b]) => Number(!a.startsWith("2")) - Number(!b.startsWith("2")),
    );
    return (
      <section
        key={route.operationId}
        id={route.operationId}
        className="api-route"
        aria-labelledby={`${route.operationId}-heading`}
      >
        <h3 id={`${route.operationId}-heading`}>
          <code>
            {route.method} /api/v1{route.path}
          </code>
        </h3>
        <p>
          <Inline text={operation.description} />
        </p>
        <dl className="api-fields">
          <div>
            <dt>Key</dt>
            <dd>{route.key ? "Your API key" : "None"}</dd>
          </div>
          {route.key && (
            <div>
              <dt>Request limit</dt>
              <dd>
                {limitText(route.limit)}, shared by {sharedBy[route.limit]}
              </dd>
            </div>
          )}
        </dl>
        {!!operation.parameters?.length && (
          <>
            <h4>Parameters</h4>
            <dl className="api-fields">
              {operation.parameters.map((parameter) => (
                <div key={`${parameter.in} ${parameter.name}`}>
                  <dt>
                    <code>{parameter.name}</code>{" "}
                    <span className="muted">
                      {parameter.in}, {typeText(schemas, parameter.schema)}
                      {!parameter.required && ", optional"}
                    </span>
                  </dt>
                  <dd>
                    <Inline text={parameter.description} />
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {operation.requestBody && (
          <>
            <h4>Request body</h4>
            {operation.requestBody.description && (
              <p>
                <Inline text={operation.requestBody.description} />
              </p>
            )}
            {!operation.requestBody.required && (
              <p>Optional: a request without a body sends no fields.</p>
            )}
            {json(operation.requestBody) ? (
              <Fields schemas={schemas} schema={json(operation.requestBody)} />
            ) : (
              <MediaTypes body={operation.requestBody} />
            )}
          </>
        )}
        <h4>Response</h4>
        {status !== "200" && (
          <p>
            Status <code>{status}</code>.
          </p>
        )}
        {answer.headers && (
          <p>
            Headers:
            <ResponseHeaders schemas={schemas} body={answer} />
          </p>
        )}
        {answer.content && !json(answer) ? (
          <MediaTypes body={answer} />
        ) : (
          <Fields schemas={schemas} schema={json(answer)} />
        )}
        {!!errors.length && (
          <>
            <h4>Errors</h4>
            <p>
              Each has the <a href="#errors">error shape</a>.
            </p>
            <dl className="api-fields">
              {errors.map(([code, error]) => (
                <div key={code}>
                  <dt>
                    <code>{code}</code>
                  </dt>
                  <dd>
                    <Inline text={error.description} />
                    <ResponseHeaders schemas={schemas} body={error} />
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </section>
    );
  });
}
