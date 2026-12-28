import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The guide at /docs/recommendations that a member's AI agent follows to set
// up and add recommendations
// (docs/for-you.md#the-guide-is-a-setup-interview-and-an-api-manual). It
// renders without JavaScript, as these tests read it.

const { default: Guide } =
  await import("../../src/app/(documents)/docs/recommendations/page");
const { default: ApiDocs } =
  await import("../../src/app/(documents)/docs/api/page");
const { findV1Route, v1Routes } = await import("../../src/server/api-v1");
const { dailyRequestLimit } = await import("../../src/server/key-limits");
const { dailyRecommendationLimit, waitingRecommendationLimit } =
  await import("../../src/server/recommendations");
const { limits } = await import("../../src/server/request-limits");
const { recommendationReasonLimit } = await import("../../src/shared");

const page = renderToStaticMarkup(createElement(Guide));
const apiDocs = renderToStaticMarkup(createElement(ApiDocs));
// The guide's text, as an agent reads it.
const text = page
  .replace(/<[^>]+>/g, " ")
  .replaceAll("&quot;", '"')
  .replaceAll("&#x27;", "'")
  .replaceAll("&amp;", "&");
const section = (id: string, end?: string) =>
  page.slice(
    page.indexOf(`id="${id}"`),
    end ? page.indexOf(`id="${end}"`) : undefined,
  );

test("every endpoint the recommendations guide names exists, with its documentation", () => {
  const named = [
    ...text.matchAll(/\b(GET|POST|PUT|PATCH|DELETE) \/api\/v1(\/[\w/{}.-]*)/g),
  ].map(([, method, path]) => `${method} ${path}`);
  const declared = v1Routes.map((route) => `${route.method} ${route.path}`);
  for (const name of named) assert.ok(declared.includes(name), name);
  for (const needed of [
    "GET /activity",
    "GET /activity/ids",
    "GET /me/recommendations",
    "POST /me/recommendations",
  ])
    assert.ok(named.includes(needed), `The guide names ${needed}`);

  // The curl examples call real endpoints too, a POST where they send a body.
  const examples = [
    ...page.matchAll(/<pre><code>(curl [\s\S]*?)<\/code><\/pre>/g),
  ].map(([, example]) => example);
  assert.ok(examples.length);
  for (const example of examples) {
    const path = /https:\/\/screenr\.club\/api\/v1(\/[^\s?]*)/.exec(example);
    assert.ok(path, example);
    const method = / -d /.test(example) ? "POST" : "GET";
    assert.ok(
      "route" in findV1Route(path[1].slice(1).split("/"), method),
      `${method} ${path[1]}`,
    );
  }

  // Each link into the API documentation has a place there.
  const links = [...page.matchAll(/href="\/docs\/api#([^"]+)"/g)];
  assert.ok(links.length);
  for (const [, id] of links) assert.ok(apiDocs.includes(`id="${id}"`), id);
});

test("the guide opens with the member's prompt, then the interview, before the API", () => {
  assert.ok(
    text.includes(
      "Read https://screenr.club/docs/recommendations and set up Screenr recommendations for me.",
    ),
  );
  const headings = [...page.matchAll(/<h2 id="([^"]+)">/g)].map(([, id]) => id);
  assert.deepEqual(headings, ["start", "interview", "api"]);
  assert.ok(
    section("start", "interview").includes("You → Settings"),
    "The member learns where to make a key",
  );
});

test("the guide's limits are the ones Screenr enforces, with every refusal", () => {
  const api = section("api");
  for (const limit of [
    `${dailyRecommendationLimit} new recommendations in any 24 hours`,
    `holds at most ${waitingRecommendationLimit}`,
    `${recommendationReasonLimit} characters`,
    `${dailyRequestLimit.toLocaleString("en-US")} requests a day`,
    `${limits["key-reads"].burst} requests in a row`,
    `${limits.writes.burst} requests in a row`,
    `${limits.search.burst} requests in a row`,
  ])
    assert.ok(api.includes(limit), limit);
  const add = v1Routes.find(
    (route) => route.operationId === "addRecommendations",
  )!;
  const { results } = (
    add.response as {
      properties: {
        results: { items: { properties: { code: { enum: string[] } } } };
      };
    }
  ).properties;
  for (const code of [
    ...results.items.properties.code.enum,
    "DAILY_LIMIT_REACHED",
    "REQUEST_IN_PROGRESS",
    "Screenr-Daily-Limit",
    "Screenr-Daily-Remaining",
    "Retry-After",
  ])
    assert.ok(api.includes(`<code>${code}</code>`), code);
});

// The owner doesn't want the guide to suggest it
// (docs/for-you.md#only-dismiss-or-the-agent-takes-one-off-the-list).
test("the guide doesn't suggest that agents withdraw recommendations", () => {
  assert.doesNotMatch(text, /withdr/i);
});

test("the API documentation links to the guide", () => {
  assert.ok(apiDocs.includes('href="/docs/recommendations"'));
});
