import type { Person } from "../shared";
import type { LimitName } from "./request-limits";
import { itemSchemas } from "./api-v1-items";
import { readRoutes } from "./api-v1-reads";

// The member API's routes at /api/v1 (docs/member-api.md,
// docs/data-and-access.md#member-api). Each route is declared once, with its
// method, path, the request limit a key's request draws on, its
// documentation, and what it answers. The route in
// src/app/api/v1/[[...path]] serves these alone and applies the shared rules:
// the key, request limits, terms agreement, and profile. The same
// declarations build GET /api/v1/openapi.json, and the API reference renders
// from them, so neither can leave a route out.

// A JSON Schema, as OpenAPI 3.1 reads it.
export type Schema = Record<string, unknown>;
// A query parameter, as OpenAPI describes one.
export type QueryParameter = {
  name: string;
  in: "query";
  description: string;
  required?: boolean;
  schema: Schema;
};
type Documented = {
  method: "GET";
  // Segments after /api/v1, such as "/me" or "/people/{username}", where a
  // segment in braces names a path parameter that pathParameters describes.
  path: string;
  operationId: string;
  summary: string;
  description: string;
  // The query parameters it reads; a list reads pageParameters.
  query?: QueryParameter[];
  // Its refusals beyond the shared ones, by status, such as 404.
  errors?: Partial<Record<"400" | "403" | "404", string>>;
  // The 200 response's JSON body, or for an `image` route, which answers
  // a Response with the image itself, the image's.
  response: Schema;
  image?: true;
};
// What a member route's `run` receives: the key's member, the path's
// parameters by name, and the query.
export type MemberRequest = {
  userId: string;
  user: Person;
  path: Record<string, string>;
  query: URLSearchParams;
};
// A route that needs a member's key. It draws on the member's request
// limits; a read that the apps' limits don't cover draws on `key-reads`.
export type MemberRoute = Documented & {
  key: true;
  limit: LimitName;
  run: (request: MemberRequest) => Promise<unknown>;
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
  ...readRoutes,
];

// Each path parameter's description, by name.
const pathParameters: Record<string, { description: string; schema: Schema }> =
  {
    username: {
      description: "A member's username, in any case.",
      schema: { type: "string" },
    },
    title: {
      description: "Screenr's title ID, such as `movie:603` or `tv:1396`.",
      schema: { type: "string", pattern: "^(movie|tv):[1-9][0-9]*$" },
    },
    entry: { description: "An entry's ID.", schema: { type: "string" } },
    season: {
      description: "A season's number.",
      schema: { type: "integer", minimum: 1 },
    },
  };
const parameterName = (segment: string) =>
  /^\{(\w+)\}$/.exec(segment)?.[1] ?? null;

// The path parameters of `segments` after /api/v1 for `route`, or null when
// the route's path doesn't match. A literal segment matches only itself and
// a parameter any segment, so no literal path may share a parameter's place.
function matchPath(route: V1Route, segments: string[]) {
  const parts = route.path.split("/").slice(1);
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [index, part] of parts.entries()) {
    const segment = segments[index];
    const name = parameterName(part);
    if (name && segment && !segment.includes("/")) params[name] = segment;
    else if (part !== segment) return null;
  }
  return params;
}

// The route at `segments` after /api/v1 for `method`, with its path
// parameters; else the methods the path has routes for, which may be none.
export function findV1Route(
  segments: string[],
  method: string,
): { route: V1Route; path: Record<string, string> } | { allowed: string[] } {
  const matches = v1Routes.flatMap((route) => {
    const path = matchPath(route, segments);
    return path ? [{ route, path }] : [];
  });
  return (
    matches.find(({ route }) => route.method === method) ?? {
      allowed: matches.map(({ route }) => route.method),
    }
  );
}

// The types of a profile photo, which an image route answers with.
const imageTypes = ["image/jpeg", "image/png", "image/webp"];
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
    const parameters = [
      ...route.path
        .split("/")
        .flatMap((part) => parameterName(part) ?? [])
        .map((name) => ({
          name,
          in: "path",
          required: true,
          ...pathParameters[name],
        })),
      ...(route.query ?? []),
    ];
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = {
      operationId: route.operationId,
      summary: route.summary,
      description: route.description,
      security: route.key ? [{ apiKey: [] }] : [],
      ...(parameters.length && { parameters }),
      responses: {
        "200": {
          description: route.summary,
          content: Object.fromEntries(
            (route.image ? imageTypes : ["application/json"]).map((type) => [
              type,
              { schema: route.response },
            ]),
          ),
        },
        ...Object.fromEntries(
          Object.entries(route.errors ?? {}).map(([status, description]) => [
            status,
            errorResponse(description),
          ]),
        ),
        ...(route.key && {
          "401": errorResponse(
            "The request has no key, or its key is malformed, revoked, or rotated out.",
          ),
          "403": errorResponse(
            [
              "The member hasn't agreed to the current terms (`TERMS_NOT_AGREED`) or finished their profile in a Screenr app.",
              route.errors?.["403"],
            ]
              .filter(Boolean)
              .join(" Or: "),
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
      description: [
        "Read and change your own Screenr data with the personal API key from Settings. Send it as `Authorization: Bearer <key>`. Version 1 only adds things; a breaking change needs a new version.",
        "Each read applies the same rules as the Screenr apps when it runs, so you read only what you can see there, and blocking, unfriending, and removal take effect at once.",
        "Lists are paginated, newest first: pass a page's `nextCursor` as `cursor` for the next one. `since` and `until` select the items created or last edited in a window, by each item's `updatedAt`, or its `createdAt` when it can't be edited. Counts and read state, such as an entry's `commentCount`, an invitation's `uses`, or a notification's `read`, are as of the read and aren't edits. Lists don't report removals, and an older item that becomes readable, such as a new friend's, falls outside a later window, so a script that needs an exact copy reads the whole list again.",
        "Titles come from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.",
      ].join("\n\n"),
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
      schemas: { Error: error, ...itemSchemas },
    },
    paths,
  };
}
