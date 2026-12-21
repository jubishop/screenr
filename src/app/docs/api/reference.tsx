import {
  openApiDocument,
  v1Routes,
  type V1Route,
} from "../../../server/api-v1";
import { limits, type LimitName } from "../../../server/request-limits";

// The member API reference on /docs/api. It renders each route that
// src/server/api-v1.ts declares from the OpenAPI document those declarations
// build, which GET /api/v1/openapi.json serves, so the page and the document
// describe the same routes, parameters, bodies, and responses.
// tests/app/api-docs.test.ts fails when the document uses a field this file
// doesn't show.

// The parts of OpenAPI 3.1 and JSON Schema that the reference shows.
type Schema = {
  $ref?: string;
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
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

// What shares each request limit, as a member reads it.
const sharedBy: Record<LimitName, string> = {
  writes: "every change you make, here and in the apps",
  search: "every search, here and in the apps",
  "resolve-title": "every title lookup, here and in the apps",
  seasons: "season and episode lists, here and in the apps",
  "new-title": "titles Screenr hasn’t stored yet, here and in the apps",
  "key-reads": "this API’s reads that have no other limit",
};

// A limit as a member reads it, such as "60 requests at once, then 1 more
// each second".
export function limitText(name: LimitName) {
  const { burst, every } = limits[name];
  const seconds = every / 1000;
  return `${burst} requests at once, then 1 more ${
    seconds === 1 ? "each second" : `every ${seconds} seconds`
  }`;
}

// Text with Markdown code spans, as OpenAPI descriptions write them.
function Inline({ text = "" }: { text?: string }) {
  return text
    .split("`")
    .map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}

const resolve = (schemas: Schemas, schema: Schema = {}): Schema =>
  schema.$ref
    ? resolve(
        schemas,
        schemas[schema.$ref.replace("#/components/schemas/", "")],
      )
    : schema;

function typeText(schemas: Schemas, schema?: Schema): string {
  const resolved = resolve(schemas, schema);
  if (resolved.enum)
    return `one of ${resolved.enum.map((value) => JSON.stringify(value)).join(", ")}`;
  const types = [resolved.type ?? []].flat();
  if (!types.length) return "any JSON value";
  return types
    .map((type) =>
      type === "array" ? `array of ${typeText(schemas, resolved.items)}` : type,
    )
    .join(" or ");
}

// An object's fields, or an array's items' fields, with nested objects'
// fields beneath theirs; any other value as its type.
function Fields({ schemas, schema }: { schemas: Schemas; schema?: Schema }) {
  if (!schema) return <p>No body.</p>;
  const resolved = resolve(schemas, schema);
  const object =
    resolved.type === "array" ? resolve(schemas, resolved.items) : resolved;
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
          const value = resolve(schemas, field);
          const nested =
            value.properties ?? resolve(schemas, value.items).properties;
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
                <Inline text={value.description} />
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
            <Fields schemas={schemas} schema={json(operation.requestBody)} />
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
        <Fields schemas={schemas} schema={json(answer)} />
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
