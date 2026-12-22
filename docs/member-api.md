---
status: current
---

# Member API

A member can use a personal API key to read and write their Screenr data
from their own scripts and tools. The decisions below were accepted in the
owner's interview on 2026-12-16;
[issue #899](https://github.com/jubishop/screenr/issues/899) tracks the work.
Keys and their authentication, with `GET /api/v1/me` and the OpenAPI
description, are built
([issue #900](https://github.com/jubishop/screenr/issues/900));
[API keys](data-and-access.md#api-keys) and the
[member API](data-and-access.md#member-api) describe how they work, and so
does the public reference at `/docs/api`
([issue #904](https://github.com/jubishop/screenr/issues/904)). The
[reads](data-and-access.md#member-api-reads)
([issue #901](https://github.com/jubishop/screenr/issues/901)),
[writes](data-and-access.md#member-api-writes)
([issue #902](https://github.com/jubishop/screenr/issues/902)), and
[hard limits](data-and-access.md#api-key-limits)
([issue #941](https://github.com/jubishop/screenr/issues/941)) are built.

## Accepted decisions — 2026-12-16

### A new versioned API

**Decision:** API keys call a new, stable `/api/v1` that has one resource per
kind of data, such as watch statuses, reviews, comments, friends, and
notifications. It runs on the same services and
[access rules](data-and-access.md) as the apps. The web and iPhone apps keep
using [`/api/screenr/[action]`](data-and-access.md#api-actions). Changes to
v1 only add things; a breaking change needs a new version.

**Why:** The existing actions' reads return whole screens, such as
`screen?path=/`, change whenever the interface changes, and have neither
pagination nor a date filter.

**Rejected alternative:** Letting keys call the existing actions directly,
which would break scripts whenever a screen's layout changes.

### One key per member, shown once

**Decision:** Each member has at most one key. Settings on the web and in the
iPhone app can generate it, rotate it, which ends the old key at once, and
revoke it. The full key appears only right after it is generated, and the
server stores only a hash. After that, Settings shows the key's prefix and
when it was created and last used. A member who loses the key rotates it.
Keys don't expire.

**Why:** If the server could show a key again, it would have to store keys
it can decrypt, so a leaked database or backup would expose every member's
full-access key. Showing a key only once is the usual practice, as at
GitHub, OpenAI, and Stripe. The owner chose one key, as first described,
over several named keys.

### Recent sign-in and email to make a key

**Decision:** Generating or rotating a key needs a sign-in within the last
10 minutes. Otherwise, the app asks the member to sign in again, by email
code, Apple, or Google, before it continues. Each new key also emails the
member right away with its prefix and a note to revoke it in Settings if
they didn't make it. Revoking a key needs neither step.

**Why:** Sessions last 30 days, but keys never expire, so someone who steals
a session could otherwise make a key that keeps working after the session
ends. The owner chose this over sending only the email and over adding no
protection.

### Account control stays in the apps

**Decision:** A key reads and writes everything a member can in the apps,
apart from account control. It can't delete the account, generate, rotate,
or revoke keys, sign in or out, change sign-in methods, register push
devices, or agree to new terms. A key whose member hasn't agreed to the
current terms gets the usual `TERMS_NOT_AGREED` refusal until they agree in
an app.

**Why:** A leaked key that could delete the account or rotate the key could
destroy the account or lock its owner out.

**Updated — 2026-12-21:** A key also can't answer its own
[recommendations](data-and-access.md#recommendations): only the member, in the
apps, dismisses one or writes a note on it, so what their agent reads back is
always theirs.

### Pagination and dates

**Decision:** Lists are paginated. Each one accepts `since` and `until` and
returns the items created or last edited in that window, newest first. The
API doesn't report removals, so a script that needs an exact copy re-reads
the full list.

**Why:** Most removals are hard deletes, and items also leave a member's
view when someone unfriends or blocks them. Reporting removals would need a
removal record for every kind of data that never reveals an item the member
couldn't see. It can be added later.

**Rejected alternatives:** Reporting removals as well, which is much larger,
and filtering by creation time alone, which misses edits to older items.

**Updated — 2026-12-21:** For agents that keep a copy, the API will also
[list the IDs of everything the member can see now](for-you.md#the-agent-keeps-its-own-copy-and-updates-it),
which shows what is gone without a removal record.

### Hard limits for API keys — 2026-12-21

**Decision:** Beside the per-second
[request limits](data-and-access.md#request-limits), each member's key gets at
most 1,000 requests a day, reads and writes together, and runs one request at
a time. All keys together use at most 2 of the server's 8 database
connections. The daily count survives a restart. The apps' own requests never
count.

**Why:** The owner doesn't want scripts that scrape constantly to slow the
server down. One read a second, the only limit on most reads until now,
allows about 86,000 a day, and nothing limits how many run at once. An
estimated 100 to 150 requests make a full copy of a busy 15-person circle's
year, so 1,000 leaves room for that and for hourly updates.

**Rejected alternatives:** 300 a day, which could lock out a member who is
setting up an agent, and 5,000, which lets a faulty script run for over an
hour a day.

Implementation is tracked in
[issue #941](https://github.com/jubishop/screenr/issues/941).

### Documentation at screenr.club/docs/api

**Decision:** The API reference is a public page at `/docs/api` on
screenr.club. It is rendered from the API's own route declarations, which
also produce the machine-readable `/api/v1/openapi.json`. This replaces the
same day's plan to publish it on artisanalsoftware.com.

**Why:** It is the owner's choice. The page lives beside the API it
describes, and rendering it from the declarations keeps it from drifting.
