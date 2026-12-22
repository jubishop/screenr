import type { Person } from "../shared";
import {
  dailyRequestLimit,
  keyConnectionLimit,
  keyQueryLimit,
} from "./key-limits";
import type { LimitName } from "./request-limits";
import { jsonLimit } from "./request-body";
import { activityRoutes } from "./api-v1-activity";
import { itemSchemas, person } from "./api-v1-items";
import { readRoutes } from "./api-v1-reads";
import { recommendationWrites } from "./api-v1-recommendations";
import { writeRoutes } from "./api-v1-writes";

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
// The refusals a route documents beyond the shared ones, by status.
type ErrorStatus = "400" | "403" | "404" | "413" | "415" | "429" | "502";
type Documented = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  // Segments after /api/v1, such as "/me" or "/people/{username}", where a
  // segment in braces names a path parameter that pathParameters describes.
  path: string;
  operationId: string;
  summary: string;
  description: string;
  // The query parameters it reads; a list reads pageParameters.
  query?: QueryParameter[];
  // A write's JSON request body, an object whose fields `run` reads as
  // `body`. A request may leave the body out when no field is required.
  body?: Schema;
  // The most bytes `body` may hold, when it isn't jsonLimit.
  bodyLimit?: number;
  // A write whose request body is a JPEG image of at most this many bytes,
  // which `run` reads as `upload`.
  upload?: number;
  // Its refusals beyond the shared ones, by status, such as 404.
  errors?: Partial<Record<ErrorStatus, string>>;
  // Its success: 200 unless it says 201, for a POST that makes something,
  // or 204, for a change that answers without a body.
  status?: 201 | 204;
  // The success's JSON body, or for an `image` route, which answers a
  // Response with the image itself, the image's. A 204 route has none.
  response?: Schema;
  image?: true;
};
// What a member route's `run` receives: the key's member, the path's
// parameters by name, the query, and a write's JSON body, or {} without one,
// or its `upload`.
export type MemberRequest = {
  userId: string;
  user: Person;
  path: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  upload?: Buffer;
};
// A route that needs a member's key. It draws on the member's request
// limits: a write on `writes`, as the apps' changes do, and a read that the
// apps' limits don't cover on `key-reads`.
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
    // The Person that every read names a member with.
    response: { $ref: "#/components/schemas/Person" },
    run: async ({ user }) => person(user),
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
  ...activityRoutes,
  ...readRoutes,
  ...writeRoutes,
  ...recommendationWrites,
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
    comment: { description: "A reply's ID.", schema: { type: "string" } },
    notification: {
      description: "A notification's ID.",
      schema: { type: "string" },
    },
    invitation: {
      description: "An invitation's ID.",
      schema: { type: "string" },
    },
    recommendation: {
      description: "A recommendation's ID.",
      schema: { type: "string" },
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
const retryAfter = {
  "Retry-After": {
    schema: { type: "integer" },
    description: "Whole seconds to wait before the next request.",
  },
};
const requestsADay = dailyRequestLimit.toLocaleString("en-US");
// What a key's answer says about its day (key-limits.ts).
const dailyHeaders = {
  "Screenr-Daily-Limit": {
    schema: { type: "integer" },
    description: "The requests your key can make in a UTC day.",
  },
  "Screenr-Daily-Remaining": {
    schema: { type: "integer" },
    description: "How many of those are left today.",
  },
};

// The refusals each route shares with others of its kind, by status, before
// its own refusals of the same status.
const sharedErrors = (route: V1Route): Record<string, string> => ({
  ...(route.body && {
    "400": "The body isn't a JSON object.",
    "413": `The body is over ${(route.bodyLimit ?? jsonLimit).toLocaleString("en-US")} bytes.`,
  }),
  ...(route.upload && {
    "413": `The image is over ${route.upload / 1024} KB.`,
  }),
  ...(route.key && {
    "401":
      "The request has no key, or its key is malformed, revoked, or rotated out.",
    "403":
      "The member hasn't agreed to the current terms (`TERMS_NOT_AGREED`) or finished their profile in a Screenr app.",
    "429": `The member's request limit is used up, the key has made its ${requestsADay} requests for the day (\`DAILY_LIMIT_REACHED\`), or it's still running another request (\`REQUEST_IN_PROGRESS\`).`,
    "503":
      route.method === "GET"
        ? "Screenr was too busy with other keys' requests to start this one."
        : "Screenr was too busy with other keys' requests or other changes to make this one, and changed nothing.",
  }),
});
function errorResponses(route: V1Route) {
  const shared = sharedErrors(route);
  const own: Record<string, string> = route.errors ?? {};
  const statuses = [...new Set([...Object.keys(shared), ...Object.keys(own)])];
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      {
        ...errorResponse(
          [shared[status], own[status]].filter(Boolean).join(" Or: "),
        ),
        ...((status === "429" || status === "503") && { headers: retryAfter }),
      },
    ]),
  );
}

// A write's request body: a JSON object, or a JPEG image.
function requestBody(route: V1Route) {
  if (route.body)
    return {
      required: !!(route.body.required as string[] | undefined)?.length,
      content: { "application/json": { schema: route.body } },
    };
  if (route.upload)
    return {
      required: true,
      content: {
        "image/jpeg": { schema: { type: "string", format: "binary" } },
      },
    };
}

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
    const body = requestBody(route);
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = {
      operationId: route.operationId,
      summary: route.summary,
      description: route.description,
      security: route.key ? [{ apiKey: [] }] : [],
      ...(parameters.length && { parameters }),
      ...(body && { requestBody: body }),
      responses: {
        [String(route.status ?? 200)]: {
          description: route.summary,
          ...(route.key && { headers: dailyHeaders }),
          ...(route.response && {
            content: Object.fromEntries(
              (route.image ? imageTypes : ["application/json"]).map((type) => [
                type,
                { schema: route.response },
              ]),
            ),
          }),
        },
        ...errorResponses(route),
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
        "Each change runs as the same change in the apps does, with the same checks, notifications, emails, and pushes. A change that takes details reads them from a JSON object in its body, and a photo upload reads the JPEG image itself. A change answers 201 with something new it made, such as a reply, 200 with what it changed, or 204 without a body when it leaves nothing to show, as most removals and a report do.",
        "An AI agent with your key can recommend titles to you, which only you see. No app makes that change, and you answer in the apps alone: a key reads whether you dismissed a recommendation and your note on it, but can't dismiss one or write the note. Adding them answers 200 with a result for each title, even one it refuses.",
        "Lists are paginated, newest first: pass a page's `nextCursor` as `cursor` for the next one. `since` and `until` select the items created or last edited in a window, by each item's `updatedAt`, or its `createdAt` when it can't be edited. Counts and read state, such as an entry's `commentCount`, an invitation's `uses`, or a notification's `read`, are as of the read and aren't edits. Lists don't report removals, and an older item that becomes readable, such as a new friend's, falls outside a later window, so a script that needs an exact copy of one reads the whole list again.",
        "To keep a copy of everything you can see, use two reads together. `GET /activity` returns whatever is new or edited since the `nextSince` of the last time you read it. `GET /activity/ids` then lists everything you can see now: delete what it lacks from the copy, and read what the copy lacks with `GET /activity` again, from the oldest of it.",
        `So that scripts can't slow Screenr down, a key makes at most ${requestsADay} requests a day, reads and changes together, and runs one at a time, beside each route's own limit. The day starts at midnight UTC, and \`Screenr-Daily-Remaining\` says how many are left. All keys together share ${keyConnectionLimit} of Screenr's database connections, and a query stops after ${keyQueryLimit / 1000} seconds. A request refused with 429 or 503 doesn't count toward the day; wait as its \`Retry-After\` says.`,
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
