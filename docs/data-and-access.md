---
status: current
---

# Data and access rules

This page describes how the running app stores shared social data, applies
current relationship and access rules, orders domain writes, and migrates its
schema. The [product brief](product-brief.md) holds the accepted access
decisions, and the
[implementation approach](application-stack.md#implementation-approach) sets
the conventions this code follows.

## Shared feeds and access checks

The [shared-feed implementation and migration](title-feed.md#shared-feed-implementation)
describe item identity, old-link redirects, and compatibility with the previous
release. Shared reads and writes live in `src/server/` by area: `profiles.ts`,
`relationships.ts`, `feed.ts` (the shared feed read path), `title-actions.ts`
(Recommend, [watch statuses](title-feed.md#watch-progress-entries), and the
[profile top 10](profile-top-ten.md#implementation) lifecycle), `top-ten.ts`,
`reviews.ts` ([ratings and reviews](title-feed.md#reviews)), `comments.ts`,
and `reactions.ts`. PostgreSQL functions
`screenr_can_read` and `screenr_blocked` apply the same current relationship
rules to threads, cards, and comments. Feed reads apply those rules once per
statement, through the reader's readable owners and each owner's readers,
rather than once per row
([feed implementation](title-feed.md#shared-feed-implementation)). `screenr_friends` lists a person's
friends, each an accepted friendship where neither person has blocked the
other, for profiles, People suggestions, Friends recommend, and Find a title
suggestions; each caller adds its own checks between the viewer and those
friends. `screenr_blocked` also keeps the
[demo circle for Apple review](running-screenr.md#demo-circle-for-apple-review)
and real members apart, and hides a
[suspended member](#member-suspension) from everyone. Feed reads apply the
same rule through `screenr_hidden`, which lists everyone hidden from the
reader. Migration `059-hidden-people.sql` defines it beside `screenr_blocked`,
and `tests/app/discussion-access.test.ts` checks that the two agree, so a new
part of the rule changes both there
([issue #593](https://github.com/jubishop/screenr/issues/593)). The title page friend line comes
from the viewer's title feed read, so it names only friends whose entries
that feed shows. Friendship pairs are ordered by
PostgreSQL, including mixed-case auth IDs. No private feed or permission
result is persistently cached; the web process remembers only the version
hash of each feed and profile screen it sent, as the
[refresh behavior](#write-lock-and-refresh-behavior) describes.

## API actions

`/api/screenr/[action]` serves the actions declared in
`src/server/actions.ts`. Each entry names its HTTP method and the fields it
reads from the query or JSON body, and calls the services that validate them.
Its result becomes the JSON response; an action without one responds
`{ ok: true }`. The route applies the shared rules in this order:

1. A `Screenr-Client` header must name an iPhone app build at or above the
   minimum (400 or 426); see [client headers](#client-headers).
2. A POST must come from the app's origin (403), unless it carries a
   [bearer token](#native-client-sessions).
3. The request needs a session (401).
4. Each POST, `search`, `resolve-title`, `seasons`, and `episodes` request
   draws on the person's [request limits](#request-limits) (429).
5. No query key or value may hold U+0000, which PostgreSQL text can't (400).
6. Every action except the [terms agreement](#terms-agreement) itself,
   setup details, and account deletion needs an agreement to the current
   terms (403 with code `TERMS_NOT_AGREED`), from every client and build.
7. Every action except profile setup and its
   [details](#invitation-tokens), photo changes, the terms agreement, and
   [account deletion](#account-deletion) needs a completed profile (403).
8. An unknown action, or a known one with another method, returns 404.
9. Usage telemetry records the day, with the client that sent the request,
   for member POST actions, photo changes by members, title searches, and
   `screen` reads flagged as the app's visits
   ([active days](usage-telemetry.md#active-days)).
10. A POST body must be a JSON object of at most 16,000 bytes, with no
    U+0000 in any key or string (400 or 413). A photo upload's body is the
    image itself, at most 200 KB.

Better Auth's endpoints refuse a body or query that holds U+0000 the same
way (400), a member path whose segment or query value decodes to it names no
page (404), and a photo URL whose member ID holds it finds no photo (404).

Add an action as one entry, using `read` for a member GET, `write` for a
member POST, `signup` for a POST that runs before profile setup,
`signupRead` for a GET that runs before it, `photo` for a photo change, which
works before and after setup, `photoUpload` for one whose body is the image
itself, or `ungated` for a POST that works with or without a profile or the
terms agreement and records no usage, as the terms agreement and account
deletion do, each with a comment saying why. List the `fields` it reads; only
those reach its `input`, and a name ending in `?` marks one that a request may
leave out. Its `run` receives the user ID, the request's session ID, and the
request headers. Give it an
[iPhone API fixture](testing.md#iphone-api-fixtures) case in the same change.

Each entry keeps its result's type, and `ActionResult<Name>` gives it to the
web ([issue #387](https://github.com/jubishop/screenr/issues/387)). The web
client in `src/components/client.ts` calls actions by name: `api` sends a
write's body, and `read` and `readChanged` send a read's query parameters.
Each returns its action's result type, so `npm run typecheck` fails when a
web reader expects a field that the action no longer returns. Read result
fields by name rather than spreading a result into state, which would hide
a renamed field from the check.

Each entry's fields give `ActionInput<Name>` to the web as well
([issue #579](https://github.com/jubishop/screenr/issues/579)): `api`,
`read`, `readChanged`, and the screen's `mutate` accept only the action's
fields and require each one without a `?`, so `npm run typecheck` fails when
a web call misspells a field. A photo upload sends its image as a `Blob`.
Values stay loose, since the services validate them. Name each field in the
call rather than spreading another object into it: TypeScript checks a
spread's fields only for the ones an action requires. The
[iPhone fixture suite](testing.md#iphone-api-fixtures) checks the app's
requests against the same fields.

### Single notification read

The iPhone Notification Service Extension reads one notification to build
its alert ([decision](ios-app.md#the-extension-fetches-push-content--2026-10-13),
[issue #242](https://github.com/jubishop/screenr/issues/242)):
`GET /api/screenr/notification?id=<notification ID>` with the app's bearer
token. It applies the bell's rules from the `bell_notification` view when
it is read, so blocking, unfriending, and removed comments take effect at
once. It records no usage and marks nothing read.

A visible notification answers
`{ "visible": true, "notification": { … } }`. The object holds the bell's
fields (`id`, `kind`, `actor`, `actorId`, `actorPhoto`, `message`, `href`,
`createdAt`, and `read`) and these:

- `title`: the movie or show's name, or `null`, as for more than one new
  recommendation.
- `excerpt`: the comment's text, a friend's title comment or post, or the
  text that mentions the viewer, on one line, at most 160 characters, ending
  at a word with "…" when cut, with [mentions](title-feed.md#mentions) shown
  as the viewer's feeds show them. It is `null` for friendships, spoilers,
  a friend's other activity, new recommendations, and picks.
- `spoiler`: whether the comment or its entry is marked as a spoiler. A flag
  on a post or review covers its whole thread, and a review's flag covers the
  [combined card](title-feed.md#combined-title-actions) it is in. The server
  omits a spoiler's text, so it never reaches the device before the reader
  reveals it.
- `thread`: the entry's ID, or `null` for friendships, new recommendations,
  and picks. It groups an entry's notifications and is the
  `conversation` of a reply.
- `comment`: the comment's ID, or `null`; a reply's `replyTo`.
- `activity`: for a friend's activity, what they did, from their
  [combined card](title-feed.md#combined-title-actions)'s current entries,
  such as "finished and reviewed Harbor Lights" or "posted"; for a mention,
  where the friend mentioned the viewer, such as "mentioned you in a reply
  about Harbor Lights"; for a pick, "saved Harbor Lights to watch with you";
  `null` for other kinds. A spoiler-flagged review in
  the card sets `spoiler`.

`kind` is `friend_request`, `friend_accepted`, `comment` (on the
recipient's entry), `reply` (addressed to the recipient), `friend_activity`
(a new entry of a friend whose
[activity](notifications.md#friend-activity) the recipient follows),
`mention` (a reply or entry that [mentions](notifications.md#mentions) the
recipient), `pick` (a title a friend saved to
[watch with the recipient](notifications.md#our-picks)), or `recommendation`
(titles the recipient's own AI agent
[recommended](notifications.md#new-recommendations), whose `actor` is "Your
agent" and `actorId` the recipient's own). `actorPhoto` is the photo version
for `/api/photos/<actorId>/<version>`, or `null`.

Every notification the viewer cannot see answers `200` with
`{ "visible": false }`, whether it belongs to someone else, does not exist,
or is hidden by access rules. The single answer reveals nothing about which
applies, and the extension shows its generic alert. An ID that is not a
positive 64-bit integer answers `400`.

### Shared title links

The iPhone share extension asks `GET /api/screenr/resolve-title?url=…&text=…`
which title a shared link or text names
([issue #252](https://github.com/jubishop/screenr/issues/252)). It is a
member read like `search`: the extension sends the app's bearer token from
the shared Keychain group, so a member without a session gets 401 and one
without a profile 403. It records no usage. The answer is
`{ "title": <title> | null, "query": "…" }`; see
[shared links](title-catalog.md#shared-links) for how each site's links
resolve. The extension then reads the title's `screen` and saves Recommend
and Want to watch with the usual `activity` and `watch-status` actions, with
the `title` save surface.

### Request limits

`src/server/request-limits.ts` limits each signed-in person's requests
([issue #588](https://github.com/jubishop/screenr/issues/588),
[issue #829](https://github.com/jubishop/screenr/issues/829)), so one
member, or someone holding a stolen session, can't flood writes that wait on
the [write lock](#write-lock-and-refresh-behavior), spend the shared TMDB
token's rate limit on reads that send TMDB requests on demand, or buffer
enough shared link pages to exhaust the web process's memory. Each limit is
a token bucket for the person, across all their sessions and clients:

| Requests | Burst | Refill |
| --- | --- | --- |
| Every POST action and [member API write](#member-api-writes), together | 30 | 1 a second |
| `search` | 20 | 1 a second |
| `resolve-title` | 3 | 1 every 6 seconds |
| `seasons` and `episodes`, together | 10 | 1 every 2 seconds |
| Title pages of titles never stored and pages of [people](cast-and-crew.md#person-page-implementation) never stored, together | 10 | 1 every 2 seconds |
| [Member API](#member-api) reads that no other limit covers | 60 | 1 a second |

The `search` limit covers the iPhone app's type-ahead, which searches each
time typing pauses for 350 ms: a member typing a 25-character title at 2
characters a second sends 24 searches in 12 seconds
([issue #825](https://github.com/jubishop/screenr/issues/825)). The
discussion composer's [season and episode lists](title-catalog.md#season-and-episode-lists)
have a bucket apart from it, so the pickers and type-ahead never compete,
and a member flipping through a show's seasons stays within it.

A title page limits only the TMDB fetch of a title never stored, whose
details and availability every read requests until one stores it.
`loadScreen` takes the token before those requests, so it covers both the
`screen` read and the web's first page load, which reads the same screen,
without the catalog needing the member's ID. A stored title's page, which
both clients poll in the background, takes none: it refreshes each part at
most daily, or every five minutes while TMDB fails. A page of someone in a
title's cast and crew follows the same rule, with one request instead of
two.

A member API request with an [API key](#api-keys) draws on the same buckets
as the member's sessions: a write on the POST bucket, and a search or
another read the table names on its own. A key's other reads, which the
apps' reads leave unlimited, draw on a bucket of their own, so a script
that loops can't flood the database
([issue #900](https://github.com/jubishop/screenr/issues/900)). It holds a
minute of steady reading at one request a second, which pages through a
member's lists in seconds. [API key limits](#api-key-limits) apply beside
these.

A request that finds its bucket empty gets 429 with `Retry-After`, the whole
seconds until the bucket has a token, and
`{"error":"Too many tries. Wait a moment, then try again."}`, which both
clients show; a refused first page load shows it in the page. Both clients'
title pages keep polling through a 429, so the page loads once a token
returns. Other reads have no limit. The buckets live in the web
process's memory, so a restart, such as a deploy, refills them. A test that
sends one member's requests past a burst to check something else calls
`refillRequestLimits()` between them, and a test that expects the refusal
holds `Date.now` still, since load can stretch a burst past its refill
([issue #970](https://github.com/jubishop/screenr/issues/970)).

### API key limits

`src/server/key-limits.ts` adds hard limits to every
[member API](#member-api) request made with an [API key](#api-keys), so
scripts that call it constantly can't slow the apps down
([decision](member-api.md#hard-limits-for-api-keys--2026-12-21),
[issue #941](https://github.com/jubishop/screenr/issues/941)). The apps' own
requests, and `GET /api/v1/openapi.json`, which needs no key, never count.

| Limit | Refusal |
| --- | --- |
| 1,000 requests a UTC day for a member's key, reads and changes together | 429 with code `DAILY_LIMIT_REACHED`, and `Retry-After` until midnight UTC |
| One request at a time for a key | 429 with code `REQUEST_IN_PROGRESS`, and `Retry-After: 1` |
| 2 of the web process's 8 [database connections](deployment.md#database-connections) for all keys together | 503 with `Retry-After: 5`, after waiting a second for one |
| 3 seconds for each query | 500, as for any other failure, with a `request failed` line whose `code` is `57014` |

- **Daily count:** it is the member's, in `api_key_usage` (migration
  `062-api-key-usage.sql`), so a rotated or remade key continues it. The web
  process counts in memory and saves the count with the key's
  [last use](#api-keys), at most once a minute, and at once when the key
  reaches the limit. A restart, such as a deploy, therefore forgets at most a
  minute's requests. A request counts whatever it answers, except one refused
  with 429 or 503.
- **Headers:** `Screenr-Daily-Limit` holds the day's limit and
  `Screenr-Daily-Remaining` what is left of it, on every answer to a valid
  key except the two refusals that come before the server looks the key up:
  `REQUEST_IN_PROGRESS`, and 503 for the connections.
- **One at a time:** the key's hash holds its place until its request
  answers or fails, or its client disconnects. The server still finishes a
  request whose client left, as it does the apps', so that work can overlap
  the key's next request, within the two connections.
- **Connections:** every query and transaction of a key's request takes one
  of the two in turn, however deep in a service it runs, through
  `withConnections` in `src/server/db.ts`. Only a request's first wait, for
  the key's own lookup, can be refused. Later ones go ahead of requests that
  are starting and are never refused, so a 503 can't follow a change that was
  made. A transaction in a key's request must not wait for a second
  connection, such as with `db.query`, since two such requests would each
  hold what the other needs.
- **Query time:** on 2026-12-21, on a Mac with one
  [synthetic one-year circle](development-workflow.md#synthetic-circles), the
  slowest query of any read, at 200 items a page, usually took 13 to 33 ms,
  and 1.5 seconds while the Mac was heavily overloaded. The
  [activity reads](#activity-reads) take a little longer. The limit also stays
  above the [write lock](#write-lock-and-refresh-behavior)'s 2-second
  timeout, so a change that waits that long still answers 503, here with
  `Retry-After: 5` too.
- **Owner's view:** a key that reaches its daily limit prints
  `{"event":"api key daily limit reached","userId":"..."}` to the
  `screenr-web` journal, once a day, and never the key. It isn't a failure,
  so Sentry gets no report.

`tests/app/api-key-limits.test.ts` covers them.

### Client headers

`src/server/api-route.ts` reads two request headers on every
`/api/screenr` and `/api/photos` request, before the route's own checks
([issue #213](https://github.com/jubishop/screenr/issues/213)):

- **`Screenr-Client: ios/<version>/<build>`:** the iPhone app sends its
  version and its whole-number build, such as `ios/1.4.0/42`. Requests
  without the header, such as the web's, are never gated. A value in another
  form gets 400 with `Invalid client header.` When the server environment
  sets `SCREENR_IOS_MINIMUM_BUILD`, an older build gets HTTP 426 before the
  origin and session checks, with this body:

  ```json
  {"error":"Update Screenr to continue.","minimumBuild":42}
  ```

  The app answers any 426 with its required-update screen. An unset or empty
  minimum serves every build.
- **`Screenr-Request-Id`:** a client may name each request with 1 to 64
  letters, digits, underscores, or hyphens, such as a UUID. Otherwise the
  server generates a UUID. Every response carries the ID in the same header,
  and each [failure log](deployment.md#failure-logs) line written while the
  request runs names it as `requestId`. An app error report and the server
  failure behind it carry the same ID
  ([Sentry decision](ios-app.md#sentry-for-the-app-and-the-server--2026-10-13)).
  The journal has every such line; Sentry may
  [fold](deployment.md#failure-reports-in-sentry) repeated failures into a
  count.

The action route also reads `Screenr-Visit: 1` on `screen` reads. The app
sends it on its first screen read after launch and after each return to the
foreground, and the route records the member's
[active day](usage-telemetry.md#active-days) for it. Other values, and the
header on other actions, are ignored.

### Changes that app builds depend on

Installed iPhone app builds lag the continuously deployed web, so keep
changes to screen payloads and action results additive
([decision](ios-app.md#additive-payloads-and-a-minimum-build--2026-10-13)):

- Add fields or enum values. The app treats new fields as optional and
  decodes an unknown enum value to a fallback. Withhold a value whose
  fallback misbehaves in released builds, as
  [Not interested](#not-interested-and-iphone-builds) is withheld, or send
  a new kind of item in a field of its own, as title pages send
  [mentioned-in cards](title-feed.md#mentioned-in-cards) apart from their
  entries.
- Do not remove, rename, or retype a field, change its meaning, or make an
  existing request require a new field.
- Send only the fields that the response's type declares. Select columns by
  name rather than with `*`, so a new column never reaches clients unnoticed.
- Give a new key the casing of the object it joins, and a new object's keys
  camelCase. Responses mix snake_case keys, mostly database column names,
  with camelCase ones, and shipped keys keep their casing
  ([issue #387](https://github.com/jubishop/screenr/issues/387)).

When a breaking change is unavoidable, first ship an app build that reads
the new shape, released on the App Store as well as TestFlight
([App Store updates](development-workflow.md#app-store-updates)). Then set `SCREENR_IOS_MINIMUM_BUILD` in `/etc/screenr/app.env`
to that build and deploy the change: activation checks the value and
restarts `screenr-web`, so both take effect together.

**Minimum build:** production has required build 7 since 2026-12-08
([issue #707](https://github.com/jubishop/screenr/issues/707)). Build 7
(`1.0.1 (7)`) is the first that shows the
[terms agreement](#terms-agreement), so every iPhone member agrees to the
terms and confirms they're 18 or older
([issue #558](https://github.com/jubishop/screenr/issues/558)). It replaced
build 5, required since 2026-11-09
([issue #554](https://github.com/jubishop/screenr/issues/554)). Build 5 is
the first that shows [combined title-action cards](title-feed.md#combined-title-actions)
and reads a title without `tmdb_id`, so screen payloads and action results
stopped sending it, though the server still stores it
([issue #607](https://github.com/jubishop/screenr/issues/607)). It replaced
build 3, required since 2026-11-05. Build 3 is the first that pages the
friends feed and profiles, so the server stopped sending their whole history
to reads without a window
([paged histories](title-feed.md#paged-histories),
[issue #502](https://github.com/jubishop/screenr/issues/502)). Build 3 also
reads a title's availability without TMDB's raw `providers` lists and
`country`, so title screens stopped sending them
([title availability](title-availability.md#current-implementation),
[issue #510](https://github.com/jubishop/screenr/issues/510)). A later
breaking change raises it to the first build that reads the new shape.

**Raise for combined cards — 2026-11-09, by the owner:** the cards'
payload was additive, so the rule above didn't require this raise. The owner
chose it because older builds put members' reviews at risk. They show only a
card's holding entry, so when another entry holds the card with the viewer's
review, the title header finds no review and offers **Rate or review** with
an empty form. Each member has one review per title, and saving updates it
in place, so rating from that form replaced the review's text. A forced
TestFlight update costs the small invited circle one tap. Rejected: leaving
older builds allowed until TestFlight updates them.

**`tmdb_id` — 2026-11-09:** neither client reads a title's `tmdb_id`, but
builds before 5 require it. The owner chose to drop it at this raise, so
build 5 is the first that reads a title without it
([issue #594](https://github.com/jubishop/screenr/issues/594)). Rejected:
making it optional without holding the raise and dropping it at some later
raise, and keeping it for good. A service's `route_note` needed no raise:
every build decoded it as optional.

## Native client sessions

The iPhone app signs in with Better Auth's bearer plugin instead of the
session cookie ([decision](ios-app.md#bearer-sessions-in-the-keychain--2026-10-13),
[issue #212](https://github.com/jubishop/screenr/issues/212)).

- **Receiving the token:** a response that sets the session cookie also
  returns its signed value in the `set-auth-token` header when the request
  has no `Origin`, no cookies, and no `Sec-Fetch-Site` header. That covers
  the email code (`POST /api/auth/sign-in/email-otp`), ID-token sign-in
  through `POST /api/auth/sign-in/social`, and a session read that extends a
  session more than a day old. A browser's request carries at least one of
  the three, even a page script's same-origin GET, which has no `Origin`,
  so browser responses omit the header and page scripts never see a usable
  token ([issue #587](https://github.com/jubishop/screenr/issues/587)).
- **Sending it:** the app keeps the token in the Keychain and sends
  `Authorization: Bearer <token>` on every request, including photo fetches.
  It sends no cookies, because Better Auth checks the `Origin` of any POST
  that carries one.
- **Signature required:** like the cookie, a token counts only with its
  signature. The bare `token` field in sign-in response bodies, or a value
  read from the `session` table, signs no one in.
- **Origin exemption:** `/api/screenr` skips its POST `Origin` check for a
  request whose `Authorization` scheme is `Bearer`. A browser never adds that
  header on its own, and a cross-site page cannot add it without a CORS
  preflight that Screenr never approves, so cross-site forgery does not
  apply. Every other request keeps the check, including a cookie request
  with another scheme.
- **Token only:** a bearer request signs in only with its token.
  `requestSession` in `src/server/auth.ts` ignores the request's cookies, so
  a missing, invalid, or revoked token gets 401 even beside a valid cookie.
  The API and photo routes use it.
- **Session rows:** a token names the same Postgres `session` row as a
  cookie, with the same 30-day lifetime. `POST /api/auth/sign-out` with the
  bearer header deletes that row and ends only that session. Better Auth
  deletes an expired row only when someone presents it, so the worker's
  periodic cleanup, about once a minute, deletes every expired row with its
  push devices. The privacy policy promises this within a day of expiry.
- **Confirmed sign-out:** Better Auth's sign-out logs a failed session delete
  and still answers 200. Screenr checks for the row afterward: while it
  survives, or when the check itself fails, sign-out answers 500 with "Could
  not sign out. Try again." and sets no cookie. The app keeps its token and
  the browser its cookie, so neither leaves a live session, with its push
  devices, behind a client that looks signed out.

## API keys

Each member can generate, rotate, and revoke one personal API key on
Account on the web and in You → Settings in the iPhone app, for the
[member API](#member-api)
([decisions](member-api.md),
[issue #900](https://github.com/jubishop/screenr/issues/900)).
`src/server/api-keys.ts` holds the rules, migration `060-api-keys.sql` the
`api_key` table, and `tests/app/api-keys.test.ts` and
`tests/browser/api-keys.spec.ts` cover them.

- **Format:** `screenr_` followed by 32 random bytes in base64url, 51
  characters in all. The server keeps only the key's SHA-256 hash, which
  requests look it up by, and its first 14 characters, which Settings shows
  as the key's start. The key is random, so a slow password hash would add
  nothing.
- **Making a key:** `POST /api/screenr/api-key` with `{}` makes the
  member's key, or rotates it, which ends the old key at once. It answers
  `{"key": "screenr_…", "apiKey": {"start", "createdAt", "lastUsedAt"}}`,
  the only time the whole key appears. Like
  [account deletion](#account-deletion), it needs a session created in the
  last ten minutes; an older one gets 403 with code `SIGN_IN_AGAIN` and "To
  make an API key, confirm it’s you again with a new sign-in." Each new key
  queues an email to the member's address, whatever their activity email
  setting, with its start and a note to revoke it if they didn't make it.
  The [seeded demo addresses](running-screenr.md#demo-circle-for-apple-review)
  get none. Because each key sends an email, a member makes at most 10 keys
  in a day, counted from the notices queued in the last day, so no member
  can use up the shared Resend allowance that sign-in codes need; the next
  gets 429 with "You’ve made a lot of API keys today. Please try again
  tomorrow.", before any request to sign in again. It is a member write, so
  it needs the terms agreement and a profile, draws on the POST limit, and
  records the day.
- **Revoking:** `POST /api/screenr/revoke-api-key` with `{}` deletes the key
  at once. It needs no recent sign-in.
- **Settings:** the account screen's `apiKey` holds the key's `start`,
  `createdAt`, and `lastUsedAt`, or null without a key. The web's API key
  card and the app's API key section show the start and dates, and offer
  Generate API key without a key, and Rotate key and Revoke key, each after
  a confirmation, with one. When the server asks for a new sign-in, each
  client offers the member's usual methods
  ([decision](member-api.md#recent-sign-in-and-email-to-make-a-key)): the
  web an emailed code, and Google when the account has it connected, and
  the app any sign-in method the account has. The key's request follows
  without another press. Google's sign-in on the web leaves the page, so
  before it leaves, the card notes the member in the tab's session storage
  for ten minutes, the life of Better Auth's sign-in state, and the Account
  page that Google returns to takes the note and makes the key. Only the
  tab's own press leaves a note, so no link can make or rotate a key. The
  new key shows once, with Copy key, until Done.
- **Last used:** a request with the key records when it was last used and
  the member's [requests that day](#api-key-limits), at most once a minute,
  so a script's requests don't each write.
- **Ending:** [suspension](#member-suspension) deletes the key, as it ends
  sessions, and [account deletion](#account-deletion) erases it with its
  pending email. Keys never expire.

## Member API

`/api/v1` is the member API, which members' own scripts and tools call with
their [API key](#api-keys) ([decisions](member-api.md),
[issue #899](https://github.com/jubishop/screenr/issues/899)). The apps keep
using [the actions](#api-actions). `src/server/api-v1.ts` declares each route
once, with its method, path, documentation, request limit, and response, and
`src/app/api/v1/[[...path]]/route.ts` serves those routes alone. The same
declarations build `GET /api/v1/openapi.json`, an OpenAPI 3.1 description
that needs no key, and `tests/app/api-keys.test.ts` fails when a route is
missing from it or another route file appears under `/api/v1`. The route
applies these rules in order:

1. An undeclared path, or one with U+0000 in a segment, gets 404, and a
   declared path with another method 405 with `Allow`, each with a JSON
   `error`, for every method, `OPTIONS` included. `HEAD` answers a `GET`
   route as `GET` does, without the body
   ([issue #917](https://github.com/jubishop/screenr/issues/917)).
2. Every route but the description needs `Authorization: Bearer <key>`. A
   missing, malformed, revoked, or rotated-out key gets 401 with
   `WWW-Authenticate: Bearer` and `{"error":"A valid API key is required."}`.
   Cookies and the apps' session tokens never sign in here, so no `Origin`
   check applies, and an API key never signs in to the apps' actions. Before
   the server looks a well-formed key up, it must have no other request
   running (429) and get a turn on the keys' database connections (503)
   ([API key limits](#api-key-limits)).
3. The request draws on the member's [daily limit](#api-key-limits) and
   [request limits](#request-limits) (429 with `Retry-After`).
4. The member must have agreed to the current [terms](#terms-agreement)
   (403 with code `TERMS_NOT_AGREED`) and have a completed profile (403), as
   for the apps' actions.
5. No query key or value may hold U+0000 (400). A
   [write](#member-api-writes) that takes details reads a JSON object of at
   most 16,000 bytes, or the `bodyLimit` its route declares, with no U+0000
   in any key or string (400 or 413), and a request without a body as `{}`;
   a photo upload reads the image itself, at most 200 KB.

A key's requests record no [active days](usage-telemetry.md#active-days)
or [Want to watch saves](usage-telemetry.md#save-attribution), so a
scheduled script doesn't count as a visit or swamp the save measures.
Responses are JSON with `Cache-Control: private, no-store`, and carry
`Screenr-Request-Id` as the apps' do, without the
[`Screenr-Client`](#client-headers) gate. A failure log names only the
declared route, never the requested path, the key, or its header.

A key can do what a member can in the apps apart from
[account control](member-api.md#account-control-stays-in-the-apps) and
answering their agent's [recommendations](#recommendations). Routes
receive only the member, never a session, so nothing that needs one, such as
deleting the account, a new key, or a push device, can run there, and sign-in
lives in Better Auth's routes alone. The test also fails when the v1 modules
name account deletion, a key change, the terms agreement, a push device, or a
session.

- **`GET /api/v1/me`:** the key's member, to check a key, as the `Person`
  that every read names a member with: `{"userId", "username", "displayName"}`.

### Member API reads

`src/server/api-v1-reads.ts` declares a read for each kind of data the apps
read ([issue #901](https://github.com/jubishop/screenr/issues/901)),
`src/server/api-v1-data.ts` reads them, and `src/server/api-v1-items.ts`
holds each item's shape beside its schema. A route's path may name
parameters in braces, such as `/people/{username}`, and its `run` receives
them with the query. `tests/app/member-api-reads.test.ts` covers paging,
dates, and access, and reads every route.

| Data | Reads |
| --- | --- |
| The member's own | `/me/settings`, `/me/not-interested`, `/me/comments` (their replies), `/me/reactions`, `/me/mentions` (where others mention them), `/me/notifications`, `/me/friend-requests`, `/me/blocks`, `/me/invitations`, `/me/recommendations` ([their agent's](#recommendations)) |
| A member's lists | `/me/{list}` and `/people/{username}/{list}` for `entries`, `watch-statuses`, `want-to-watch`, `recommends`, `reviews`, `discussions` (title comments and posts), `top-ten`, and `friends` |
| Rankings | `/me/friends-recommend`, `/me/title-suggestions`, `/me/people-suggestions`, `/people/{username}/watch-together` |
| Everything at once | `/activity` and `/activity/ids`, for [keeping a copy](#activity-reads) |
| Others | `/feed`, `/people/{username}`, `/people/{username}/photo`, `/entries/{entry}`, `/entries/{entry}/comments` |
| Titles | `/titles/{title}`, `/titles/{title}/entries`, `/titles/{title}/mentions`, `/titles/{title}/seasons`, `/titles/{title}/seasons/{season}/episodes`, `/search?q=` |

- **Entries:** the feed, profiles, and title pages list entries, each a
  Recommend, Want to watch, watch status (`progress`), review, title
  comment, post, or top 10 entry, apart rather than combined into cards.
  Lists hold live entries; `/entries/{entry}` also opens a withdrawn or
  removed one, with `active` false, while it has replies the member can
  read, as the apps keep its discussion.
- **Access:** each read applies the feed's `access` for the key's member
  when it runs, as the [shared feeds](#shared-feeds-and-access-checks) do:
  an entry shows while its author is the member or their friend and the
  member hasn't reported it, and a reply while it isn't removed, its author
  takes part, and the member hasn't reported it. Another member's entry
  lists need a friendship (403); their profile, top 10, and friends need
  only that neither blocked the other (404). To someone who isn't the
  owner's friend, the top 10 and friends come whole, in rank order and by
  username, as profiles show them, without `createdAt` or `updatedAt`,
  with `nextCursor` null, and with 400 for a `cursor`, `since`, or `until`,
  since the apps show only friends when a title joined or moved or a
  friendship began
  ([issue #916](https://github.com/jubishop/screenr/issues/916)). Reporting an entry hides only
  that entry, not the rest of a card it is in.
- **Pages:** `src/server/api-v1-pages.ts` reads `limit` (1 to 200, 50 by
  default), `cursor`, `since`, and `until`, and answers
  `{"items": [...], "nextCursor": "…" | null}`, newest first. An item's time
  is its `updatedAt` when it can be edited, else its `createdAt`, both in
  whole milliseconds; `since` keeps its own time and `until` stops before
  its own. Items at one time follow their key's byte order, so the cursor,
  the last item's time and key, stays stable as new items arrive. Counts and
  read state, such as an entry's `commentCount`, an invitation's `uses`, or
  a notification's `read`, are as of the read and aren't edits; a mention
  of the member counts by its text's last save, which each save of a review
  moves, while a title's mentioned-in card keeps the time it first mentioned
  the title, as on its page, so its excerpt and spoiler flag are as of the
  read. Lists report no removals, as
  [decided](member-api.md#pagination-and-dates), and an older item that
  becomes readable, such as a new friend's, keeps its time and so falls
  outside a later window; an exact copy reads the whole list, or everything
  through the [activity reads](#activity-reads). Lists read a
  page's keys first and build only the items they send. Invitations and a
  title's mentions, which the apps read whole, page in memory the same way.
- **Edit times:** migration `061-edit-times.sql` adds `updated_at` to
  `watch_progress`, `review`, `top_ten`, and `reaction`, which a
  `screenr_touch` trigger moves whenever a status or finished date, a
  review, a rank, including a shifted one, or a reaction's kind changes, so
  every write path keeps it. Recommend, Want to watch, and top 10 entries
  report their `activity_at`, which moves when they turn on again or move.
  Top 10 places, reactions, and blocks gained `created_at`; rows from before
  the migration took their feed entry's times, or the migration's.
- **Titles:** a title is `{"id", "name", "year", "kind", "tmdbId"}`. TMDB's
  [API terms](https://www.themoviedb.org/api-terms-of-use) license its
  catalog to Screenr without the right to license it on, so the API passes
  on only what identifies a title, and season and episode names, and never
  overviews, artwork, scores, trailers, or JustWatch's availability, which
  carries its own attribution and revocation terms. Scripts read the rest
  from TMDB by `tmdbId`. The OpenAPI description carries TMDB's notice.
- **Rankings and catalog lists:** Find a title's Friends recommend and
  suggestions, People suggestions, Watch together, search, seasons, and
  episodes rank or list what they compute rather than dated items, so each
  answers `{"items": [...]}` whole, without pages or dates; Find a title's
  lists hold at most 50, as in the apps. Watch
  together holds every shared title, at home or in theaters, since the API
  passes on no availability, and no [picks](#our-picks).
- **Photos:** `/people/{username}/photo` answers the image itself, which a
  route declares with `image` and returns as a `Response`, under the same
  rules as `/api/photos`, which serves only sessions.
- **Limits:** search draws on the `search` bucket, seasons and episodes on
  `seasons`, and a title page of a title never stored on `new-title` too;
  every other read draws on `key-reads`.
- **Not read:** the composers' mention suggestions and the share
  extension's link lookup, which serve the apps' interfaces; setup details,
  which come before a profile; and the push extension's single
  notification, which `/me/notifications` lists.

### Activity reads

Two reads let a member's script or AI agent keep its own copy of what the
member can see and fetch only what is new
([decision](for-you.md#the-agent-keeps-its-own-copy-and-updates-it),
[issue #936](https://github.com/jubishop/screenr/issues/936)).
`src/server/api-v1-activity.ts` holds both, and `/docs/api#copy` tells
scripts how to use them together.

- **`GET /activity`:** everything made or last edited since `since`, or
  everything without it, newest first, at most 200 a page. Each item is
  `{"kind", "id", "updatedAt", "item"}`, with `item` in the shape its own
  list gives it.
- **`GET /activity/ids`:** the `kind`, `id`, and `updatedAt` of everything
  the member can see now, up to 5,000 a page, which is also the default.
  What a copy has and this lacks was deleted or left the member's view, and
  what this has and the copy lacks, such as a new friend's older activity,
  comes from `/activity` with the oldest `updatedAt` among it as `since`.

| `kind` | `id` | Shape and access as in |
| --- | --- | --- |
| `entry` | The entry's | `/feed`, live entries only |
| `reply` | The reply's | `/entries/{entry}/comments`, on every entry the member can open |
| `reaction` | The reply's or else the entry's it is to | `/me/reactions`, the member's own, since the apps show others' only as counts |
| `friendship` | The friend's user ID | `/me/friends`, the member's own |
| `not_interested` | The title's | `/me/not-interested` |
| `recommendation` | The recommendation's | `/me/recommendations`, with the member's note |

- **The next `since`:** every page gives `nextSince`, 5 minutes before the
  read's first page began, which its cursors carry. A change takes its time
  when its transaction begins and shows once that commits, so one still being
  saved has a time from before the read, and an item edited between two pages
  moves ahead of them. The next read since that time finds both. Some items
  therefore repeat, and a copy replaces them by kind and ID.
- **Order of the IDs:** they page by kind and ID, not time, so an edit
  between two pages can't make an item look deleted.
- **As of the read:** counts, reactions, mentions, whom a reply addresses,
  names, and a recommendation's `viewer` aren't edits, as in the other lists,
  so a copy's can be out of date. Its replies, entries, and Not interested
  titles still give the reply counts and what `viewer` holds.
- **One statement:** each read's access, page of keys, and items come from one
  PostgreSQL snapshot, with the lists' own conditions, which
  `src/server/api-v1-data.ts` shares.
- **Cost:** on 2026-12-21, on a Mac, a member of one
  [synthetic one-year circle](development-workflow.md#synthetic-circles) saw
  18,700 items: 94 requests for a full copy, 4 for the IDs, and so about 5 for
  an update, or 120 a day when hourly, of the
  [1,000 allowed](#api-key-limits). A page of 200 items took 19 to 56 ms and
  a page of IDs, at most 500 KB, 16 to 36 ms. With ten circles stored, they
  took up to 73 and 61 ms.

`tests/app/member-api-activity.test.ts` keeps a copy with these two reads
alone through edits, deletions, a block, an unfriending, and a new friend, and
covers a change that commits during a read.

### Member API writes

`src/server/api-v1-writes.ts` declares a write for each change a member
makes in the apps, apart from
[account control](member-api.md#account-control-stays-in-the-apps) and their
answers to their agent's [recommendations](#recommendations), whose own
writes have no app action
([issue #902](https://github.com/jubishop/screenr/issues/902)). Each calls
the services its action calls, with the same checks and refusals, so it
sends the same notifications, emails, and pushes and takes the same
[write lock](#write-lock-and-refresh-behavior), whose timeout answers 503
after changing nothing. Every write draws on the actions' POST
[request limit](#request-limits).

| App action | Member API write |
| --- | --- |
| `watch-status`, `finished-date` | `PUT`, `PATCH`, and `DELETE /titles/{title}/status` |
| `activity` | `PUT` and `DELETE /titles/{title}/recommend` and `/titles/{title}/want-to-watch` |
| `review`, `remove-review` | `PUT` and `DELETE /titles/{title}/review` |
| `top-ten` | `PUT`, `PATCH` (`rank`, for up, down, and move), and `DELETE /me/top-ten/{title}` |
| `title-comment`, `discussion-post` | `POST /me/discussions`, with or without `title` |
| `comment`, `remove-comment` | `POST /entries/{entry}/comments`, `DELETE /entries/{entry}`, `DELETE /entries/{entry}/comments/{comment}` |
| `reaction` | `PUT` and `DELETE /entries/{entry}/reaction` and `/entries/{entry}/comments/{comment}/reaction` |
| `report` | `POST /reports` |
| `relationship`, `respond-friend-request` | `PUT` and `DELETE /people/{username}/friendship`, `POST /me/blocks`, `DELETE /me/blocks/{username}` |
| `activity-notifications` | `PATCH /people/{username}` |
| `read-notification`, `read-notifications` | `PATCH /me/notifications/{notification}`, `PATCH /me/notifications` |
| `invite`, `revoke-invite` | `POST /me/invitations`, `DELETE /me/invitations/{invitation}` |
| `activity-email`, `push-settings`, `streaming-services` | `PATCH /me/settings` |
| `display-name`, `profile` | `PATCH /me` |
| `photo`, `remove-photo`, `google-photo` | `PUT` and `DELETE /me/photo`, `POST /me/photo/google` |
| `dismiss-recommendation`, `recommendation-note`, `open-recommendations` | None: the member's own [answers](#recommendations) |
| `pick` | None: [picks](#our-picks) are the apps' alone |
| `agree-terms`, `setup`, `delete-account`, `api-key`, `revoke-api-key`, `push-device` | None: account control |

- **Answers:** a write answers what it changed in its read's shape: 201
  with what it made, such as a reply, and 200 with what it changed, such as
  a title's state, a friendship, or the settings. A write that leaves
  nothing to show, such as most removals, a report, or a photo change,
  answers 204 without a body. `PATCH /me` answers the `Person` that
  `GET /me` does and takes its field names. With only `username`, which the
  apps never send, it saves the username alone, so it can't write back a
  display name read before the write lock.
- **Paths:** a path names what changes, so a reply's ID is no entry
  (`DELETE /entries/{entry}` 404), and a reply goes with its own entry. A
  reaction or reply to an entry that the apps combine into a card goes to
  the entry that holds it, as the apps' do, and its answer names that
  entry.
- **Friend requests:** `PUT /people/{username}/friendship` sends a request
  or accepts theirs, and `DELETE` withdraws, declines, or unfriends, as the
  profile's buttons do. The bell's Accept and Decline also mark the
  request's notification read, which no list shows once it is answered, so
  a write has no use for that.
- **Settings:** `PATCH /me/settings` checks each setting it names, then
  saves them in one transaction, so a refusal or a 503 changes none.
- **No save telemetry:** a Want to watch save, through
  `/titles/{title}/want-to-watch` or `/titles/{title}/status`, records no
  [save](usage-telemetry.md#save-attribution), since a script that imports
  a watchlist would swamp the measure. A status still marks the member's
  earlier saves [followed through](usage-telemetry.md#save-follow-through).

`tests/app/member-api-writes.test.ts` runs each write and its app action
from the same database and compares every table after them, apart from
sessions, keys, and telemetry, checks that each answer has its declared
fields and that writes refuse as the actions do, and fails the type check
when an app action has no row in its map of writes.

### API documentation

`/docs/api` is the API's public documentation, served signed out like
`/privacy`
([decision](member-api.md#documentation-at-screenrclubdocsapi),
[issue #904](https://github.com/jubishop/screenr/issues/904)). Account's
API key card and the app's API key section link to it, and
[universal links](ios-app.md#universal-links-for-member-routes-and-invitations--2026-10-13)
exclude `/docs/*`, so it always opens in a browser.

- **Guides:** `src/app/docs/api/page.tsx` covers getting started, keys,
  pagination, `since` and `until`, [keeping a copy](#activity-reads),
  changing data, request limits, and errors, from this page's rules and the
  [decisions](member-api.md). The pagination guide takes its page sizes from
  `src/server/api-v1-pages.ts` and `src/server/api-v1-activity.ts`
  and links every list that answers whole, the routes with a list but no
  `cursor`, which `wholeLists` in the reference finds. The errors guide
  explains every status the description lists, which
  `tests/app/api-docs.test.ts` checks
  ([issue #915](https://github.com/jubishop/screenr/issues/915)).
- **Reference:** `src/app/docs/api/reference.tsx` renders each declared
  route from the OpenAPI document that `/api/v1/openapi.json` serves: its
  parameters, request body, response fields and headers, and errors, with
  the [request limit](#request-limits) it draws on from
  `src/server/request-limits.ts`. It shows a nullable `oneOf` as its type
  or null with the object's fields, an `anyOf` of several objects by its
  description alone, an `allOf` as the merged fields, a
  value's format, range, default, pattern, and length beside its type, and
  an image response, such as a photo's, by its media types.
  `tests/app/api-docs.test.ts` fails when a route is missing from the page,
  or the document uses a field, such as a schema keyword, that the reference
  doesn't show.

### Recommendations guide

`/docs/recommendations` is the guide a member gives their AI agent, served
signed out beside `/docs/api`
([decision](for-you.md#the-guide-is-a-setup-interview-and-an-api-manual),
[issue #937](https://github.com/jubishop/screenr/issues/937)). It opens with
the member's steps and the prompt to copy, then has the agent interview its
member, then explains the API. `src/app/docs/recommendations/page.tsx` holds
it.

- **No JavaScript:** the server renders the whole page, since most agents
  read only the HTML.
- **Limits:** its numbers come from the code that enforces them, and
  `tests/app/recommendations-guide.test.ts` fails when it names an endpoint
  that doesn't exist or leaves out a refusal's `code`.
- **Addresses:** the prompt and examples on both pages use
  `BETTER_AUTH_URL`, so an agent given a development server's guide calls that
  server.
- **Links:** `/docs/api`, the API key section on the website and in the
  iPhone app, and both clients'
  [For you tab](interface-design.md#the-for-you-tab) until its first
  recommendation, which shows the same prompt, `setupPrompt` in
  `src/server/recommendations.ts`.

## Native sign-in

Besides the email code, the iPhone app signs in with Apple or Google
([decision](ios-app.md#email-code-sign-in-with-apple-and-google--2026-10-13),
issues [#215](https://github.com/jubishop/screenr/issues/215) and
[#216](https://github.com/jubishop/screenr/issues/216)). It posts the
provider's ID token to `POST /api/auth/sign-in/social` without an `Origin` or
cookies, and the response returns the
[bearer token](#native-client-sessions) in `set-auth-token`.

- **Same rules as the web:** a new person needs an invitation, sent in the
  [`Screenr-Invitation` header](#invitation-tokens), which the user-creation
  hook that every signup shares checks. A matching email
  address never links an existing account. A signed-in member links a
  provider explicitly by posting the same body to `POST /api/auth/link-social`
  with their bearer token; the provider's address must be verified and match
  the account's.
- **Token checks:** Better Auth verifies the ID token's signature against the
  provider's published keys, and its issuer, audience, and expiry. It also
  requires an issue time within the last hour.
- **Sign in with Apple:** the app posts
  `{"provider": "apple", "idToken": {"token", "nonce", "user"}, "additionalData": {"authorizationCode"}}`
  with the credential's identity token and authorization code as strings.
  - The audience must be `com.artisanalsoftware.Screenr` or
    `com.artisanalsoftware.Screenr.dev`.
  - The app sets the authorization request's nonce to the SHA-256 hex digest
    of a random value and posts that raw value as `nonce`. The server checks a
    posted nonce, so the app always sends one.
  - Apple gives the person's name only on the first authorization. The app
    posts it then as `user: {"name": {"firstName", "lastName"}}`; it becomes
    the account's name, separate from the display name chosen in setup.
  - Every Apple sign-in and link needs the authorization code from the same
    authorization. After the ID token passes and a new person's invitation
    is accepted, the server redeems the code at Apple's token endpoint with a
    client secret it signs for the token's bundle ID, and requires Apple's
    reply to name the same person.
  - A Hide My Email relay address is stored like any other address.
  - The web offers no Apple sign-in. A request for Apple without an ID token
    returns 404, and so does Better Auth's OAuth callback for Apple,
    `/api/auth/callback/apple`. Better Auth doesn't tie an OAuth state to its
    provider, so anyone could otherwise bring a web Google sign-in's state
    there and make Screenr send codes to Apple's token endpoint under its
    bundle ID ([issue #457](https://github.com/jubishop/screenr/issues/457)).
- **Google:** the app posts `{"provider": "google", "idToken": {"token",
  "nonce"}}`. It gets the ID token through `ASWebAuthenticationSession` by
  running Google's authorization code flow with PKCE for the iOS client and
  redeeming the code at Google's token endpoint itself, so the server never
  sees the code or verifier. The audience may be the iOS client
  (`GOOGLE_IOS_CLIENT_ID`) or the web client. A nonce the app put in the
  authorization request is posted as `nonce` and must match exactly.
- **Apple tokens:** the Apple `account` row's `refreshToken` column holds the
  newest refresh token and the bundle ID it was issued to, encrypted with
  AES-256-GCM under a key derived from `BETTER_AUTH_SECRET`. Account deletion
  calls `revokeAppleTokens(userId)` in `src/server/apple.ts` before deleting
  the user. It revokes each token with Apple and clears it; when Apple does
  not confirm, it throws and keeps the token for a retry, and without the
  Apple settings it throws `AppleSettingsMissing`. In the erase transaction,
  `appleTokenStored` finds any token a sign-in stored meanwhile
  ([account deletion](#account-deletion)). A token sealed
  under an earlier `BETTER_AUTH_SECRET` can never be read or revoked, so it
  logs `apple token unreadable` and skips it. An uninvited
  person's code is never redeemed, so Screenr keeps no token for them.

Rejections answer with a JSON body naming a `code` from Better Auth or a
`message` from Screenr:

| Status | Body                                                                      | Cause                                                                                                        |
| ------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 401    | `code` `INVALID_TOKEN`                                                    | The signature, issuer, audience, expiry, age, or nonce check failed.                                         |
| 403    | `message` "A valid invitation is required to join Screenr."               | A new person had no valid invitation.                                                                        |
| 403    | `code` `ACCOUNT_SUSPENDED` and Screenr's `message`                        | The owner [suspended](#member-suspension) the account.                                                       |
| 401    | `code` `OAUTH_LINK_ERROR`                                                 | The address belongs to an account without this provider ID linked.                                           |
| 400    | `message` "Sign in with Apple needs its authorization code."              | No `additionalData.authorizationCode`.                                                                       |
| 401    | `message` "Apple did not confirm this sign-in. Try again."                | Apple rejected the code, which expires after five minutes and works once, or it belongs to another Apple ID. |
| 503    | `message` "Sign in with Apple is unavailable right now. Try again later." | Apple's token endpoint failed or rejected Screenr's key. The failure is logged.                              |
| 404    | `code` `PROVIDER_NOT_FOUND`                                               | The server has no settings for the provider.                                                                 |
| 417    | `code` `LINKING_FAILED`                                                   | A new Apple link whose code was not redeemed.                                                                |

Linking keeps Better Auth's other errors, such as `UNAUTHORIZED` without a
session and `LINKING_DIFFERENT_EMAILS_NOT_ALLOWED`.

The `/account` screen reports `appleEnabled` and `appleConnected` beside
`googleEnabled` and `googleConnected`, so the app's Settings offer Connect
Apple only while Apple can be linked. A rejected link answers 401 like a
rejected sign-in, but the member is still signed in, so the app ends its
session only for the `UNAUTHORIZED` code
([Settings](../ios/README.md#settings)).

## Invitation tokens

The iPhone app joins without the web's `screenr-invite` cookie
([decision](ios-app.md#full-parity-including-signup--2026-10-13),
[issue #214](https://github.com/jubishop/screenr/issues/214)). It sends the
token from the `/join/<token>` link as `Screenr-Invitation: <token>` on each
request that signup checks, until setup succeeds:

- `POST /api/auth/email-otp/send-verification-otp`, requesting a code.
- `POST /api/auth/sign-in/email-otp`, the code sign-in that creates the
  account.
- `POST /api/auth/sign-in/social` with an ID token, for Google and Sign in
  with Apple.
- `POST /api/screenr/setup`.

`invitationToken` in `src/server/auth.ts` supplies the invitation to every
invite-only check. The header counts only on a native request: one with a
bearer token or without an `Origin`. There it takes precedence over the
cookie, and whatever it holds is the invitation. Browser requests carry an
`Origin`, so the web keeps using only the cookie. A native request without
the header falls back to the cookie, because Google's web sign-in callback
also arrives without an `Origin`.

The header follows the cookie's rules: the invitation must have uses
remaining, must be neither expired nor revoked, and its creator must not be
[suspended](#member-suspension).

- **Code request:** an address without an account gets a code only with a
  valid invitation. Otherwise nothing is sent, and the response is the same
  `200` with `{"success": true}` that a member's address gets, so it never
  reveals which addresses have accounts. A request past the new addresses'
  [daily budgets](running-screenr.md#provider-configuration) gets that same
  answer and no code.
- **New account:** with any sign-in method, creating an account without a
  valid invitation fails with 403 and
  `{"message": "A valid invitation is required to join Screenr."}`. Existing
  accounts sign in without one. Sign-in records the invitation on the new
  account without using it up.
- **Setup:** uses the header's invitation, or else the one the account joined
  with. An unavailable invitation gets 403 and
  `{"error": "This invitation is no longer available. Ask for a new link."}`.
  Setup uses up the invitation and makes the new member its creator's
  friend in one transaction ([write lock](#write-lock-and-refresh-behavior)).

Because a code request answers the same either way, the app asks about each
link it opens, as the web's `/join` route checks it
([issue #228](https://github.com/jubishop/screenr/issues/228)).
`GET /api/auth/invitation?token=<token>`, a Better Auth endpoint in
`src/server/auth.ts`, answers `{"available": true}` or `{"available": false}`
with `Cache-Control: private, no-store`. It needs no session, uses nothing
up, and reveals nothing that `/join` does not: the web's join page names no
inviter, so neither does the answer. A malformed token is unavailable. Better
Auth's per-client rate limit allows ten checks a minute. The app keeps the
token in the Keychain until setup succeeds, checks a kept token again at
launch, and forgets one the server reports unavailable
([iPhone setup](../ios/README.md#invitations-and-setup)).

Setup in the app starts from `GET /api/screenr/setup-details`, which works
before the profile exists and answers what the web's setup page reads:
`{"userId", "name", "photo", "google", "inviter"}`. `name` is the name the
sign-in gave the account, such as Google's or Apple's, or empty; `photo` is
the photo version, such as a Google signup's copy, or `null`; and `google`
says whether a Google account can supply a photo. `inviter` is
`{"username", "displayName"}` for the creator of the invitation that setup
would use, read from the request as setup reads it, or `null` when that
invitation is unavailable or has no creator. The app sends its pending
invitation's header with the read, and reads again when another link
replaces it.

Both setup screens name that inviter, so a swapped invitation shows
([issue #587](https://github.com/jubishop/screenr/issues/587)): `/join`
replaces the web's invitation cookie even for a link another site opened,
so a site could send someone who is still joining to another member's link
and make setup befriend that member instead. `/join` keeps replacing the
cookie, because real links mostly arrive from other sites, such as a webmail
page, and someone may switch to a second friend's link.

The web's setup page names the inviter when it loads, and the cookie can
change before the person presses Join, so the page sends the inviter it named
as `setup`'s `inviter` field: the username, or `null` when it named none
([issue #870](https://github.com/jubishop/screenr/issues/870)). When the
invitation setup would use is from anyone else, setup refuses with 409,
`{"error": "Your invitation changed. Check who it’s from, then join again.",
"code": "INVITATION_CHANGED"}`, uses nothing up, and makes no friendship.
The page then reads its details again, keeping what the person typed, and
names the current inviter. The field is optional: a request without it, as the
iPhone app sends, joins through whichever invitation is current, since the
app sends the same invitation with `setup-details` and `setup`.

### Invitation pickup

On an iPhone without the app, an invitation link goes to install it
([decision](ios-app.md#invitation-links-install-the-app-on-iphone--2026-11-07)),
and an install carries no link into the app. So the app picks up the
invitation that `/join` saved in Safari's `screenr-invite` cookie:

- **The link:** for a valid invitation and no session, `/join/<token>` sets
  the cookie as on any device. When the request's User-Agent names an iPhone
  and production sets `SCREENR_IPHONE_INSTALL_URL` to an https URL, it then
  redirects there instead of to `/login`. An iPad's Safari presents itself as
  a Mac, so it keeps the web's join, as do invalid or used-up invitations and
  signed-in visitors.
- **The pickup:** `GET /api/invitation-pickup`, in
  `src/app/api/invitation-pickup/route.ts`, reads the cookie and redirects to
  `/api/invitation-pickup/done?token=<token>`, or to the bare callback when
  there is no well-formed token. It clears any cookie it found, so an
  invitation is picked up once, and answers with
  `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`. It
  checks nothing in the database; the app checks the token with
  `GET /api/auth/invitation` like a link's.
- **Only Screenr receives it:** the app opens the pickup in a shared
  `ASWebAuthenticationSession`, which sees Safari's persistent cookies, with
  an https callback on screenr.club. iOS hands that callback, without loading
  it, only to an app the domain's `apple-app-site-association` lists under
  `webcredentials`: the Release app. A custom URL scheme would let another
  app claim the callback. A browser that loads the callback itself is sent on
  to `/`.

## Push devices and settings

The iPhone app registers its APNs device token and saves the member's
per-kind push settings
([push scope](ios-app.md#push-every-notification-immediately--2026-10-13),
[APNs delivery](ios-app.md#in-house-apns-delivery-from-the-worker--2026-10-13),
[issue #239](https://github.com/jubishop/screenr/issues/239)). Migration
`027-push-devices.sql` adds the storage, and `src/server/push.ts` holds the
reads and writes.

- **Device records:** `push_device` holds one row per token, stored as
  lowercase hex of 32 to 100 bytes. It records the member, the session that
  registered it, the APNs environment (`sandbox` or `production`), and the
  app's bundle ID, which APNs requests name as their `topic`. The bundle ID
  is `com.artisanalsoftware.Screenr` for Release builds or
  `com.artisanalsoftware.Screenr.dev` for Dev builds. The row also records
  the app build and the last time the app registered.
- **One owner per token:** a token belongs to one app on one phone, so it is
  the primary key. Registering a token that another session or member holds
  moves it to the current member and session. Registering a new token from
  the same session and bundle ID deletes the earlier token, which APNs
  replaced.
- **Signing out:** the row references its `session` row with
  `ON DELETE CASCADE`. Signing out, or anything else that deletes the
  session, deletes the device even when the app cannot reach the API. A
  device whose session expired but remains stored receives nothing.
- **Settings:** the `profile` columns `push_friend_request`,
  `push_friend_accepted`, `push_comment`, `push_reply`,
  `push_friend_activity`, `push_recommendation`, `push_mention`, and
  `push_pick` hold the per-kind settings, all on by default. The account
  screen reports them as `pushSettings`, an object with the `friendRequest`,
  `friendAccepted`, `comment`, `reply`, `friendActivity`, `recommendation`,
  `mention`, and `pick` booleans.

Both actions are member writes, so they need an agreement to the current
[terms](#terms-agreement) and a completed profile, and accept the bearer
token or the cookie. Invalid values return 400 with the usual error
body.

- **Register:** `push-device` with `{"action": "register", "token": "<hex>",
  "environment": "sandbox", "topic": "com.artisanalsoftware.Screenr.dev",
  "build": 42}` responds `{"ok": true}`. The build is a positive integer.
  The app registers on each launch, which refreshes the build and last-seen
  time.
- **Remove:** `push-device` with `{"action": "remove", "token": "<hex>"}`
  responds `{"ok": true}`. It deletes the token only from the member's own
  devices, and an unknown token changes nothing. The app removes its device
  when the member turns Screenr's notifications off in iOS Settings; signing
  out needs no request, since deleting the session deletes its devices.
- **Save settings:** `push-settings` with one or more of `friendRequest`,
  `friendAccepted`, `comment`, `reply`, `friendActivity`, `recommendation`,
  `mention`, and `pick`, each a boolean, responds `{"pushSettings": {...}}`
  with all eight. Kinds the body leaves out keep their values, so builds that don't
  know one of the later kinds leave it as it is.

Two helpers read and clean up the records. `removePushDevice(token,
client?)` deletes a token that APNs rejects, and `pushSettings(userId)` reads
the settings. The worker applies the session and setting rules when it
sends; see [push delivery](notifications.md#push-delivery).

## Sign-in return path

A signed-out visit to a member page redirects to `/login?next=` with that
page's path, and a 401 API reply sends the open page there the same way, so
links in activity email and shared discussion links survive sign-in
([issue #134](https://github.com/jubishop/screenr/issues/134)). Email-code
sign-in and the Google callback continue to `/setup?next=`, which sends a
member with a profile on to the path and sends a new member there after
signup. A failed Google attempt returns to the sign-in page with the same
path. The sign-in page drops a one-time result, such as that failure, an
unavailable invitation, or a deleted account, from its address once it shows
it, keeping `next`, so a reload omits it
([issue #362](https://github.com/jubishop/screenr/issues/362)).
`returnPath` in `src/member-routes.ts` accepts only a root-relative path
that names a member screen, and rewrites it in canonical form. Absolute,
protocol-relative, backslash, control-character, and other paths, including
`/login` and `/setup`, fall back to the friends feed. Invitation links and
sign-out go to `/login` without a return path. Unsent drafts are not kept.

Services find a record by comparing its ID with the column's own type, `uuid`
or `bigint`, so PostgreSQL reads it through an `id` index instead of scanning
the table, including while a write holds the shared lock. Only the text
PostgreSQL prints for that type is an ID: a lowercase, hyphenated UUID, or a
positive integer in the `bigint` range without leading zeros. Any other value
returns the same not-found error as a missing record
([issue #129](https://github.com/jubishop/screenr/issues/129)).

## Terms agreement

Every member agrees to the public [Terms of Use](../src/app/terms/page.tsx)
once, confirming they're 18 or older, before anything else in Screenr: a new
member before setup, and an existing one on their next visit
([decision](product-brief.md#terms-of-use-and-adults-only--2026-11-09),
[issue #558](https://github.com/jubishop/screenr/issues/558)).
`src/server/terms.ts` holds the rules, migration `044-terms-agreement.sql`
the table, and `tests/app/terms.test.ts`, `tests/browser/terms.spec.ts`, and
the iPhone app's `TermsAgreementTests` cover them.

- **Record:** `terms_agreement` keeps one row for each member: the `version`
  agreed to and `agreed_at`. The version is the terms' effective date,
  `termsVersion` in `src/shared.ts`. Agreeing to the current version again
  keeps the first time; agreeing after a new version replaces both.
- **Refusal:** the [action route](#api-actions) answers every member action
  from someone without an agreement to the current version with 403,
  "Agree to the Terms of Use to continue.", and code `TERMS_NOT_AGREED`,
  before the missing-profile check, so a new member agrees first. Only
  `agree-terms`, `setup-details`, and `delete-account` work without it. The
  refusal covers the iPhone app's share extension, notification actions,
  and shortcuts, which call the same actions.
- **Web:** `/setup` shows the agreement before setup to a member without
  one, with links to `/terms` and `/privacy`, one checkbox, "I’m 18 or older,
  and I agree to the Terms of Use.", Continue, which waits for it, and Sign
  out. Agreeing reloads `/setup` with its return path, which goes on to
  setup or the [requested page](#sign-in-return-path). Member pages send
  anyone the route refuses to `/setup`, and the web client sends the open
  page there when an action answers with the code, such as after the terms
  change.
- **iPhone app:** the account check reads the code and shows the same
  agreement before setup or the tabs; agreeing checks the account again. Any
  later request the server refuses with the code, such as after the terms
  change while the app is open, replaces the tabs or setup with the
  agreement, and like the web, loses a draft on setup, such as a typed
  username. The share extension, notification actions, and shortcuts show
  the server's refusal.
- **Older iPhone builds:** production has required build 7, the first with
  the agreement screen, since 2026-12-08
  ([minimum build](#changes-that-app-builds-depend-on),
  [issue #707](https://github.com/jubishop/screenr/issues/707)), so builds
  before 7 get HTTP 426 before the terms check. The route asks every client
  to agree whatever its build, so a server without that minimum, such as a
  local one, asks Screenr Dev, which reports build 1, too
  ([issue #755](https://github.com/jubishop/screenr/issues/755)).
- **Changing the terms:** a material change sets a new effective date on the
  page and in `termsVersion`, which asks every member to agree again.
- **Demo circle:** the [review demo](running-screenr.md#demo-circle-for-apple-review) seeds
  App Review's account without an agreement, so the reviewer meets it at the
  first sign-in, and the demo friends with one.

## Display names

Display names contain 1–60 characters after trimming. Signup and both name
editors reject control characters (Unicode `Cc`), the line and paragraph
separators U+2028 and U+2029, and the bidirectional controls U+202A–U+202E and
U+2066–U+2069. The form shows "Remove line breaks and hidden control characters
from your display name." This keeps a name from adding lines to plain-text
activity emails or reversing text to imitate another member. Zero-width joiners
remain allowed for emoji sequences, as do accents and every script. Migration
`012-display-name-characters.sql` adds the same database check; production had
no such names when it was added
([issue #108](https://github.com/jubishop/screenr/issues/108)). After a
rollback, the previous release also cannot store these names, but shows a
server error instead of that message.

## Profile photos

Members add, replace, or remove an optional photo during setup and on
Account, following the
[profile photos decision](product-brief.md#profile-photos--2026-10-12)
([issue #104](https://github.com/jubishop/screenr/issues/104)). The shared
[avatar](interface-design.md#avatars-wherever-a-person-appears--2026-10-12)
shows the photo over the member's initial, which remains while the photo
loads or if it cannot load. `src/server/photos.ts` holds the rules below, and
`tests/app/profile-photos.test.ts` and `tests/browser/profile-photos.spec.ts`
cover them.

**Storage.** Migration `019-profile-photos.sql` adds `profile_photo`, which
stores each photo as `bytea` in Screenr's PostgreSQL database under
`/var/lib/screenr/postgres`, Screenr's data directory. The existing encrypted
backups and the weekly restore check therefore cover photos with no change to
the backup, restore, or service units. A photo is at most 200 KB, and members
are few, so the database stays small. Rows reference the auth user rather
than the profile, so a Google signup's copy exists during setup. A row
without an image records that the member removed their photo. The
`screenr_photo(user_id)` function returns the photo's version, the first 16
hex digits of its SHA-256, which every query that returns a person includes
as `photo`. Blocked people are listed with no photo.

**Uploads.** The browser crops the center square, resizes it to 512×512, and
encodes a JPEG, lowering the quality from 0.86 to 0.06 until it is under
60 KB. That stays within the decided 200 KB maximum and under the 64 KB
request body limit in `ops/Caddyfile`, so the shared Caddy configuration needs
no change. Safari's JPEGs are about twice the size of Chromium's at each
quality and stop shrinking below about 0.1, so a detailed camera photo can
need a low quality. When no 512-pixel JPEG fits, the browser tries 384 and
then 256 pixels. A failure names its step: opening the file, getting a canvas,
or encoding the JPEG. A details line beneath the message gives the file's
reported type and size, its decoded dimensions, the limit, and each attempt's
JPEG size or missing image, but never the file name. Reading
the file through `createImageBitmap` needs no `blob:` or `data:` image URL,
which the [content security policy](deployment.md#provisioning) would block.
The iPhone app prepares a photo the same way with ImageIO and drops its
metadata ([profile photos](../ios/README.md#profile-photos)).
The `photo` action receives the JPEG as the raw request body. The server
reads at most 200 KB (413) and accepts only bytes that start with the JPEG
signature, whatever the request's content type says (415). Photo changes
skip the shared write lock because they change no access rules.

**Serving.** `/api/photos/<user ID>/<version>` returns the photo only to a
signed-in person viewing their own photo, including before setup, or to a
member viewing a member whose profile they can open. A
[bearer token](#native-client-sessions) signs in like the cookie. Blocking
hides it in both directions. Other requests get 401 or 404 with `no-store`.
A photo response is `Cache-Control: private, max-age=86400` with
`Vary: Cookie, Authorization`, an `ETag` of its version, and
`Cross-Origin-Resource-Policy: same-origin`. `private` keeps shared caches
from storing it, `Vary` keeps a browser or the app from reusing it for
another signed-in person, and a changed photo has a new URL, so the old one
returns 404. A request whose `If-None-Match` names the version gets 304
after the same access check, which reads the photo's row without its image
([issue #375](https://github.com/jubishop/screenr/issues/375)); only a 200
reads the image. URLs are same-origin, so the policy's `img-src 'self'`
covers them.

**Google pictures.** Screenr fetches a Google picture only from
`lh3.googleusercontent.com` through `lh6`, over HTTPS, requests the
`=s512-c` size, follows at most three redirects within those hosts, and
reads at most 200 KB of JPEG, PNG, or WebP. It never links to Google. It
reads the picture from `user.image`, set by a Google signup, or else from the
`picture` claim of the Google account's stored ID token, for an account
linked after an email-code signup. A `user.image` outside Google's hosts is
ignored, so the URL cannot direct a request elsewhere.

- **Automatic copies:** Better Auth's `account.create.after` hook runs after
  a Google signup or link commits. It copies the picture unless the person
  already has a photo row, including a recorded removal, and the insert never
  replaces one. A failure keeps the initial and logs
  `google photo copy failed` without failing the sign-in.
- **Use my Google photo:** shown with a Google sign-in. It replaces the
  current photo or a removal, and reports a failed copy beside the button.
- **One-time backfill:** after the release with photos deployed,
  `screenr-worker` copied the picture for everyone with a Google account and
  no photo row. Production's pass finished on 2026-10-12 and recorded
  `google-photos` in `screenr_backfill`, so the worker no longer runs it. The
  table stays, unused.

A rollback to a release without photos keeps the table and ignores it;
avatars show initials until the photo release returns.

## Profile friends and suggestions

Profiles include an expandable Friends list for signed-in members, including
when the viewer is not a friend of the profile owner. Each entry links to its
profile. The list contains accepted friends only, filters blocks in either
direction, and counts only the visible people. Profile visibility and the
friend list use one database snapshot. The list refreshes with the profile;
viewing it does not grant access to private activity or pending requests.

A profile's [top 10](profile-top-ten.md#reads-and-ranking) loads for every
signed-in member who can see the profile, including nonfriends, with only
title details and ranks. The Recommend entries behind it and their
discussions keep the friends-only audience, and a blocked profile shows
neither.

The People page includes **People you may know**, based on two accepted
friendships. Each suggestion lists all eligible mutual friends and links to
their profiles. Suggestions exclude the viewer, existing friends, pending
requests in either direction, and blocked people or paths. One query reads
the candidates and mutual friends in one snapshot. Candidates appear once,
ordered by most mutual friends and then username; mutual friends use username
order. The section has an empty state when nobody qualifies. Sending a request
moves the person to Sent requests. Polling, returning to the page,
and relationship actions refresh the section. This discovery route does not
grant access to private activity or change anonymous title suggestions.

## Friends recommend

`src/server/friends-recommend.ts` reads the
[Friends recommend](interface-design.md#friends-recommend-as-a-find-a-title-tab--2026-10-12)
tab in one query, the top 50 titles that pass the read's
[filters](title-suggestions.md#implementation). It counts active Recommends from the viewer's current
direct friends: an accepted friendship with no block in either direction,
which also excludes a block left beside a retained friendship. Pending
requests, friends of friends, withdrawn Recommends, Want to watch, watch
statuses, comments, and the viewer's own Recommend count for nothing.

Titles sort by the sum of each recommending friend's contribution, then the
most recent active Recommend, then the title name and ID. Contributions use
the [integer twentieths](profile-top-ten.md#ranking): a Recommend adds 20, or
`40 - rank` when it is in the friend's
[profile top 10](profile-top-ten.md#reads-and-ranking). Each title lists its
friends' usernames, display names, and top 10 ranks, top 10 recommenders
first by rank and then the most recent Recommend first, with the viewer's
current status and whether the viewer recommends it. The
response holds no scores, feed item IDs, or account IDs. Without filters, as
iPhone builds from before
[#448](https://github.com/jubishop/screenr/issues/448) read it, the viewer's
statuses do not remove titles, except [Not interested](#not-interested),
and the app hides titles the viewer marked
Finished from that status for its Show finished switch
([#172](https://github.com/jubishop/screenr/issues/172)). The web and later
iPhone builds read with `finished=hidden` while the switch is off, so
finished titles leave the list before the cap, and the screen adds
`finishedRecommendations`, how many it left out, for the empty message.
Turning the switch on reads again. The iPhone's Friends recommend shortcuts
read the same way. Every read also adds `recommendationCount`, how many
titles pass its filters, including those past the cap, so "What do my
friends recommend?" can say exactly how many titles remain after the ones
it names ([#489](https://github.com/jubishop/screenr/issues/489)).

## Recommendations

A member's own AI agent recommends titles to them through the
[member API](#member-api) ([decisions](for-you.md),
[issue #935](https://github.com/jubishop/screenr/issues/935)).
`src/server/recommendations.ts` holds the rules,
`src/server/api-v1-recommendations.ts` declares the agent's writes, and
`tests/app/recommendations.test.ts` covers them.

| Who | Change | Through |
| --- | --- | --- |
| Agent | Add 1 to 20 titles | `POST /me/recommendations` |
| Agent | Change or remove a waiting one's reason | `PATCH /me/recommendations/{recommendation}` |
| Agent | Withdraw one | `DELETE /me/recommendations/{recommendation}` |
| Member | Dismiss one | the `dismiss-recommendation` action |
| Member | Save or remove their note, on a past one too | the `recommendation-note` action |
| Member | Open the tab | the `open-recommendations` action |

- **Access:** only the member reads them, through their key's
  `GET /me/recommendations`; every query names the member, so another
  member's ID answers 404.
- **No key answers for the member:** the three actions have no member API
  write, so a dismissal or note that an agent reads is always the member's
  own. An agent that should clear one withdraws it.
- **State:** each row of `recommendation` is `waiting`, `dismissed`, or
  `withdrawn`, with `ended_at` once it is past. Nothing the member does with
  the title moves it. Dismissing or withdrawing a past one changes nothing,
  and changing its reason gets 400 with code `RECOMMENDATION_NOT_WAITING`.
- **One waiting per title:** a unique index keeps it. Adding a title already
  waiting saves the reason the request sends, or keeps the old one when it
  sends none; adding a past one makes a new row.
- **Text:** a reason holds at most 280 characters and a note 500, trimmed,
  with blank text saved as none. Neither goes through the
  [blocked words](#blocked-words), since only the member reads them.
- **Limits:** at most 20 new in any 24 hours, withdrawn and dismissed ones
  included, and at most 50 waiting, counted under the
  [write lock](#write-lock-and-refresh-behavior). The request's body may hold
  40,000 bytes, which fits 20 full reasons however they are encoded.
- **Results:** adding answers 200 with a result for each title in order:
  `added`, `already_waiting`, or `refused` with an `error` and one of the
  codes below, plus the title's waiting recommendation, up to 10 past ones,
  and the member's status, Recommend, and rating for it (`viewer`). Only a
  body that isn't a list of 1 to 20 titles is refused whole.

  | Code | Refused because |
  | --- | --- |
  | `WAITING_RECOMMENDATION_LIMIT_REACHED` | 50 are waiting |
  | `DAILY_RECOMMENDATION_LIMIT_REACHED` | 20 are new in 24 hours; the error says when the next fits |
  | `TITLE_NOT_FOUND` | the ID names no movie or show |
  | `TITLE_UNAVAILABLE` | the title was never stored and TMDB couldn't be asked; send it again later |
  | `INVALID_REASON` | the reason is too long or isn't text |

- **Titles never stored:** the request fetches them from TMDB before it takes
  the write lock, four at a time, and only while the list has room. Each
  draws one more token from the POST [request limit](#request-limits), so a
  request for 20 costs TMDB no more than 20 writes would. Once TMDB fails or
  the tokens run out, the rest are `TITLE_UNAVAILABLE` without being asked
  about.
- **Notification:** the titles a request adds
  [notify the member](notifications.md#new-recommendations) once, joining the
  earlier ones of an unread notification. `notification_id` names it.
- **Edits:** a change to the reason, note, or state moves `updated_at`, so
  `since` finds it. `viewer` is as of the read and is no edit.
- **Source:** `source` records what made each one, only `agent` so far.
- **Opening the tab:** `recommendations_opened` keeps when the newest one the
  member has seen there was added, apart from `profile`, whose every change
  makes the feed and profile [screens](#write-lock-and-refresh-behavior)
  build again. It never moves back, so a late report from another device
  makes none new again. The action also marks the unread notification
  [read](notifications.md#new-recommendations).

[Account deletion](#account-deletion) deletes both tables' rows, and a
recommended title [keeps its catalog rows](title-catalog.md#catalog-retention).

### Recommendations in Find a title

Every read of the `/search` screen brings `forYou`, which
`src/server/for-you.ts` reads for the
[For you tab](interface-design.md#the-for-you-tab)
([issue #938](https://github.com/jubishop/screenr/issues/938)).
`tests/app/for-you.test.ts` covers it. iPhone builds before the
[app's tab](../ios/README.md#for-you) ignore the field.

| Field | Holds |
| --- | --- |
| `waiting` | Every waiting recommendation, oldest first: its title with viewing options and the member's `access`, `trailer`, `reason`, `note`, `createdAt`, `isNew`, and what its actions need, the member's own status, last-finished date, Recommend, top 10 rank, and review, with its mentions |
| `pastCount` | How many are dismissed or withdrawn |
| `past` | The newest of those by when they ended, as many as the read's `past` parameter asks for, or none without it, each with the member's own status, Recommend, top 10 rank, and review |
| `setupPrompt` | The prompt that sets an agent up |

- **Filters:** none narrows `waiting`, which holds at most 50. Clients apply
  My services and Movies/TV themselves, so they can say how many those hide.
- **New:** `isNew` marks those added after the last one that
  `open-recommendations` named as shown, in `through`, and the tab's count is
  how many `waiting` have it. Clients run it when the tab shows any new one
  and the member can see the page.
- **Pages:** clients read with `past=20` once Past recommendations opens, and
  ask for 20 more with each Show more. Each read brings the whole list so
  far, so a new status, a note, or another dismissal shows at the next
  refresh. Like the filters, `past` stays out of the web's address.

## Not interested

The private [Not interested](product-brief.md#not-interested--2026-12-07)
status ([issue #749](https://github.com/jubishop/screenr/issues/749)) is a
`not_interested` row per member and title, apart from `feed_item` and
`watch_progress`, which feeds read. It has no feed entry, conversation,
audience, replies, or notifications. `updateWatchStatus` keeps it exclusive
with the other statuses and Recommend, as
[watch progress entries](title-feed.md#watch-progress-entries) describe.

- **Reads:** Of the reads members make, only the reader's own use the
  table: their status, which `viewerStatus` in `src/server/feed.ts` gives as
  a title page's `watch.status` and each feed entry's `viewer_status`, and
  the discovery and title mentions below. Nothing another member reads uses
  it: feeds, title-page friend lines, profiles and their lists, Watch together,
  notifications, and others' suggestions. `tests/app/not-interested.test.ts`
  checks that choosing it changes no screen another member reads.
- **Discovery:** Find a title suggestions and Friends recommend leave out the
  reader's Not interested titles for every client. Friends recommend drops
  them before its cap, `recommendationCount`, and `finishedRecommendations`.
- **Title mentions:** `interacted` in `src/server/mentions.ts` counts a Not
  interested title among the titles the reader has interacted with, which
  `#` suggests and a save accepts as a title mention, timed by the
  `not_interested.created_at` column that migration `053-title-mentions.sql`
  adds. The mention shows no status, as
  [mentions](title-feed.md#mentions) describe.
- **Cleanup:** A Not interested title keeps its
  [catalog rows](title-catalog.md#catalog-retention), and deleting the
  profile or the title deletes the row.
- **Rollback:** The release before Not interested didn't know it, so
  migration `047-not-interested.sql` added triggers that deleted the member's
  row for a title when a `want_to_watch` or `recommended` `feed_item`, or a
  `watch_progress` row, turned active for that member and title. Once every
  retained release deleted the row itself in the same transaction, migration
  `055-drop-not-interested-guard.sql` dropped the triggers and their function
  ([issue #761](https://github.com/jubishop/screenr/issues/761)). The
  cascades keep the previous release's account deletion and catalog cleanup
  working. Choosing Not interested also erases the progress entry's
  last-finished date, which releases before migration
  `054-erase-withdrawn-finished-dates.sql` kept; see its
  [rollback guard](title-feed.md#migration-and-rollback-compatibility), which
  migration `057-drop-finished-date-erase.sql` drops
  ([issue #790](https://github.com/jubishop/screenr/issues/790)).

### Not interested and iPhone builds

iPhone builds before `notInterestedBuild` in `src/server/api-route.ts`, the
first that shows the status
([issue #750](https://github.com/jubishop/screenr/issues/750)), decode
`not_interested` as an unknown status. They draw a plain circle for it,
offer a Last finished date that fails to save, and index the title in
Spotlight. So the `screen` action sends `null` instead for `watch.status`
and every `viewer_status` to a request whose `Screenr-Client` names an
earlier build (`showsNotInterested`, and `withoutNotInterested` in
`src/server/screens.ts`), and the title page and feed entries show no
status. `notInterestedBuild` and later builds read it as the web does.
Suggestions and Friends recommend leave the titles out for every build.

The app offers Not interested after Stopped watching in the status sheet,
on title pages and from a feed entry's status icon, and asks first before a
top 10 title switches to it, as the web does. It shows the status as
"Not interested" on the title page's status button and as `eye.slash` on a
feed entry's status icon, offers no Last finished date for it, and keeps
the title out of Spotlight (`InteractedTitles` in ScreenrKit).

## Our picks

`src/server/picks.ts` holds the titles two friends
[save to watch together](watch-together.md#our-picks--2026-12-23).

- **Storage:** migration `067-our-picks.sql` adds `watch_pick`, one row per
  pair and title, with the friend who added it. Its foreign key to
  `friendship` cascades, so unfriending, a block from either side, and either
  one's [account deletion](#account-deletion) delete the pair's picks, and a
  new friendship starts without them.
- **Who reads one:** only the two friends. A suspended friend's picks are
  hidden until the suspension lifts. Reads give the viewer's own picks alone:
  `picks` on a title page and `viewer_picks` on a feed entry hold the user IDs
  of the friends the viewer's picks save the title with, and Watch together's
  `picks` the pair's titles. Nothing tells a friend that the title is also
  saved with someone else, and no feed shows a pick.
- **Changes:** `pick` with `{"title": "movie:1", "target": "<friend's user
  ID>", "change": "save"}` saves the title with a current friend, and answers
  404 for anyone else. Either friend can `remove` it, whoever added it, or say
  they `watched` it, which removes it and finishes the title for the sender
  alone, dated `finishedOn` or else today in Pacific time. A change the pair
  no longer needs, such as saving a saved title, succeeds and changes nothing
  more, except that `watched` still finishes the title.
- **Finished again:** `finishAgain` in `src/server/title-actions.ts` follows
  `updateWatchStatus`, and for a title already Finished sets the date alone,
  as `finished-date` does, so its entry doesn't move and nobody is notified.
- **Friends to pick:** the feed, title, and profile screens carry
  `pickFriends`: `friends`, the last one picked first and then by name, and
  `lastId`, that friend's user ID, or null. `profile.last_pick_friend_id`
  remembers whom the member last saved with. A friend saving with them doesn't
  change it, and it stops counting once the two are no longer friends.
- **Member API:** it has no picks, apart from their notifications and push
  setting.

## Write lock and refresh behavior

All domain writes take one transaction advisory lock. This makes invitation
capacity and permission changes ordered with content writes. It is a deliberate
small-app simplification; measure lock waits before replacing it. A domain
write waits at most two seconds for this lock or any other lock it needs. It
then changes nothing and returns HTTP 503 with "Screenr is busy. Please try
again." Waiting requests therefore release database connections before the
pool's five-second connection timeout, which session lookups share. The email
worker holds the lock only while it chooses an activity email and builds it
from current data, and takes it only when one could be due. It calls Resend
with no lock held, so a slow send never delays a write
([send without the lock](notifications.md#activity-email-sends-without-the-write-lock--2026-11-01)).
Page loads, refreshes, and
[usage telemetry](usage-telemetry.md#active-days) don't take the lock. Listing
invitations takes it only to store a missing share link, for an old invitation
or after a secret rotation
([issue #130](https://github.com/jubishop/screenr/issues/130)). Signup
commits the profile, invitation use, signup record, and accepted inviter
friendship in one transaction. A replacement link connects the new member to
the creator of the invitation actually used to finish signup. Existing accounts
are not backfilled. Thread reads use one database snapshot. Open pages poll
every three seconds while visible, waiting for any active refresh to finish,
and refresh when the page becomes visible again. The page load brings the
document's first screen; the page reads it again on load only after a failed
load or on the not-found view. Each later screen, reached by client
navigation, reads at once: Back and Forward restore a copy cached before
later changes, and an unchanged screen answers 304
([issue #362](https://github.com/jubishop/screenr/issues/362)). Successful
API reads send a weak `ETag` of their exact
JSON body, including the reader's own profile. Refreshes send back the
version they hold in `If-None-Match`, and an unchanged screen answers 304
without a body. The page then keeps its data and doesn't render again
([issue #138](https://github.com/jubishop/screenr/issues/138)). Responses
stay `Cache-Control: private, no-store` with `Vary: Cookie, Authorization`,
so a version
never answers for another member and no shared cache keeps a screen. Every
refresh still reads the database and checks access, or for an unchanged feed
or profile, the change mark that every access change moves.

An unchanged poll of the friends feed or a profile answers 304 without
building the screen
([issue #373](https://github.com/jubishop/screenr/issues/373)). Every write
to a table those screens read, access included, advances one database-wide
change mark through a trigger (`db/040-screen-changes.sql`); a catalog
refresh counts only when it changes a title's name, kind, poster, or release
date. For each reader and screen path, the web process
(`src/server/screen-versions.ts`) remembers the version of the body it last
sent, with the mark it read before reading anything that body holds. A poll
that holds that version while the mark stands gets 304 after reading only
the mark; one that lands after a write builds the screen and compares its
body as before. The version stays a hash of the body, so a client sees only
the speed, and nothing about other members' writes. A restart forgets the
remembered versions. Other screens can change without a write, through the
catalog or the date, so they always build. A table that a feed or profile
read starts reading needs the trigger too; `tests/app/screen-refresh.test.ts`
fails until it has one. Each refresh
has a ten-second deadline; failure clears server content until a successful
refresh. A permanent error, any 4xx response except 408 and 429, stops polling
until a read succeeds. Until then, only Try again, returning to the page, a
write, or navigation reads again. Timeouts, network failures, rate limits, and
5xx responses keep polling. A missing title, person, page, conversation,
Watch together, or [Want to watch, Watching, or Recommends page](want-to-watch.md) responds 404 from
both the page and the screen API. The page
keeps the member's navigation, and its first read shows the reason, such as
"Person not found."
([issue #139](https://github.com/jubishop/screenr/issues/139)). Writes and
other requests stop waiting after fifteen seconds, which re-enables their
controls. Better Auth requests, such as email codes, Google sign-in and
linking, and sign-out, share this deadline and its retry messages
([issue #183](https://github.com/jubishop/screenr/issues/183)). While a write
is pending, its button and the others it blocks stay focusable with
`aria-disabled` and ignore presses, and text fields become read-only, so
keyboard focus stays on the pressed control
([issue #142](https://github.com/jubishop/screenr/issues/142)). An action
that opens another page, such as sign-in, email verification, joining,
sign-out, or account deletion, stays pending until that page loads, so a
second press can't resend a used code or repeat the action
([issue #362](https://github.com/jubishop/screenr/issues/362)).
`src/components/action-button.tsx` is the shared button; `disabled` remains
only before hydration. Focus stays there after the write, or moves to the
control that replaced it: Watch together after accepting on a profile, the
notification's result, More actions after a profile confirmation closes, or
the Friends page notice after Block. Cancel in a confirmation returns focus to
the action that opened it. Where a successful write removes its button, such
as Delete, focus moves to what takes its place, such as the next item in the
list ([issue #191](https://github.com/jubishop/screenr/issues/191)); see
[removed controls](interface-design.md#confirm-other-destructive-actions--2026-10-12).
Proxy error pages, empty bodies, and other
unreadable replies show a message asking the member to try again instead of
parser errors. A failed write shows its message beneath the control that
started it, in the same entry, comment, person row, invitation, or settings
card ([issue #141](https://github.com/jubishop/screenr/issues/141)). Refreshes
keep it, and the next action in that place replaces it. A failed confirmed
action keeps its confirmation open with the message until Cancel. Only refresh
failures appear at the top of the page. Access changes clear content on the
next refresh without waiting for the New activity button. Previously
delivered content cannot be retracted from a user's device.

## Comment removal

Members can **Delete** their own comments in any feed where the conversation
is accessible. Conversation hosts can also **Remove** other participants'
comments. Both actions ask for an
[in-page confirmation](interface-design.md#confirm-other-destructive-actions--2026-10-12),
then erase the stored text and show a **Comment removed**
placeholder, preserving replies and their addressed-person context. The server
checks ownership and current conversation access on every removal request.
Standalone comment authors can also **Delete** the top-level entry. Its text
becomes **Comment removed** while eligible replies remain open for discussion.
Deleting a [post without a title](title-feed.md#discussion-posts-without-a-title)
works the same way and shows **Post removed**.
Entries without visible, nonremoved replies disappear. The original spoiler
flag still protects the remaining discussion. This behavior is shared across
title, friends, and author-profile feeds, including open-page refreshes.
A member who [deletes their account](#account-deletion) leaves the same
placeholder, without an author, for each of their comments that has replies.

**Replies after their author loses access — 2026-11-09, by the owner:** once
a reply's author and the entry's owner stop being friends, through an
unfriend or a block between them, neither can see or remove that reply.
Removal requires that the author can still read the owner's entries and that
no block stands between the remover and the author (`removeComment` in
`src/server/comments.ts`). The reply stays stored, hidden from every reader
as the
[unfriending rule](product-brief.md#existing-comments-after-unfriending--2026-09-04)
requires, leaving only a
[**Comment unavailable**](title-feed.md#shared-feed-implementation)
placeholder above any replies others left beneath it. It reappears if
[the friendship returns](product-brief.md#comments-after-restoring-a-friendship--2026-09-04),
and goes with either person's account deletion. A block by anyone else, such
as a mutual friend, hides the reply only from that person, and the author can
still remove it. Rejected: a way for authors to remove replies on entries
they can no longer open, and removing such replies automatically when access
ends ([issue #604](https://github.com/jubishop/screenr/issues/604)). The
owner's reason wasn't recorded.

## Content reports

Members report another member's post, comment, review, or profile for the
owner to review, on the web and in the iPhone app
([decision](product-brief.md#reports-review-and-suspension--2026-11-09),
[issue #555](https://github.com/jubishop/screenr/issues/555)).
`src/server/reports.ts` holds the rules and `src/server/owner-alerts.ts` the
alerts; `tests/app/reports.test.ts`, `tests/app/reports-command.test.ts`, and
`tests/browser/reports.spec.ts` cover them. A comment is a standalone title
comment or a reply, and a profile report covers the display name and photo.

- **Action:** `POST /api/screenr/report` names an entry as `item`, a reply as
  `item` and `reply`, or a profile as `person`, a user ID, with a `reason`
  and an optional `note` of at most 500 characters. The reasons are
  `reportReasons` in `src/shared.ts`, which migration
  `042-content-reports.sql` also enforces; the iPhone app checks its list
  against `rules/report-reasons.json`
  ([fixture layout](testing.md#fixture-layout)). The reporter must see the
  item as their feeds show it, and can't report their own, a deleted or
  removed item, or another kind of entry, such as a Recommend or a status. A
  review in a [combined card](title-feed.md#combined-title-actions) is
  reported by its own ID. A second open report of the same item changes
  nothing and sends no alert. Each member can send 10 reports a day; the
  next answers 429 with `Retry-After`, the seconds until the oldest of them
  is a day old.
- **What a report keeps:** the reporter, the author, the reason, the note,
  and what the reporter saw: an entry's or reply's text, with each mention's
  name as the reporter saw it, a review's rating, the title it is about, or
  a profile's display name and photo. The owner's
  review shows that copy even after the author edits or deletes the item. A
  report goes with either member's [account](#account-deletion), and with its
  item when erasure deletes the item.
- **Mentioned members:** the copy's `mentions` holds where it shows each
  member's name, a member hidden from the reporter included, whose saved
  name it shows as plain text. Deleting a mentioned member's account takes
  their name out of the copy, as it does from the text itself
  (migration `051-report-mentions.sql`,
  [issue #763](https://github.com/jubishop/screenr/issues/763)). Reports
  filed before that release hold no places and got none: mentions reached
  production at 22:48 PST on 2026-12-10, and production held no reports at
  all 26 minutes later. A [title mention](title-feed.md#mentions) keeps the
  title's name as the reporter saw it, with no place, since erasure never
  takes a title out.
- **Hidden from the reporter:** feeds read the reader's reports with their
  blocks, once per statement. They leave out an entry the reader reported,
  with the card it is in, and show a reported reply as unavailable, as they
  do a blocked author's; replies beneath it remain. The bell leaves out
  notifications about the reply or about replies on the entry, and the
  reporter's badge updates. A reported profile stays visible; blocking is how
  a member hides a person.
- **Clients:** on the web, another member's post, standalone comment, or
  review, or a card holding a review, ends its
  [More actions menu](interface-design.md#three-actions-under-each-post--2026-12-23)
  with Report. Another member's reply shows Report after Reply, and a
  profile's More actions adds Report after Block. Report opens a form beneath
  the actions, with the six reasons, "Add details (optional)", and "Screenr’s
  owner reviews every report within 24 hours." A failure keeps it open with
  the server's message. Once sent, it offers to block the
  author, "Thanks for reporting. Screenr’s owner will review it. Block … too?",
  with Block and Not now; the offer stays after the report hides the item.
  Block from a profile opens Friends as [Block](interface-design.md#profile-actions-menu-with-confirmation--2026-10-12)
  does. The iPhone app offers the same actions, with the form in a sheet and
  the offer in a confirmation ([iPhone app](../ios/README.md)).
- **Owner's command:** `bin/reports` does everything the website's page below
  does, from the owner's Mac, and stays when the page goes with the web app
  ([decision](product-brief.md#reports-review-and-suspension--2026-11-09),
  [issue #1126](https://github.com/jubishop/screenr/issues/1126)). See
  [the reports command](#the-reports-command).
- **Owner review:** the website's `/reports` page serves only the account
  that `SCREENR_OWNER_EMAIL` names. Signed-out visitors go to sign-in, as for
  an unknown member path, and every other member gets the member pages'
  "Page not found." with HTTP 404. It lists open reports, newest first, with
  the item's kind, author, reporter, reason, note, what the reporter saw, and
  whether its author has since deleted it. **Remove** asks for an
  [in-page confirmation](interface-design.md#confirm-other-destructive-actions--2026-10-12),
  then hides the item from everyone, its author included, as the author's own
  removal does: a post or comment shows "Post removed" or "Comment removed"
  for any replies, a review loses its rating and text, and a profile loses its
  photo and shows its username as its display name. Removal resolves every
  open report of the item. **Dismiss** resolves only that report.
  **Suspend** [suspends the author](#member-suspension) and leaves the
  report open, marked "… is suspended.", for Remove or Dismiss. Resolved
  reports keep their copy. The page's actions post
  `{"report": id, "action": "remove" | "suspend" | "dismiss"}` to
  `/api/reports`, which takes only the website's origin and the owner's
  session and answers 404 to anyone else; the kept photo comes from
  `/api/reports/photo/<report>`. A new action adds an entry to
  `reviewActions` in `src/server/reports.ts` and to `actionsFor` in
  `src/components/report-review.tsx`.
- **Alerts:** each new report queues one email to `SCREENR_OWNER_EMAIL` and,
  with `PUSHOVER_API_KEY` and `PUSHOVER_USER_KEY`, one Pushover alert, in the
  report's transaction. Both name `bin/reports`, without a link, and say only
  that a member reported a post, comment, review, or profile, with no names or
  member content. The email is an encrypted `email_job`, which the worker
  sends with Resend before activity email, as it does codes, retrying until
  it expires after a day. The worker's alert loop sends the Pushover job
  through Pushover's [message API](https://pushover.net/api), retrying
  failures with backoff until it expires after 24 hours; a 4xx answer other
  than 429 is final, and each failure logs `pushover delivery failed`.
  Without either Pushover setting the worker prints `pushover delivery off`
  once and the web queues no Pushover jobs; without `SCREENR_OWNER_EMAIL`
  nobody can review reports, on the page or with the command, and no email is
  queued. See [production settings](deployment.md#provisioning).

### The reports command

An agent runs `bin/reports` on the owner's Mac. The owner reads and picks each
action, and the agent runs it:

```sh
bin/reports
bin/reports remove|dismiss|suspend REPORT
bin/reports lift MEMBER
```

- **List:** without an action, it prints the open reports and the suspended
  members, in the page's order: report and member IDs, each item's kind, the
  reason, times, and whether the author deleted the item or is suspended.
- **Private page:** what `/reports` also shows, meaning names, notes, reported
  copies, and kept photos, goes only to a page that opens in the owner's
  browser, numbered as the printed list. The command never prints any of it,
  even in an error, because what it prints becomes model input: the privacy
  policy doesn't disclose that, and a member's words could steer the agent. So
  an agent never reads the page, and never runs `scripts/review-reports.ts`
  itself, whose output holds the same words. The page escapes everything and
  its policy lets it run and load nothing. With nothing to list, no page
  opens.
- **Deletion:** the page is in a folder of its own, readable only by the
  owner's account, in the Mac's per-user temporary folder. A background
  process deletes it 12 hours later by the clock, or right after the Mac wakes
  if it slept past then, and at once when a logout or shutdown ends that
  process. A power cut leaves the page to macOS, which empties that folder at
  startup: on 2026-12-27 none of its 85,458 entries was older than the last
  start, seven weeks before. Each listing also deletes pages past their time,
  as when something killed their process.
- **Actions:** each takes an ID from the list and has the page's effect,
  through the same functions, with the page's refusals, such as suspending the
  owner's own account.
- **How it runs:** `scripts/reports.ts` runs `scripts/review-reports.ts` in
  production over SSH with the
  [release-script runner](deployment.md#release-scripts-and-jobs), at the
  destination in the Git config key `screenr.productionHost`, which
  [App Store updates](development-workflow.md#app-store-updates) also use. It
  acts as the account that `SCREENR_OWNER_EMAIL` names, and stops when there
  is none.

## Member suspension

The owner suspends a reported member from the review page or with
[`bin/reports`](#the-reports-command), and lifts the suspension there later
([decision](product-brief.md#reports-review-and-suspension--2026-11-09),
[issue #556](https://github.com/jubishop/screenr/issues/556)).
`src/server/suspensions.ts` holds the rules, migration
`043-member-suspension.sql` the table and the access rule, and
`tests/app/suspensions.test.ts`, `tests/app/reports-command.test.ts`, and
`tests/browser/reports.spec.ts` cover them. A suspension is a `member_suspension` row with its start. Apart from
ending the member's sessions and their [API key](#api-keys), it deletes
nothing, so lifting it restores everything else.

- **Suspend:** Suspend on a report, which the page takes after an
  [in-page confirmation](interface-design.md#confirm-other-destructive-actions--2026-10-12)
  that says what it does, suspends the report's author. It ends all their
  sessions, on the web and in the iPhone app, with the push devices those
  sessions registered, deletes their API key, and queues badge updates for members whose unread
  notifications it hides. The owner can't suspend their own account. The
  report stays open, and every open report of the author shows "… is
  suspended." with Remove and Dismiss, and their name without a link to the
  profile, which the owner can't open either.
- **Sign-in:** every method refuses a suspended member after it confirms
  who they are: the email code, Google, and Sign in with Apple, on the web and
  in the app. Better Auth's session hook in `src/server/auth.ts` answers 403
  with `{"code": "ACCOUNT_SUSPENDED", "message": "Your Screenr account is
  suspended. To ask about it, email screenr@jubishop.com."}`, which both
  clients show as it is. The web's Google sign-in returns to `/login` with
  `?error=ACCOUNT_SUSPENDED`, and the page shows the same message. A code
  request answers as for anyone, so it never reveals a suspension, and its
  code draws on the new addresses'
  [budget](running-screenr.md#provider-configuration). Suspending
  holds the account's row while it deletes the sessions, and a trigger on
  `session` waits for it and refuses a suspended member's new session, so a
  sign-in already past the hook's check can't keep one.
- **Signing up again:** the address still belongs to the suspended account,
  so an invitation to it, on either client, reaches only that account and is
  refused. A suspended member's own invitation links can't be used by anyone
  while the suspension lasts.
- **Hidden from everyone:** `screenr_blocked` treats a suspended member as
  blocked by everyone, and everyone by them, so every read and write that
  checks blocks hides them: their profile and photo, feed entries of every
  kind, including Recommend, Want to watch, and statuses, their replies and
  reactions, notifications they caused, friend lists and requests,
  suggestions, and their part in Find's counts. Feed reads hide them through
  `screenr_hidden`, the same rule, and blocked lists leave them out.
  Nobody can reply to, react to, or befriend them meanwhile. Their
  friendships, blocks, and content stay, and show again once lifted.
- **Lift:** the review page lists suspended members, most recently
  suspended first, with when each began and **Lift**, which posts
  `{"member": userId, "action": "lift"}` to `/api/reports` under the same
  owner-only rules and restores the member and their content for everyone.
  `bin/reports` lists them the same way, and `bin/reports lift MEMBER` does
  the same.
  The member then signs in again, and can make a new API key.
- **Records:** a suspension goes with its member's
  [account](#account-deletion). The member can still email the owner, which
  the refusal says.

## Blocked words

The server refuses a post, title comment, reply, review, display name, or
username that contains a word from the blocked-word list
([decision](product-brief.md#reports-review-and-suspension--2026-11-09),
[issue #557](https://github.com/jubishop/screenr/issues/557)). The list is
`blockedWords` in `src/server/blocked-words.ts`: slurs and hateful terms,
such as racial, ethnic, religious, homophobic, transphobic, and ableist ones,
and the most explicit sexual terms. Ordinary swearing, such as "fuck" and
"shit", passes, since members are adults who talk that way about shows.
`src/server/word-filter.ts` matches it, and `tests/app/blocked-words.test.ts`
and `tests/browser/blocked-words.spec.ts` cover both.

- **Matching:** whole words only, so "snigger", "spicy", and "Scunthorpe"
  pass, though digits around a word don't join it, as in a username such as
  "name99". It ignores case, accents, and hidden format characters such as
  zero-width spaces, reads full-width letters as plain ones, and reads common
  look-alikes as letters: `0` as o, `1` as i or l, `3` as e, `4` and `@` as
  a, `5` and `$` as s, `7` as t, `8` as b, `!` as i, and `|` as l or i. A
  plural ending, `s`, `es` after s, z, x, ch, or sh, or `ies` for `y`, also
  matches. A phrase such as "porch monkey" matches with spaces, hyphens, or
  underscores between its words, or nothing, but not across other
  punctuation, so "On the other hand, job hunting" passes. An exclamation
  mark before a space ends a phrase too, so "Lend a hand! Job well done"
  passes. A term that dictionaries spell with a space, such as "gang bang",
  is listed as a phrase so that each spelling matches, while one whose
  spaced form is ordinary text, such as "creampie", is listed joined. An
  entry whose ordinary sense or familiar name members are likely to write,
  such as "dyke" in "Dick Van Dyke" or "queer" in "Queer Eye", stays off the
  list, since it would refuse ordinary text. A slur whose other uses are rare
  stays listed and refuses those too, such as "spic" in "spic and span".
- **Where it applies:** every write that saves the text, through the shared
  text check in `src/server/db.ts`: `discussion-post`, `title-comment`,
  `comment`, `review`, both when saving and when editing, and the names in
  `setup`, `display-name`, and `profile`. A refused signup creates no
  profile and leaves its invitation unused, and a refused edit changes
  nothing. Report notes, which only the owner reads, and profile photos,
  which rely on [reports](#content-reports), aren't filtered. Text saved
  before the list changes stays as it is until its author edits it.
- **Message:** a 400 with "Post contains a word Screenr doesn’t allow.",
  naming the field: Post, Comment, Reply, Review, Display name, or Username.
  It doesn't repeat the word. Both clients show the server's message beneath
  the form, as for any refused write, and keep what the member typed; the
  iPhone app's `ScreenrUITests` cover it with the
  `actions/discussion-post/blocked-word`, `actions/comment/blocked-word`,
  and `actions/profile/blocked-word` fixtures.

## Account deletion

Members delete their own account from Account on the web, and the iPhone
app uses the same action
([decision](product-brief.md#account-deletion--2026-10-13),
[issue #236](https://github.com/jubishop/screenr/issues/236)).
`src/server/account-deletion.ts` holds the rules;
`tests/app/account-deletion.test.ts` and
`tests/browser/account-deletion.spec.ts` cover them.

- **Fresh sign-in:** `POST /api/screenr/delete-account` with `{}` needs a
  session created in the last ten minutes, the same window as Better Auth's
  `freshAge`. An older session gets 403 with "To delete your account,
  confirm it’s you again with a new sign-in." and nothing changes. The
  action works with or without a completed profile, records no usage, and
  responds `{"ok": true}`.
- **Web:** Delete account on Account emails a sign-in code to the address
  the account screen reports as `email`. Entering it signs this browser in
  again, which starts the fresh session; an
  [in-page confirmation](interface-design.md#confirm-other-destructive-actions--2026-10-12)
  then asks before deleting. Code requests count toward the usual
  [login-code limits](running-screenr.md#provider-configuration). A failed
  account read keeps the step in progress with the last known address, and
  its actions wait for the next read, so a confirmed code is never lost. The
  confirmed deletion stops the page's refreshes before it is sent, since a
  read answered after it would open sign-in without the result, and its
  action stays pending until the sign-in page loads with "Your Screenr
  account was deleted." That page then drops the result from its address,
  so a reload omits it.
- **iPhone app:** Delete account in You → Settings signs in again with an
  email code to the account's address or a sign-in method connected to the
  account, without an invitation. The app keeps the new bearer token only
  when the sign-in response's `user.id` is the signed-in member, and sends
  the request with it; a sign-in that reaches another account is signed out
  again, so it can never delete that account. A confirmation then asks
  before deleting. Success ends the session: the app removes its token and
  any kept invitation from the Keychain, empties its caches, and returns to
  sign-in with "Your Screenr account was deleted." A 403 asks for a new
  sign-in, and the 503 keeps the confirmation to try again
  ([Settings](../ios/README.md#account-deletion)).
- **Apple:** deletion first calls `revokeAppleTokens`
  ([Apple tokens](#native-sign-in)). Apple requires revocation, and the
  tokens live in the rows deletion erases, so when Apple does not confirm,
  deletion logs `apple revoke failed`, erases nothing, and responds 503 with
  "Sign in with Apple could not be disconnected, so your account was not
  deleted. Please try again later." A retry revokes the kept token.
- **Missing Apple settings:** without the
  [Sign in with Apple settings](running-screenr.md#iphone-app-accounts-and-keys),
  no token can be revoked, so deleting an account with a readable Apple token
  logs `apple settings missing`, erases nothing, and responds 503 with "Sign
  in with Apple is unavailable right now, so your account was not deleted.
  Please try again later." Accounts without one are deleted as usual.
- **Apple sign-in during deletion:** a sign-in while revocation runs can store
  a newer token. The erase transaction first locks the user row and the Apple
  account rows; if a readable token remains, it erases nothing and deletion
  revokes again. After three rounds deletion logs `apple token replaced` and
  responds with the same 503 as when Apple does not confirm.

One transaction under the [write lock](#write-lock-and-refresh-behavior)
then erases the person with `eraseAccounts`:

- **Entries:** their Recommends, Want to watch, watch statuses, reviews,
  standalone comments, posts, and top 10 go, each with its whole
  conversation, including other members' replies and reactions.
- **Comments elsewhere:** a top-level comment of theirs with someone else's
  nonremoved reply becomes a "Comment removed" placeholder with no author, so
  the replies remain. Their other comments go, along with removed replies
  beneath them. Replies that addressed them no longer name anyone.
- **Mentions:** other members' text that [mentions](title-feed.md#mentions)
  them loses their name, with a space it would leave doubled, and keeps its
  other mentions, each title's with the time its
  [mentioned-in card](title-feed.md#mentioned-in-cards) shows. A text left
  with nothing else keeps a single space, or none for a review with a
  rating. [Reports'](#content-reports) copies of such text lose the name the
  same way, and a copy left with nothing else keeps no text.
- **Connections:** friendships and requests, blocks in both directions, and
  their invitations go. So do the signup records of people who joined through
  those invitations; those members keep their accounts.
- **Sign-in data:** in Better Auth's `verification` table, pending sign-in,
  email verification, and password reset codes, matched by their exact
  identifiers, `<type>-otp-<address>`, so a code for another address that
  contains theirs stays; and sign-in states whose value names their user ID,
  such as a Google link in progress. Also queued code emails, which name the
  address only by a hash.
- **The account:** deleting the `user` row cascades to the profile with its
  settings, push settings, and demo flag, and to the photo, sessions, push
  devices, sign-in accounts, saved services, [picks](#our-picks) on both
  friends' lists, notifications, reactions, usage
  rows, activity emails, their agent's [recommendations](#recommendations)
  with their notes, [API key](#api-keys) and its pending emails,
  [terms agreement](#terms-agreement), and
  [reports](#content-reports) they made or that
  name them as the author, with any pending Pushover alerts. Other members whose unread count drops get a
  [badge-only update](notifications.md#badge-only-updates).

Rows that limit code requests hold only a hash of the address and, for a
code sent to an address that isn't a member's, a hash of the client IP that
requested it ([code budgets](running-screenr.md#provider-configuration)).
They expire within a day, so they stay and keep limiting requests.
Afterward the address can join again only with a valid invitation, like
anyone new. Deleted data stays in
[encrypted backups](deployment.md#account-deletion-and-backups)
until they expire. After the transaction commits, deletion prints one
`screenr-web` journal line, `{"event":"account deleted","userId":"..."}`,
with no other personal data. After a restore,
`scripts/delete-accounts.ts` reads those lines to
[erase the accounts again](restore-and-patching.md#repeat-account-deletions).
Reseeding the
[demo circle](running-screenr.md#demo-circle-for-apple-review) removes the
previous demo accounts with the same erasure.

Migration `030-account-deletion.sql` lets a removed comment have no author.
Feeds show such a placeholder with `author_id`, `username`, `display_name`,
and `photo` null, `removed` true, and `unavailable` false, and the web
labels it "Comment removed". The previous release leaves it out of
conversations, as if it had no replies.

Erasure holds the write lock, and PostgreSQL checks each foreign key once
per deleted row, so every comment and notification key that erasure deletes
or checks by has an index: reply roots, authors, addressed people, and
notifications' comments (migration `035-erasure-indexes.sql`,
[issue #374](https://github.com/jubishop/screenr/issues/374)). Without them,
each deleted comment read the whole comment table. Erasing a member with 870
comments from a 33,500-comment
[synthetic circle](development-workflow.md#synthetic-circles) took about 2
seconds without them and under 0.3 seconds with them. The account deletion
test erases with sequential scans disabled and fails if any step still reads
comments, notifications, or a table that refers to them in full. Index any
new column that erasure deletes or updates through, and any new foreign key
to a comment.

`tests/app/account-deletion.test.ts` reads from the schema every column whose
foreign keys lead to a person, and every text column, so its checks cover
new tables. Give its departing member rows in any new table that refers to
members.

### Unfinished signups

Signing in creates the `user` row, with the email address, before setup
creates the profile, so someone who never finishes setup would leave the
address stored indefinitely. Under the
[2026-11-09 decision](product-brief.md#unfinished-signups--2026-11-09), the
[email worker's](running-screenr.md#email-worker) periodic cleanup runs
`eraseUnfinishedSignups` at most once an hour. It erases each account more
than 30 days old that has no profile and no live session, one whose
`expiresAt` is still ahead.

- **Apple:** it revokes Apple tokens first, as deletion does, without the
  fresh sign-in and in one round. When Apple does not confirm or its
  settings are missing, it logs `apple revoke failed` or
  `apple settings missing`, keeps that account for the next hour's check,
  and goes on with the rest.
- **Races:** the erase transaction locks the user row and checks again, so
  someone who finishes setup or signs in meanwhile keeps the account.
- **Erasure:** `eraseAccounts` erases it as above, and the worker prints the
  same `account deleted` journal line, from `screenr-worker`, which a
  [restore](restore-and-patching.md#repeat-account-deletions) repeats.

`tests/app/account-deletion.test.ts` covers it.

## Schema migrations

The migration command applies Better Auth's schema and numbered SQL files in
`db/`, in filename order. It takes a migration lock and records each applied
file with a SHA-256 checksum in `screenr_migration`. Future schema changes must
use new numbered files. SQL filenames must match `NNN-name.sql`, with
lowercase letters and hyphens in the name. Each number must be unique, except
for the existing `004` and `006` pairs, which databases applied in different
orders. Before changing anything, the command fails the release when:

- An SQL filename is invalid.
- Two SQL files share a number.
- A pending file sorts before the latest file the database already applied.
- A file is pending while the database applied a file that no longer exists,
  since a migration renamed after it ran would run again
  ([#724](https://github.com/jubishop/screenr/issues/724)). A rollback still
  migrates, since an older release has no pending file.
- An applied file no longer matches its recorded checksum.

When another branch lands a migration first, rebase and renumber yours after
the latest one on `main`. Otherwise a shared number fails every migration run,
and production rejects a pending file numbered below one it already applied.
Restore an edited, renamed, or removed applied file, and put any change in a
new migration. A disposable development or test database that ran an outdated
migration can be dropped instead; `npm test` and the browser harness create
missing databases and replace a checkout's own database that applied a file
no longer in `db/` or since changed.
Files applied before checksums existed receive checksums from their current
contents on the next run, without running again. The checksum column stays
nullable so an older release's migration command can still record files; the
next run fills in their checksums. Back up before deploying schema changes.

Activation runs migrations while it holds the deploy lock, so each run bounds
its waits ([issue #119](https://github.com/jubishop/screenr/issues/119)). It
waits at most 30 seconds for any lock, including the migration lock that
another run holds, and cancels any statement that runs longer than 5 minutes.
Either limit rolls back the migration transaction, so no SQL migration is
applied, and the command fails with an error that names the limit. Retry once
the other migration or long transaction finishes; split a data migration that
needs more than 5 minutes per statement. The command then closes its
connection, which drops these limits and releases the migration lock only if
the run held it, so no cleanup can fail and hide the run's own error
([issue #358](https://github.com/jubishop/screenr/issues/358)). Better Auth's
schema changes run first, on a connection of their own that starts with the
same limits ([issue #584](https://github.com/jubishop/screenr/issues/584)),
so a long transaction such as the nightly `pg_dump` can't hold them, and the
session reads queued behind them, without bound. Each of those changes
commits on its own, so a run that stops at a limit may have applied some of
them; the retry applies the rest.

The previous release keeps writing while migrations run, so a migration that
locks what one of its writes needs can deadlock with that write, and
PostgreSQL then ends one of the two transactions with `40P01`. When it ends
the migration transaction, the command rolls it back, prints a retry line,
and runs it again, up to three times, each attempt under the same limits
([issue #792](https://github.com/jubishop/screenr/issues/792)). A retry
repeats nothing that committed, and Better Auth's schema changes don't run
again. When the last attempt deadlocks too, the command fails with an error
that says so, and no SQL migration is applied. A previous-release request
that loses a deadlock fails once, as requests can during activation's restart.

Better Auth's migrations add tables, columns, and indexes but never relax or
remove them. Its 1.7.3 and later releases validate the schema on every
request and reject a required column they never write. Tests start from a
fresh database, so check each Better Auth upgrade guide for steps that
existing databases need. Migration `014-nullable-account-issuer.sql` makes
the `account.issuer` column that Better Auth 1.7.0 through 1.7.2 required
nullable; 1.7.3 and later neither read nor write it. It kept the column and
its `account_issuer_accountId_uidx` index while rollback to 1.7.2 was
possible, because 1.7.2 finds accounts by issuer. Once no retained release
shipped 1.7.2, migration `016-drop-account-issuer.sql` dropped the index and
then the column, following Better Auth's 1.7 upgrade guide. Databases first
created by 1.7.3 or later have neither, so it changes nothing there. A
release that ships 1.7.2 can no longer run against a migrated database.

Better Auth also checks its tables when an instance starts. The migration
command turns that check off for the instance it plans with, since it would
report the tables and columns the command is about to add, such as every
table of a fresh database. Once every migration has run, the command runs
Better Auth's check itself and prints a mismatch that remains, such as a
required column Better Auth never writes, as Better Auth's
`Database schema mismatch` error line, without failing. Better Auth 1.7.10
also warned on every run that its own `bigint` column `rateLimit.lastRequest`
had a different type, which 1.7.11 fixed
([issue #459](https://github.com/jubishop/screenr/issues/459)).

The same rule applies to Screenr's own schema: drop a column, constraint,
view, or compatibility trigger only once no retained release depends on it,
and use `IF EXISTS` so databases without it are unchanged. Migration
`020-drop-legacy-conversation-columns.sql` dropped the legacy `conversation`
action flags and activity date this way, and migrations
`023-drop-watch-status-guard.sql` and `026-drop-top-ten-guard.sql` dropped
the watch status and top 10 guard triggers; see
[migration and rollback compatibility](title-feed.md#migration-and-rollback-compatibility).
Migration `066-drop-visible-notification.sql` dropped the view the bell read
before `bell_notification`
([issue #971](https://github.com/jubishop/screenr/issues/971)), so a release
before 20ae57a, the commit that added migration 065, can no longer run
against a migrated database.
