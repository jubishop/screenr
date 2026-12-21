import type { Person } from "../shared";
import type { LimitName } from "./request-limits";

// The member API's routes at /api/v1 (docs/member-api.md,
// docs/data-and-access.md#member-api). Each route is declared once, with its
// method, path, the request limit a key's request draws on, its
// documentation, and what it answers. The route in
// src/app/api/v1/[[...path]] serves these alone and applies the shared rules:
// the key, request limits, terms agreement, and profile. The same
// declarations build GET /api/v1/openapi.json, and the API reference renders
// from them, so neither can leave a route out.

// A JSON Schema, as OpenAPI 3.1 reads it.
type Schema = Record<string, unknown>;
type Documented = {
  method: "GET";
  // Segments after /api/v1, such as "/me".
  path: string;
  operationId: string;
  summary: string;
  description: string;
  // The 200 response's JSON body.
  response: Schema;
};
// A route that needs a member's key. It draws on the member's request
// limits; a read that the apps' limits don't cover draws on `key-reads`.
type MemberRoute = Documented & {
  key: true;
  limit: LimitName;
  run: (member: { userId: string; user: Person }) => Promise<unknown>;
};
// A route anyone can read, such as the API description.
type PublicRoute = Documented & {
  key: false;
  run: () => Promise<unknown>;
};
export type V1Route = MemberRoute | PublicRoute;

const error: Schema = {
  type: "object",
  required: ["error"],
  properties: {
    error: { type: "string", description: "A message to show as it is." },
    code: {
      type: "string",
      description:
        "Names a refusal that a script may handle, such as `TERMS_NOT_AGREED`.",
    },
  },
};

export const v1Routes: V1Route[] = [
  {
    method: "GET",
    path: "/me",
    operationId: "getMe",
    summary: "The key's member",
    description:
      "Who the key belongs to: the member's user ID, username, and display name. Use it to check a key.",
    key: true,
    limit: "key-reads",
    response: {
      type: "object",
      required: ["user_id", "username", "display_name"],
      properties: {
        user_id: {
          type: "string",
          description: "The member's ID, which never changes.",
        },
        username: {
          type: "string",
          description: "The member's username, as in their profile's link.",
        },
        display_name: {
          type: "string",
          description: "The name the member shows in Screenr.",
        },
      },
    },
    run: async ({ user }) => ({
      user_id: user.user_id,
      username: user.username,
      display_name: user.display_name,
    }),
  },
  {
    method: "GET",
    path: "/openapi.json",
    operationId: "getOpenApi",
    summary: "This API's description",
    description:
      "An OpenAPI 3.1 description of every route, for scripts and tools. It needs no key.",
    key: false,
    response: { type: "object" },
    run: async () => openApiDocument(),
  },
];

// The route at `segments` after /api/v1 for `method`; else the methods the
// path has routes for, which may be none.
export function findV1Route(
  segments: string[],
  method: string,
): V1Route | { allowed: string[] } {
  const path = `/${segments.join("/")}`;
  const matches = v1Routes.filter(
    (route) =>
      route.path === path &&
      segments.every((segment) => !segment.includes("/")),
  );
  return (
    matches.find((route) => route.method === method) ?? {
      allowed: matches.map((route) => route.method),
    }
  );
}

const errorResponse = (description: string) => ({
  description,
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/Error" } },
  },
});

// The OpenAPI document for every route.
export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of v1Routes) {
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = {
      operationId: route.operationId,
      summary: route.summary,
      description: route.description,
      security: route.key ? [{ apiKey: [] }] : [],
      responses: {
        "200": {
          description: route.summary,
          content: { "application/json": { schema: route.response } },
        },
        ...(route.key && {
          "401": errorResponse(
            "The request has no key, or its key is malformed, revoked, or rotated out.",
          ),
          "403": errorResponse(
            "The member hasn't agreed to the current terms (`TERMS_NOT_AGREED`) or finished their profile in a Screenr app.",
          ),
          "429": {
            ...errorResponse(
              "The member's request limit is used up. Wait as `Retry-After` says.",
            ),
            headers: {
              "Retry-After": {
                schema: { type: "integer" },
                description: "Whole seconds until the next request can pass.",
              },
            },
          },
        }),
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Screenr member API",
      version: "1",
      description:
        "Read and change your own Screenr data with the personal API key from Settings. Send it as `Authorization: Bearer <key>`. Version 1 only adds things; a breaking change needs a new version.",
    },
    servers: [{ url: "/api/v1" }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: {
        apiKey: {
          type: "http",
          scheme: "bearer",
          description:
            "Your personal API key, which starts with `screenr_`. Generate, rotate, or revoke it in Settings.",
        },
      },
      schemas: { Error: error },
    },
    paths,
  };
}
