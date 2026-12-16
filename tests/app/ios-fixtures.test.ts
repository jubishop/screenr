import {
  test,
  before,
  after,
  beforeEach,
  afterEach,
  mock,
  type TestContext,
} from "node:test";
import assert from "node:assert/strict";
import {
  captureFailures,
  captureLog,
  db,
  failureEvents,
  useDatabase,
} from "./social-fixture";
import {
  saveDatabase,
  verifyFixture,
  verifyNoStaleFixtures,
  type Fixture,
} from "./ios-fixtures";
import { buildWorld, startCatalog, type World } from "./ios-fixture-world";
import { catalogClock } from "./catalog-clock";
import { send, type Case } from "./ios-fixture-cases";
import { screens } from "./ios-fixture-screens";
import { actions, errors } from "./ios-fixture-actions";
import {
  authCases,
  authReadCases,
  recordAuth,
  recordAuthRead,
} from "./ios-fixture-auth";
import { pushCases, recordPush } from "./ios-fixture-pushes";
import type { Action } from "../../src/server/actions";
import { reportReasons } from "../../src/shared";

// Checks the iPhone app's API fixtures (docs/testing.md#iphone-api-fixtures)
// against real API responses, or writes them with `npm run fixtures:ios`:
// every screen route and every action, with the optional and edge states the
// app must decode. Each fixture file names one case. The case tables live
// beside this file, one module per fixture family: ios-fixture-screens.ts,
// ios-fixture-actions.ts, ios-fixture-auth.ts, and ios-fixture-pushes.ts,
// with what they share in ios-fixture-cases.ts.

const { findAction } = await import("../../src/server/actions");
const { readVersion } = await import("../../src/server/screens");
const { parseMemberRoute } = await import("../../src/member-routes");
const { refillRequestLimits } = await import("../../src/server/request-limits");

// The actions with fixture cases that the server's action table lets a
// signed-in person use as `allowed` says.
const actionsWhere = (allowed: (action: Action) => boolean) =>
  Object.entries(actions)
    .filter(([action, variants]) =>
      Object.values(variants).some((item) => {
        const declared = findAction(action, item.method);
        return declared && allowed(declared);
      }),
    )
    .map(([action]) => action)
    .sort();

// The actions a signed-in member can use before setting up a profile, as the
// server's action table declares them. The app's fixture API answers every
// other action with errors/incomplete-profile until setup succeeds.
const ruleFile = "rules/before-profile.json";
async function recordRules() {
  assert.ok(findAction("screen", "GET")?.profile);
  await verifyFixture(ruleFile, {
    description:
      "The actions a signed-in member can use before setting up a profile. Every other action answers errors/incomplete-profile.",
    actions: actionsWhere((action) => !action.profile),
  });
}

// The actions a signed-in person can use before agreeing to the current
// terms. The app's fixture API answers every other action with
// errors/terms-required until an agreement succeeds.
const termsRuleFile = "rules/before-terms.json";
async function recordTermsRule() {
  await verifyFixture(termsRuleFile, {
    description:
      "The actions a signed-in person can use before agreeing to the current terms. Every other action answers errors/terms-required.",
    actions: actionsWhere((action) => !action.profile && !action.terms),
  });
}

const cases: [string, Case][] = [
  ...Object.entries(screens).flatMap(([kind, variants]) =>
    Object.entries(variants).map(([name, item]): [string, Case] => [
      `screen/${kind}/${name}.json`,
      {
        ...item,
        // Each screen case covers the route it is filed under.
        request: async (world) => {
          const request = await item.request(world);
          assert.equal(
            parseMemberRoute(String(request.query?.path)).kind,
            kind,
          );
          return request;
        },
      },
    ]),
  ),
  ...Object.entries(actions).flatMap(([action, variants]) =>
    Object.entries(variants).map(([name, item]): [string, Case] => [
      `actions/${action}/${name}.json`,
      {
        ...item,
        request: async (world) => {
          const request = await item.request(world);
          assert.equal(request.action, action);
          const declared = findAction(action, item.method);
          assert.ok(declared);
          // The app names only the fields that the action declares, as the
          // web's type check requires of the web.
          const fields = declared.fields.map((field) =>
            field.replace(/\?$/, ""),
          );
          for (const name of Object.keys(request.query ?? request.body ?? {}))
            assert.ok(fields.includes(name), `${action} reads no ${name}`);
          return request;
        },
      },
    ]),
  ),
  ...Object.entries(errors).map(([name, item]): [string, Case] => [
    `errors/${name}.json`,
    item,
  ]),
];

async function record(file: string, item: Case, world: World) {
  const request = await item.request(world);
  const printed = item.failures && captureFailures();
  const logged = item.logs && captureLog();
  const result = await send(world, item.viewer, request, item.method);
  assert.equal(
    result.status,
    item.status,
    `${file} responded ${JSON.stringify(result.body)}`,
  );
  if (printed) assert.deepEqual(failureEvents(printed), item.failures);
  if (item.logs) assert.deepEqual(logged, item.logs(world));
  const fixture: Fixture = world.placeholders.scrub({
    description: item.description,
    viewer: item.viewer,
    request: {
      method: item.method,
      action: request.action,
      path: result.path,
      ...(item.method === "GET" && { query: request.query ?? {} }),
      ...(request.headers && { headers: request.headers }),
      ...(item.method === "POST" &&
        (request.upload
          ? {
              upload: {
                contentType: request.upload.contentType,
                bytes: request.upload.bytes.length,
              },
            }
          : { body: request.body ?? {} })),
    },
    response: {
      status: result.status,
      ...(result.etag && { etag: result.etag }),
      body: result.body,
    },
  });
  // A body's version is the server's ETag for the fixture body.
  if (result.etag && result.status === 200)
    fixture.response.etag = readVersion(JSON.stringify(fixture.response.body));
  await verifyFixture(file, fixture);
}

let world: World;
let saved: Awaited<ReturnType<typeof saveDatabase>>;
let closeCatalog: () => void;
// Each case that changes the world restores it, so no reset runs between them.
useDatabase({
  reset: false,
  cleanUp: async () => {
    await saved?.remove();
    // Later suites start without this world's members and titles.
    await db.query(
      'TRUNCATE "user", verification, title RESTART IDENTITY CASCADE',
    );
  },
});
before(async () => {
  closeCatalog = await startCatalog();
  world = await buildWorld();
  saved = await saveDatabase();
});
// Each case runs the catalog's deadlines on a clock that only it moves, so
// load that holds a fake reply never times out a request or ends a list's
// refresh budget before the answer its fixture records is stored (#855).
beforeEach((t) => {
  catalogClock(t as TestContext);
});
// Each case is a request of its own, never part of a viewer's burst.
afterEach(() => {
  mock.restoreAll();
  delete process.env.SCREENR_IOS_MINIMUM_BUILD;
  refillRequestLimits();
});
after(() => closeCatalog?.());

// Reads share the world. Each write, and each read that changes the world,
// starts from the saved world, so no case sees another's changes.
const changes = (item: Case) => item.method === "POST" || item.changesWorld;
for (const [file, item] of cases.filter(([, item]) => !changes(item)))
  test(file, () => record(file, item, world));
for (const [file, item] of cases.filter(([, item]) => changes(item)))
  test(file, async () => {
    await saved.restore();
    await record(file, item, world);
  });
for (const [file, path, item] of authCases)
  test(file, async (t) => {
    await saved.restore();
    if (item.after) t.after(item.after);
    await recordAuth(file, path, item, world);
  });
for (const [file, path, item] of authReadCases)
  test(file, async () => {
    await saved.restore();
    await recordAuthRead(file, path, item, world);
  });
for (const [file, item] of pushCases)
  test(file, async () => {
    await saved.restore();
    await recordPush(file, item, world);
  });
test(ruleFile, recordRules);
test(termsRuleFile, recordTermsRule);

// The reasons a member can give for a report, which the app offers in this
// order with these labels.
const reasonsFile = "rules/report-reasons.json";
test(reasonsFile, () =>
  verifyFixture(reasonsFile, {
    description:
      "The reasons a member can give when reporting a post, review, comment, or profile, in the order and with the labels the report form shows.",
    reasons: reportReasons,
  }),
);

// The case tables' types require an entry for each route kind and action.
test("every screen route and action has a fixture case", () => {
  for (const [group, variants] of [
    ...Object.entries(screens),
    ...Object.entries(actions),
  ])
    assert.ok(Object.keys(variants).length, `${group} has no case`);
});

test("every iPhone fixture has a case", () =>
  verifyNoStaleFixtures(
    new Set([
      ...[...cases, ...authCases, ...authReadCases, ...pushCases].map(
        ([file]) => file,
      ),
      ruleFile,
      termsRuleFile,
      reasonsFile,
    ]),
  ));
