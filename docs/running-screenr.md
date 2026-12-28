---
status: current
---

# Running Screenr

This guide covers local setup and provider configuration. The
[README](../README.md#what-screenr-does-today) summarizes what Screenr does
today and links the features that are not built yet. Related guides cover
[testing](testing.md), [notifications](notifications.md),
[data and access rules](data-and-access.md), the
[title catalog](title-catalog.md), and
[installation and the offline page](installation.md).

## Local setup

Use the latest Node.js LTS release, npm, Python 3.12 or later, ShellCheck,
Caddy, OpenSSL, and PostgreSQL 18. Caddy and OpenSSL are used by the local proxy
test; do not start a system Caddy service. On macOS, install them with
`brew install caddy openssl postgresql@18`.
CI tests with production's Caddy release instead; see
[CI Caddy](development-workflow.md#ci-caddy).
To run several checkouts at once, give each its own database and development
port as described in [several checkouts at once](#several-checkouts-at-once).
QMD search is described in [knowledge search](foundation/knowledge-search.md).

Select the latest Node LTS release in your shell before running `bin/setup` or
application commands. Use its bundled npm or a newer compatible npm that
supports [`devEngines`](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#devengines).
The package policy rejects Node versions below 24 before installation or script
execution. `bin/check --full` also checks Node before running behavior tests.
Fast and document-only checks do not need Node. See the
[runtime decision](development-workflow.md#node-runtime) for upgrade policy.

`bin/check --full` stops before any application check under a Python older
than 3.12, such as macOS's own `/usr/bin/python3`; select the latest Python 3
release as `python3`, such as Homebrew's `python`. See
[checks](development-workflow.md#checks).

PostgreSQL runs natively from Homebrew's `postgresql@18` as a login service on
port 5439, not in Docker; see the
[local PostgreSQL decision](development-workflow.md#local-postgresql).
Set its port, its time zone to UTC, and `max_locks_per_transaction` to 256,
start it as a login service, and create the local role and database once.
Tests compare dates in UTC, as CI's server does, and the role is a superuser,
as in CI, so tests can create and reset their databases. The larger lock
table lets several checkouts run tests at once; see the
[lock table decision](development-workflow.md#local-postgresql-lock-table).

```sh
sed -i '' -e 's/^#port = 5432/port = 5439/' -e "s/^timezone = .*/timezone = 'UTC'/" \
  -e 's/^#max_locks_per_transaction = 64/max_locks_per_transaction = 256/' \
  "$(brew --prefix)/var/postgresql@18/postgresql.conf"
# Start postgresql@18 as a login service, then:
psql -h 127.0.0.1 -p 5439 -d postgres -c "CREATE ROLE screenr LOGIN SUPERUSER PASSWORD 'screenr-local-only'"
createdb -h 127.0.0.1 -p 5439 -U screenr screenr
```

To raise the setting on a server that is already running, where
`SHOW max_locks_per_transaction` reports less than 256, run the following,
then restart the login service when no checkout is running tests; the
setting takes effect only at a restart:

```sh
psql -h 127.0.0.1 -p 5439 -U screenr -d postgres -c "ALTER SYSTEM SET max_locks_per_transaction = 256"
```

Then set up the checkout:

```sh
bin/setup
cp .env.example .env
chmod 600 .env
openssl rand -base64 32
```

`bin/setup` runs `bin/setup-application`, which runs `npm ci` unless
`node_modules` already holds the packages that `package-lock.json` names, then
installs Playwright's Chromium for browser tests. Git runs it in each new
worktree too, and `bin/prep-worktree` reruns it; see
[setup](development-workflow.md#setup).

Put the generated random value in `BETTER_AUTH_SECRET` in `.env`. Keep that
file private. Set `TMDB_READ_TOKEN` to the API Read Access Token from TMDB's
account API settings. `EMAIL_TRANSPORT=file` captures development codes
locally and sends no email. Keep the tracked `.env.example` complete when
adding or renaming configuration: include placeholders for authentication,
Google, TMDB, Resend, Sentry, and backup settings, with no real secrets. Leave
`SENTRY_DSN` empty locally. Backup placeholders are optional for local
development; the VPS backup jobs use the separate file described in
[deployment](deployment.md#encrypted-backups-and-restore-check).
Then run:

```sh
npm run db:migrate
npm run bootstrap
npm run dev
```

Open the invitation URL printed by `bootstrap`. It permits one completed
signup and expires after 30 days. It has no inviter and does not create a
friendship. Keep the link private. Repeat bootstrap only when another
administrative invitation is needed; members can create ordinary invitations
in the app.

The invitation page shows active links with copy and share controls. Links
remain available after reload; revoked, expired, and fully used invitations
disappear on the next refresh. Their database records remain intact.

Shared invitation URLs redirect to the login page, which provides a generic
Screenr title, description, and public PNG through Open Graph and Twitter card
metadata. Preview clients can read these tags in the initial HTML without
JavaScript or cookies. In production, the image URL uses `BETTER_AUTH_URL`.
The preview does not include invitation tokens or member details. Fetching a
preview does not consume an invitation. This follows Apple's
[Messages preview guidance](https://developer.apple.com/documentation/technotes/tn3156-create-rich-previews-for-messages),
including support for server redirects. After deployment, share a fresh invite
in Messages to check its presentation; an existing message may retain an older
preview.

Migration `004-invitation-links.sql` adds an optional second token hash. Old
invitations stored only a one-way hash, so their original URLs cannot be
recovered. When the creator views an active old invitation, Screenr adds a
stable share URL for that same invitation. Both URLs use the same signup limit,
expiry, and revocation state; previously shared URLs and pending signups keep
working. New invitations use their original URL in the list.

Share tokens use HMAC-SHA-256 with `BETTER_AUTH_SECRET` and an
invitation-specific input. The database stores hashes, not reusable tokens.
Keep this secret stable across releases. Rotating it changes the displayed
URLs on the next invitation-page refresh and replaces any previous secondary
URL; the original creation URLs retain their normal lifetime. No additional
secret or manual backfill is required.

After requesting an email code in the browser, read it with:

```sh
npm run dev:code -- you@example.test
```

Complete the display name and username. Create another invitation from
**Invite friends** on the Friends page, and open it in a separate browser
profile for a second member. Completing signup automatically makes the new
member and inviter accepted friends. Find a movie or show, recommend it, and
open its conversation from the other member's feed.
Save it as Want to watch and post a reply inline. The title page, friends
feed, and profile show the same item and its replies. Recommend and Want to
watch each have a separate discussion.

The code capture files are private, ignored files under `.cache/mail`.
Production explicitly rejects this transport. Restart Next after changing
provider credentials. The local catalog needs a real TMDB token; automated
tests use a fictional catalog served only on loopback.

### Several checkouts at once

Checkouts that run the app at the same time each need their own development
database and development port. Test commands derive their own databases, and
the browser harness its ports, from the checkout path; see
[checkout test databases](testing.md#checkout-test-databases).

Checkouts share the local PostgreSQL server. `npm run db:migrate` does not
create databases, so create one for each additional checkout:

```sh
createdb -h 127.0.0.1 -p 5439 -U screenr screenr_feature
```

In the additional checkout, set `DATABASE_URL` in `.env` to
`postgresql://screenr:screenr-local-only@127.0.0.1:5439/screenr_feature`.
Test commands do not read `.env`.

The development server uses port 3000 unless you pass another one. Match it
in that checkout's `BETTER_AUTH_URL`, such as `http://localhost:3001`, and
open that URL:

```sh
npm run dev -- --port 3001
```

Sign-in and member actions reject requests from any other origin, and
bootstrap and invitation links use `BETTER_AUTH_URL`. The registered local
Google callback uses port 3000, so use email codes on other ports, or leave
the Google credentials empty to hide Google sign-in. Each checkout captures
codes in its own `.cache/mail`; run `npm run dev:code` in that checkout.

### Email worker

Production runs `scripts/worker.ts` as `screenr-worker.service`. It sends
queued sign-in codes and grouped activity emails through Resend and retries
failed sends. About once a minute it also deletes expired jobs and
[sessions](data-and-access.md#native-client-sessions),
[usage telemetry](usage-telemetry.md#retention-and-tests) older than 12
months, [notifications](notifications.md#notification-retention--2026-11-01)
more than a year old that are read or hidden from their recipient, and
[unused catalog data](title-catalog.md#catalog-retention). At most once an
hour, it also erases
[accounts that never finished setup](data-and-access.md#unfinished-signups)
once they are 30 days old and, with `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` set,
[checks that Google accepts the web client](deployment.md#google-client-check).
`src/server/worker-pass.ts` lists these cleanup steps. Each runs on its own:
one that fails logs `worker cleanup failed` and the rest still run
([worker outages](deployment.md#worker-outages)). An exception that nothing
catches ends the worker after it logs `worker crashed` and sends that line to
Sentry; systemd restarts it, and the
[crash check](deployment.md#crash-check) emails the owner.
Local development does not need it.
With `EMAIL_TRANSPORT=file`, Next writes sign-in codes directly to
`.cache/mail` without queueing them, and `npm run worker` refuses to start
unless `EMAIL_TRANSPORT=resend`, `RESEND_API_KEY`, and `EMAIL_FROM` are set.

Locally, the activity email setting and [notifications](notifications.md)
work, but no activity email is sent. `tests/app/email.test.ts` and
`tests/app/notification-email.test.ts` cover worker delivery with the Resend
request replaced. A local worker with the real Resend key would send real
email and use the shared Resend free allowance. Switching Next to the
`resend` transport also queues codes for the worker, so `npm run dev:code`
no longer finds them.

The worker also sends [iPhone push notifications](notifications.md#push-delivery)
to APNs when `APPLE_TEAM_ID`, `APNS_KEY_ID`, and `APNS_PRIVATE_KEY` are set.
Leave them empty locally: the worker then prints `push delivery off` and
sends no pushes. `tests/app/push-delivery.test.ts` covers delivery against
fake APNs servers on loopback.

It also sends the owner's alerts about members'
[reports](data-and-access.md#content-reports): the email, whatever
`EMAIL_TRANSPORT` is, since Next always queues it for the worker, and the
Pushover alert when `PUSHOVER_API_KEY` and `PUSHOVER_USER_KEY` are set.
Leave those empty locally: the worker then prints `pushover delivery off`.
Locally, set `SCREENR_OWNER_EMAIL` to your own account's address to open
`/reports`, since `bin/reports` reaches only production; without a worker, its alert emails stay unsent in `email_job`
until a worker runs, which deletes them once they expire after a day.
`tests/app/reports.test.ts` covers both alerts with Resend and Pushover
replaced.

### Production build

There is no `npm start` script. `next start` does not support the
`standalone` output set in `next.config.ts`: Next warns and points to the
generated `server.js` instead. Production, release packaging, and
`npm run test:browser` all run that server. To run it locally, use the port in
`BETTER_AUTH_URL`:

```sh
npm run build
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
PORT=3000 HOSTNAME=127.0.0.1 node .next/standalone/server.js
```

The standalone output omits `public/` and `.next/static/`, so copy them after
each build. Without `HOSTNAME`, the server listens on every interface. It runs
in production mode from `.next/standalone` and reads the copy of `.env` that
the build placed there; rebuild after changing `.env`, or set variables in the
shell, which take precedence. Production mode rejects the file transport, so
email-code sign-in reports success but writes no code. Use this server to
inspect the production artifact. `npm run test:browser` exercises sign-in and
the complete app against the same artifact with local fixtures. Do not build
in a checkout while its browser suite owns `.next/`.

## Provider configuration

Use Google Cloud project `screenr-69420` for Screenr's Google sign-in
credentials. The user created this dedicated project on 2026-09-06 to keep
Screenr's sign-in configuration separate from other projects. Hosting remains
on the shared VPS.

Google's OAuth client must be a **Web application**. Configure these exact
authorized redirect URIs for the environments used:

```text
http://localhost:3000/api/auth/callback/google
https://screenr.club/api/auth/callback/google
```

For production, set `BETTER_AUTH_URL=https://screenr.club` in the private
server environment. The old `https://screenr.jubishop.com/api/auth/callback/google`
registration stays in place but is unused: the old host
[redirects](deployment.md#old-hostname-redirect) before requests reach Screenr.
Google's callback must match the registered URL exactly; see its
[redirect URI requirements](https://developers.google.com/identity/protocols/oauth2/web-server#creatingcred).

Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the server. Google sign-in
appears when configured. An account created through Google can later use an
email code. An account created through email must sign in first and select
**Connect Google** in Account. Linking requires a verified matching email and
an existing Screenr session; a matching provider email alone cannot attach
an identity. Verify Google's consent flow with the actual OAuth client in each
deployed environment. Automated tests replace Google's external identity
response while retaining the real auth library, hooks, sessions and database.
Account shows **Google connected** after signup or linking. A connected account
can also sign in with an email code. Connection failures and canceled consent
show a message that remains visible while the account page refreshes. The
page then drops the `?error=` that reported it from the address, so a reload
omits it ([issue #362](https://github.com/jubishop/screenr/issues/362)).

For production email, use `EMAIL_TRANSPORT=resend`, the existing sending-only
`RESEND_API_KEY`, and an `EMAIL_FROM` address under a verified Resend domain.
The sending-only key can send mail but cannot list or configure domains.
Do not replace a working key because a management endpoint rejects its scope.
The existing account accepted a provider test message from
`Screenr <screenr@jubishop.com>` on 2026-09-05. Screenr keeps that verified
sender on `screenr.club`; the website domain does not require a matching sender
domain or new sender DNS. Verify actual inbox delivery before opening signup.
No paid-plan upgrade is part of this deployment.

The email worker stores encrypted, expiring jobs in PostgreSQL. Failed sends
retry with backoff and the same Resend idempotency key until the job expires.
Each send holds its job for a minute and runs with no database connection or
lock held; a send whose result could not be recorded, as when the worker stops
abruptly, is retried once that minute ends.
Resend 4xx replies other than 408, 409, and 429 expire the job at once, since
a retry cannot fix invalid input, a missing or revoked key, or an unverified
sender. The worker [logs](deployment.md#failure-logs) every failed send.
Requesting a new code replaces an older pending retry or rejected code for
that address and verification type, with a new key. Successful sends clear
their payload. Expired jobs are discarded. Unknown addresses without a valid
invite do not queue email.

Screenr applies the
[login-code limits](product-brief.md#sign-in-methods--2026-09-05) over rolling
windows: 3 requests per address in 15 minutes, 5 per address in a day, and 40
code emails across Screenr in a day. The per-address limits count every
request, including those that send nothing, so a limited response does not
reveal membership. Requests that send nothing do not use the Screenr-wide
allowance.

The 40 a day split into two budgets, so that someone holding an invitation,
who alone can have codes sent to new addresses, cannot use up members' codes
([issue #575](https://github.com/jubishop/screenr/issues/575)):

| Budget | Code emails a day | Draws on it |
| --- | --- | --- |
| Members | 30 | A code sent to a member, who has finished setup and is not suspended |
| New addresses | 10 | A code sent to any other address: one with no account, which gets a code only with a valid invitation, one whose account has not finished setup, or a [suspended](data-and-access.md#member-suspension) member's |
| Each IP | 3 of the new addresses' 10 | A code to a new address, counted for the client IP that requested it |

- **Members' budget used up:** every code request is refused with the limit
  message, whatever its address, so the answer does not reveal membership.
  New addresses get no codes either until it frees up.
- **New addresses' or an IP's budget used up:** the request answers with the
  usual success and sends nothing, as an uninvited request does, because
  refusing only new addresses would reveal which addresses are members'.
  Members still get their codes. A person joining can continue with Google
  or Apple.
- **IP:** the client IP is the one Better Auth's limit reads, which Caddy
  forwards. Members' codes have no IP budget, since mobile carriers put many
  members behind one IP.

The figures are the constants in `codeLimits` in `src/server/auth.ts`; a
larger Resend plan only means raising them. Each request the members' or the
new addresses' budget refuses is [logged](deployment.md#failure-logs) as
`code email cap reached` with its `budget`, since a used-up budget blocks
email-code sign-in for every member or for everyone joining. A used-up IP
budget is not logged. Because each address accepts 5 codes a day, using up
the members' budget takes requests for six members' addresses
([issue #608](https://github.com/jubishop/screenr/issues/608)).

Better Auth separately
allows 3 code requests per IP each minute and five attempts per code. A limited request leaves the last delivered code
usable, and the sign-in page shows "Too many codes requested. Try again later,
or continue with Google." Migration `011-login-code-limits.sql` stores hashed
recipients for a day, and `041-login-code-budgets.sql` adds the hashed client
IP of each code sent to a new address. Because Screenr has no passwords, it sends no
password-reset codes, and Better Auth's password routes, such as
`/api/auth/email-otp/reset-password`, return 404. So does
`/api/auth/email-otp/check-verification-otp`, which Screenr never calls: it
checks a code without consuming it, and concurrent guesses evade the
five-attempt limit. The shared Resend free allowance can still be exhausted
by other applications; inspect Resend delivery activity if codes do not
arrive.

## iPhone app accounts and keys

[Issue #221](https://github.com/jubishop/screenr/issues/221) set up these
records for the [iPhone app](ios-app.md). Key IDs, the team ID, client IDs,
and DSNs identify records and are not secret. Never put a private key or
token in the repository, an issue, a PR, or a log. `.env.example` lists the
server settings with empty values, and [deployment](deployment.md#provisioning)
lists the production settings with the issues that read them.

### Apple Developer

Every record belongs to Apple developer team `34TKMKM889`.

| Record | Purpose | Storage |
| --- | --- | --- |
| App ID `com.artisanalsoftware.Screenr` | The Release app, and the primary App ID for Sign in with Apple | Apple Developer account |
| App ID `com.artisanalsoftware.Screenr.dev` | The Dev variant; its Sign in with Apple is grouped with the primary | Apple Developer account |
| App ID `com.artisanalsoftware.Screenr.Share` | The Release app's [share extension](../ios/README.md#share-extension), with only the App Groups capability | Apple Developer account |
| App ID `com.artisanalsoftware.Screenr.NotificationService` | The Release app's [notification extension](../ios/README.md#push-content), with only the App Groups capability | Apple Developer account |
| App group `group.com.artisanalsoftware.Screenr` | Storage and Keychain items shared by the app and its extensions | Apple Developer account |
| APNs key "Screenr APNs", key ID `YP5RTHDXQR` | Signs the worker's push requests ([#240](https://github.com/jubishop/screenr/issues/240)) | [Key files](#apple-key-files) and `APNS_PRIVATE_KEY` |
| Sign in with Apple key "Screenr Sign in with Apple", key ID `738SADC362` | Signs the client secret for Apple's token and revoke endpoints ([#215](https://github.com/jubishop/screenr/issues/215)) | [Key files](#apple-key-files) and `APPLE_PRIVATE_KEY` |
| Private email relay source `screenr@jubishop.com` | Lets Hide My Email addresses receive sign-in codes and activity email | Apple Developer account |

Both app App IDs have the App Groups, Associated Domains, Push Notifications,
Sign in with Apple, and Communication Notifications capabilities, and the
Release app's also has Declared Age Range, for the
[age check](../ios/README.md#age-check). The App Store Connect API key can't
enable that one: on 2026-11-09 the API's `bundleIdCapabilities` refused
`DECLARED_AGE_RANGE` as a capability type, though it lists the capability
once enabled. An archive signed through the Mac's Xcode account enabled it,
and an archive signed with the key then signed the entitlement; neither was
exported or uploaded. Screenr Dev runs only in the Simulator, so its App ID
lacks it. Keychain
sharing is not an App ID capability; the app group doubles as the Keychain
access group. Automatic signing registers an extension's App ID when the
extension is added. On 2026-10-14 the App Store Connect API key's archive
failed with "Authentication failed" while registering the share extension's,
and an archive signed through the Mac's Xcode account registered it, with
the app group; the key's archive has signed it since. On 2026-10-25 an
archive signed through the Xcode account registered the notification
extension's the same way, and the key's archive then signed it. Neither
archive was uploaded. The app's Communication Notifications entitlement
needed no change in the account, since its App ID already had the
capability. The APNs key is team
scoped and works with both the sandbox and production APNs.

Apple's relay delivers mail only from registered sources. The registered
`screenr@jubishop.com` passes SPF. Register a new sender before changing
`EMAIL_FROM`, or relay addresses stop receiving Screenr's email.

**Sign in with Apple settings:** the server offers
[native Apple sign-in](data-and-access.md#native-sign-in) when `app.env` sets
all three of these. Without them, as in development and CI, the app starts
and Apple sign-in returns 404; activation does not require them.

| Setting | Value |
| --- | --- |
| `APPLE_TEAM_ID` | `34TKMKM889` |
| `APPLE_KEY_ID` | `738SADC362`, the Sign in with Apple key |
| `APPLE_PRIVATE_KEY` | That key in the [single-line form](#apple-key-files) |

The server accepts ID tokens for both App IDs. For each code exchange and
revocation, it signs a five-minute client secret naming the app's bundle ID,
so no secret needs renewal. Each account's newest refresh token is stored
encrypted for account deletion to revoke. Better Auth's token routes,
`/api/auth/refresh-token`, `/api/auth/get-access-token`, and
`/api/auth/account-info`, return 404: Screenr calls none of them, and the
refresh route would post the stored token to Apple's token endpoint without a
client secret. Changing `BETTER_AUTH_SECRET` makes
the stored tokens unreadable, like queued email, until each member's next
Apple sign-in stores a new one; deleting an account meanwhile skips its
unreadable token. Apple sign-in has no web button, return URL,
or domain to register.

Never remove these settings while any account holds an Apple token. Account
deletion needs them to revoke the token, as Apple requires, so without them
it refuses to delete those accounts and logs `apple settings missing`
([account deletion](data-and-access.md#account-deletion)). This counts the
accounts that hold one:

```sh
runuser -u screenr-db -- psql -h /run/screenr-db -p 5439 -d screenr -c "SELECT count(*) FROM account WHERE \"providerId\"='apple' AND \"refreshToken\" IS NOT NULL"
```

### Apple key files

Apple allows each `.p8` key to be downloaded only once. The original files
have the same off-server copies as the
[production secrets](restore-and-patching.md#production-secrets):

- **Mac:** `~/.config/screenr/keys/AuthKey_<key ID>.p8`.
- **Home repository:** the owner's private home repository tracks those
  files, so its GitHub remote holds a second copy.

`app.env` stores each key on one line: the base64 body of the `.p8` file,
without its PEM header, footer, or line breaks. That is the key's PKCS#8 DER
in base64.

### App Store Connect

| Record | Purpose | Storage |
| --- | --- | --- |
| App "Screenr", Apple ID `6822501070`, SKU `screenr-ios` | The app record for TestFlight and the App Store, where 1.0 was released on 2026-12-17 ([#564](https://github.com/jubishop/screenr/issues/564)) | App Store Connect |
| TestFlight internal group "Screenr team" | Internal testing; the owner is a member, and it has access to every build | App Store Connect |
| TestFlight external group "Public testers" | External testing through a public link ([#250](https://github.com/jubishop/screenr/issues/250)) and by email ([#562](https://github.com/jubishop/screenr/issues/562)) | App Store Connect |
| API key "Agents", key ID `A9CMX47R79`, Admin role | Signing, upload, distribution, and App Store submission by the release commands ([#246](https://github.com/jubishop/screenr/issues/246)), and the [App Store listing](#app-store-listing) upload | The owner's Mac |

Releases reuse the team's existing "Agents" key, which PodHaven also uses.
Its `.p8` file stays on the owner's Mac at the path in `ASC_KEY_PATH`, and
the owner's shell exports `ASC_KEY_ID` and `ASC_ISSUER_ID`.
[TestFlight releases](development-workflow.md#testflight-releases) add each
build to "Public testers". `bin/testflight --add-tester EMAIL`,
`--remove-tester EMAIL`, and `--testers` add, remove, and list the group's
testers by email through the same key
([testers by email](development-workflow.md#testers-by-email)).

**Public link:** "Public testers" has had its public link on since
2026-11-04, after build 1.0 (2) passed Beta App Review
([#250](https://github.com/jubishop/screenr/issues/250)). The App Store
release turned it off briefly on 2026-12-17, and the owner had it turned back
on the same day
([TestFlight beside the App Store](ios-app.md#app-store-listing--2026-11-09)).
The link itself stays out of the repository. In App Store Connect, open
Screenr's TestFlight tab and select "Public testers" under External Testing;
the group's page shows the link. The API returns it as the `publicLink`
attribute of `GET /v1/betaGroups/34f3f27c-157a-4567-add5-5e34c2a03843` and
switches it with `publicLinkEnabled`. Apple caches the link's page for about
ten minutes, so a change shows there only after that. The link has no tester
limit of its own, and anyone who installs from it still needs an invitation
to join Screenr.

**Install link for invitations:** production's `SCREENR_IPHONE_INSTALL_URL`
in `app.env` holds the App Store listing,
`https://apps.apple.com/app/id6822501070`, so an invitation link opened on an
iPhone without Screenr goes straight to the App Store
([invitation pickup](data-and-access.md#invitation-pickup)). It held
TestFlight's public link from 2026-11-08
([#540](https://github.com/jubishop/screenr/issues/540)) until 2026-12-17.
Like any `app.env` change, update its
[off-server copies](restore-and-patching.md#production-secrets).

### Google

The iOS OAuth client "Screenr iOS" is in Google Cloud project
`screenr-69420`, beside the [web client](#provider-configuration). An iOS
client has no secret, and its client ID is public:

```text
1083033132977-i7pofqgq76lrnahd4l5q6bht51uhtc3o.apps.googleusercontent.com
```

The app requests Google ID tokens with it, and the server accepts it as their
audience through `GOOGLE_IOS_CLIENT_ID`
([#216](https://github.com/jubishop/screenr/issues/216)). With that setting,
the server accepts ID tokens issued to either the iOS or the
[web client](#provider-configuration), so
[native Google sign-in](data-and-access.md#native-sign-in) needs no Google
SDK or client secret in the app. The app redeems Google's authorization code
itself with PKCE, so the server registers no redirect URI for it. The setting
is optional: without it, tokens issued to the iOS client fail and web sign-in
is unchanged. The app's `ios/Config/Base.xcconfig` holds the same client ID
for both variants, and `ios/Screenr/Info.plist` registers its reversed form,
`com.googleusercontent.apps.<client>`, as the redirect scheme.

**Publishing status:** with the owner's approval, the project's Google Auth
Platform app was published on 2026-10-13. It is "In production" with the
External user type, and its branding links `https://screenr.club` and
`https://screenr.club/privacy`. Any Google account can therefore sign in,
subject to Screenr's invite-only rules. Screenr requests only basic scopes,
so the app needed no Google verification. Uploading a logo would require
verification.

### Sentry

Both projects are in Sentry organization `artisanal-software`, with IP
address scrubbing and data scrubbing enabled.

| Record | Purpose | Storage |
| --- | --- | --- |
| Project `screenr-ios` (Apple iOS) | App crashes, errors, performance, and feedback ([#222](https://github.com/jubishop/screenr/issues/222)) | DSN compiled into Release builds |
| Project `screenr-server` (Node) | Server [failure reports](deployment.md#failure-reports-in-sentry) ([#223](https://github.com/jubishop/screenr/issues/223)) | DSN in production `SENTRY_DSN` |
| The owner's Sentry user token | Uploads debug files and names commits in the [release commands](development-workflow.md#testflight-releases) ([#222](https://github.com/jubishop/screenr/issues/222)), and reads and closes issues in [triage](development-workflow.md#sentry-triage) | The `sentry` CLI's sign-in on the owner's Mac |
| Read-only personal token `screenr GitHub Sentry intake (read-only)`, with `event:read`, `project:read`, and `org:read` | The [daily Sentry intake](development-workflow.md#daily-sentry-intake) of feedback and errors ([#249](https://github.com/jubishop/screenr/issues/249), [#569](https://github.com/jubishop/screenr/issues/569), [#603](https://github.com/jubishop/screenr/issues/603)) | Secret `SENTRY_AUTH_TOKEN` in the GitHub `sentry` environment, which accepts only `main` |

The `screenr-ios` DSN is public, because the Release app contains it:

```text
https://7835b8d6ce485bae558bdc65d7f373ee@o4508469263663104.ingest.us.sentry.io/4512251383513088
```

**Safe fields:** Sentry's default scrubbing filters any value that holds a word
such as `auth`, which hid the code of a failed Sign in with Apple, whose domain
starts with `com.apple.AuthenticationServices`. So since 2026-12-23 the
`screenr-ios` project's safe fields exempt three values that can't hold a
secret or member content
([#1012](https://github.com/jubishop/screenr/issues/1012)):

| Safe field | What the app writes there |
| --- | --- |
| `$log.attributes.error` | `LogField`'s error domain and code, or a fixed name |
| `$breadcrumb.data.route`, `$breadcrumb.data.url` | The route patterns `SentryPrivacy` reduces every URL to |

- **Scope:** each names one place, since a bare name such as `error` would
  exempt that field everywhere in the project. Sentry's
  [safe fields](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/)
  take such selectors, though its documentation doesn't list `$log`. Test
  data sent that day read back as intended: these three values unfiltered,
  and the same values elsewhere, and a password beside them, `[Filtered]`.
- **Adding one:** a safe field skips all of the default scrubbing, IP
  addresses and card numbers included, so add only a place whose code keeps
  secrets and content out. A write replaces the whole list, so read it first
  and send every entry, then allow five minutes for it to take effect:

  ```sh
  sentry api projects/artisanal-software/screenr-ios/ --json | jq .body.safeFields
  sentry api projects/artisanal-software/screenr-ios/ -X PUT --silent \
    -d '{"safeFields": ["$log.attributes.error", "$breadcrumb.data.route", "$breadcrumb.data.url"]}'
  ```

A log line's `route` needs no safe field, since Sentry's default scrubbing
leaves that attribute alone. Values stored before the change stay filtered.

## Demo circle for Apple review

Apple's Beta App Review signs in to a closed demo circle, under the
[demo circle decision](ios-app.md#isolated-demo-circle-for-apple-review--2026-10-13)
([issue #247](https://github.com/jubishop/screenr/issues/247)).
`npm run seed:review` runs `scripts/seed-review.ts`, which reads `.env` when
present. Production runs it with the
[one-off command](deployment.md#build-and-activate-a-release) in the
deployment guide. It creates:

- **The reviewer:** `review@screenr.club`, username `demo_reviewer`, without
  a [terms agreement](data-and-access.md#terms-agreement), so App Review
  meets the agreement at its first sign-in.
- **Three demo friends:** `demo_maya`, `demo_theo`, and `demo_priya`, who
  have agreed. Their addresses use the reserved `demo.screenr.invalid`
  domain, which can never receive email.
- **Activity:** everyone in the circle is an accepted friend of everyone else
  and of no one outside it. The friends recommend and review real TMDB
  titles, mark watch statuses, keep a top 10, and talk in a conversation. The
  reviewer has one Want to watch with a friend's reply, which shows as a
  notification.
- **The demo invitation:** Maya's link, good for 12 signups over 90 days,
  which the [App Store review notes](#app-store-listing) give so a reviewer
  can try Sign in with Apple on a new account. That account joins the circle
  as Maya's friend. The invitation's ID is fixed, so every run issues the
  same link afresh, and notes uploaded before a reset still work.

The command first resolves the titles through the catalog, so it needs
`TMDB_READ_TOKEN`; a catalog failure changes nothing. It refuses, also
changing nothing, when a seeded address or username belongs to an account
outside the circle.

**Reset.** Every run replaces the circle. It deletes each demo account,
including anyone who joined through a demo invitation, with everything they
made, their sessions, and their notifications, through the same erasure as
[account deletion](data-and-access.md#account-deletion). It then seeds a
fresh circle in new accounts. A signed-in reviewer is signed out. The
accounts and friendships commit together; the activity follows through the
same services, so if a run fails partway, run it again.

**Sign-in code.** `REVIEW_SIGN_IN_CODE` holds the reviewer's fixed six-digit
code. Set it only in the production environment, and put the code in App
Store Connect's review notes, never in an issue, PR, or log. Screenr prints
it only to a pipe: the [App Store listing upload](#app-store-listing) reads it
over SSH from `scripts/review-details.ts`, which refuses to print to a
terminal. One way to generate a code:

```sh
node -e 'console.log(String(require("node:crypto").randomInt(1e6)).padStart(6, "0"))'
```

When the reviewer requests a code, Screenr stores this one, hashed, instead
of a random code. It then works like any other code: only after a request,
for 10 minutes, and for five attempts, under every
[login-code limit](#provider-configuration). Only `review@screenr.club` and
only sign-in codes use it. Without a six-digit value, the reviewer gets an
ordinary random code that is never sent, so nobody can sign in to the circle,
and the command prints a reminder. The web service reads the variable when it
starts, so restart `screenr-web` after setting or changing it.

**No email.** Screenr sends no sign-in code to a seeded address. The reviewer
types the code from the review notes, and the demo friends never sign in.
Skipping the send keeps the code out of mailboxes, spends none of the shared
Resend allowance, and avoids bounces from addresses that cannot receive mail.
These requests still count toward the per-address limits.

**Isolation.** Migration `028-demo-circle.sql` marks demo profiles with
`profile.demo`, and `screenr_blocked`, with `screenr_hidden` for feed reads,
treats a demo profile and a real one as blocked in both directions. Neither
can open the other's profile or send a friend request, and neither appears in
the other's friend lists, People you
may know, feeds, title suggestions, Friends recommend, comments,
notifications, or photos, even across a friendship. Someone who joins through
a demo member's invitation joins the demo circle. The
[usage report](usage-telemetry.md#owner-report) leaves out demo accounts and
everything they post. `tests/app/review-demo.test.ts` covers the command and
reset, the demo invitation, the fixed code and its limits, isolation, and
`scripts/review-details.ts`.

## App Store listing

The App Store listing lives in the repository, under the
[App Store listing decision](ios-app.md#app-store-listing--2026-11-09)
([issue #563](https://github.com/jubishop/screenr/issues/563)), and
`bin/app-store-listing` uploads it through the App Store Connect API:

- **`app-store/listing.json`:** the name, subtitle, promotional text,
  description, keywords, support, marketing, and privacy policy URLs,
  copyright, categories, content rights declaration, availability, the age
  rating questionnaire's answers, the demo account, and the review notes.
  The notes name `{signInCode}` and `{invitation}`, which the upload fills
  in from production. The owner approves changes to the listing's text in
  their pull request. The command checks the text against App Store
  Connect's limits before it changes anything.
- **`app-store/screenshots/APP_IPHONE_61/`:** the screenshots, in the order
  `listing.json` names them, for iPhone with Dynamic Island (medium
  display), the one iPhone size Apple requires. App Store Connect scales
  them for other iPhones.

**Screenshots.** `AppStoreScreenshotTests` in the UI tests takes them from
the demo circle's fixtures, never a real member's data: the reviewer's feed,
a title page, Maya's profile, and Find a title. Server tests record those
fixtures from the seeded demo circle
([iPhone API fixtures](testing.md#iphone-api-fixtures)). Every
`bin/check-ios` run attaches them to its result bundle in
`.build/xcode/check/` as PNGs without an alpha channel, at the size of its
iPhone 18 Pro Simulator.
[`bin/app-store-prepare`](development-workflow.md#app-store-updates) commits
and pushes the ones that changed before each update. To copy them from the
newest run without the rest of an update:

```sh
bin/app-store-listing --screenshots
```

It replaces only a screenshot that shows something new. Every run's clock
differs, so it ignores the status bar's clock. It also ignores differences of
up to 2 of 255 levels, since a run on 2026-12-22 drew up to 7 pixels 1 level
apart from the listing's screenshots of the same screens. It refuses
screenshots of a size or format App Store Connect would refuse.

**Upload.** The command needs the App Store Connect API key in
`ASC_KEY_PATH`, `ASC_KEY_ID`, and `ASC_ISSUER_ID`, and SSH access to
production as the owner:

```sh
bin/app-store-listing --dry-run
bin/app-store-listing --host root@YOUR_SSH_HOST
```

It goes to the one App Store version that App Store Connect lets you edit,
or the one `--version` names, and changes each part only where it differs,
so a rerun changes nothing and resumes an interrupted one. While every
version is finished, as before an [update](development-workflow.md#app-store-updates),
it creates the one `--version` names, which starts with a copy of the live
version's listing and is released once Apple approves it:

- **The version:** its copyright, its description, keywords, promotional
  text, support URL, and marketing URL, and the screenshots. It keeps a
  finished screenshot whose file the listing still has, uploads the rest,
  deletes the others, and puts them in order.
- **The app:** its name, subtitle, privacy policy URL, primary and secondary
  categories, age rating, and content rights declaration.
- **Availability:** the territories the listing names, the United States,
  and no other, without new territories. App Store Connect's API cannot
  change whether the app joins new territories once availability exists, so
  the command stops and points to Pricing and Availability if that differs.
- **Review information:** the contact from TestFlight's Test Information,
  `review@screenr.club` with the fixed code as the demo account, and the
  notes. It reads `REVIEW_SIGN_IN_CODE` and the
  [demo invitation](#demo-circle-for-apple-review) over SSH by running
  `scripts/review-details.ts` with the release's one-off script runner, and
  stops when the invitation has fewer than 30 days or no signups left, until
  the demo circle is reseeded. Its output names changed fields, never the
  code or the contact.

`--dry-run` reports what would change and sends App Store Connect nothing
but reads; without `--host`, it leaves the review information out. The API
has no setting for the app's availability on Apple silicon Macs and Apple
Vision Pro, which the decision turns off, or for App Privacy, so those are
set on the App Store Connect website
([issue #564](https://github.com/jubishop/screenr/issues/564)).
The [label's record](#app-privacy-label) says what App Privacy declares.
`tests/app/app-store-listing.test.ts` runs the command against a stand-in
for App Store Connect. `scripts/app-store-listing-sync.ts` holds the upload.

### App Privacy label

Apple has no API for the App Privacy label, so `app-store/privacy-label.json`
records it, under the
[update preparation decision](ios-app.md#app-store-update-preparation--2026-12-22):
each data type by Apple's name for it, its purposes, whether App Store
Connect's website has it (`onWebsite`), and the privacy policy's text the
label was last checked against, as its SHA-256. Every type is linked to the
member, and none is used for tracking. The
[App Store page](https://apps.apple.com/us/app/screenr/id6822501070) shows
the live label.

A change to the policy's text fails `tests/app/privacy-label.test.ts` until
its author checks the label again, in the same pull request:

1. Compare what the policy says Screenr collects, and what for, with
   [Apple's data types](https://developer.apple.com/app-store/app-privacy-details/).
2. Add a type or purpose the record lacks, with that type's `onWebsite` set
   to `false`. Most changes need none.
3. Set `policy.sha256` to the value the failed test gives, and
   `policy.checkedOn` to the day.

`bin/app-store-prepare` stops while any type's `onWebsite` is `false`. An
agent then enters it on the website in the owner's signed-in Chrome, as the
[App Store listing decision](ios-app.md#app-store-listing--2026-11-09) says,
publishes the label, and sets `onWebsite` to `true`.
