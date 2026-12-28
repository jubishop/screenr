---
status: current
---

# Shared VPS deployment

Screenr runs on a shared Synteq VPS at `https://screenr.club`, under the
[accepted hosting decision](application-stack.md#initial-hosting-layout--2026-09-05).
It moved there from a Hetzner VPS on December 21, 2026, so dated measurements
on this page from before then describe that server.
Project Starter's [`vps-service` bundle](vps-service/README.md) supplies the
deploy kit, workflow, sandbox, backups, and alerts, as
[decided below](#shared-deploy-kit--2026-12-21), and its page describes them;
this page covers Screenr's settings, its own host files, and the decisions
behind them. The initial deployment at
`screenr.jubishop.com` is recorded in [issue #1](https://github.com/jubishop/screenr/issues/1),
and the move to `screenr.club` in [issue #9](https://github.com/jubishop/screenr/issues/9).
The old hostname now only [redirects](#old-hostname-redirect) to the new one.

## Layout

| Resource | Location or limit |
| --- | --- |
| Releases | `/opt/screenr/releases/<Git revision>` |
| Active release | `/opt/screenr/current` symlink |
| Node runtime | The host's shared `/opt/node/current/bin/node` |
| Web process | `screenr-web.service`, loopback port 3060, 384 MB memory limit |
| Optimized poster cache | `/var/cache/screenr/images`, shared by every release, 512 MiB limit |
| Email and push worker | `screenr-worker.service`, 128 MB memory limit |
| PostgreSQL 18 | `screenr-db.service`, loopback port 5439, 256 MB memory limit |
| Database files | `/var/lib/screenr/postgres`, owned by `screenr-db` |
| Private app settings | `/etc/screenr/app.env`, root-owned mode 0600 |
| Private backup settings | `/etc/screenr/backup.env`, root-owned mode 0600 |
| Backup workspace | `/var/lib/screenr-backup`, mode 0700 |

The settings are in [`.project-starter.json`](../.project-starter.json) under
`bundles.vps-service`, and Screenr's own [host files](#host-files) are in
`ops/host/`.

Do not change the existing applications' Node version, services, ports or data.
Recheck host memory, disk space and service health before installation. The
documented limits protect a small shared host; they are not measured capacity
guarantees. Inspect memory peaks, restart counts, CPU and disk use before
deciding whether more capacity is needed.

### Shared deploy kit — 2026-12-21

**Decision:** Screenr deploys, backs up, and alerts through Project Starter's
`vps-service` bundle, which Groceries already uses, instead of a kit of its
own. The bundle gained the settings Screenr needed first. The owner decided in
[#898](https://github.com/jubishop/screenr/issues/898).

**Why:** Both apps ran nearly the same receiver, activation, backup, and alert
code, so each fix had to be made twice, and one app's could miss it.

**What stays Screenr's:** its settings, its Caddy sites, and its
[host files](#host-files): the PostgreSQL server and updater, the memory
check, and the crash check. The earlier decisions on this page still hold;
where one names a file that the bundle replaced, the bundle does that work.

**Tradeoffs:**

- A change to the shared parts is made in Project Starter, released, and
  synced here before it applies.
- The bundle gives an app one journal namespace, so the worker's and the
  backup jobs' lines moved from the host's main journal to
  [`screenr-web`](#account-deletion-and-backups), and stay 40 days instead
  of 14.

### Host files

[`ops/host/`](../ops/host) holds the units and scripts that only Screenr
has, which the [deploy kit](#deploy-kit) installs with the bundle's, as
[host files](vps-service/README.md#host-files) describes:

- `screenr-db.service` and `postgresql.conf`, the PostgreSQL server;
- `screenr-postgresql-updates` and `update-postgresql.py`, its
  [daily updater](restore-and-patching.md#the-daily-updater);
- `screenr-memory-check` and `check-memory.py`, the
  [daily memory check](#daily-memory-check);
- `screenr-crash-check` and `check-crashes.py`, the
  [crash check](#crash-check);
- `_state.py`, through which those three scripts save their state.

A deployment installs a changed `screenr-db.service` but never restarts the
server: apply it with `systemctl restart screenr-db`, except a new
`ExecStopPost=`, which systemd runs when the current run stops.

PostgreSQL's data directory is in `/var/lib/screenr`, so the settings set
`stateDirectory` to `false`. **Never remove that setting:** systemd would give
the whole tree to `screenr` at the next deployment, and PostgreSQL, which runs
as `screenr-db`, could no longer read its data.

### Worker memory headroom

The worker runs well inside its 128 MiB `MemoryMax`
([#382](https://github.com/jubishop/screenr/issues/382)). On a Mac, the
worker and the esbuild service that `tsx` keeps running measured about
116 MB together, which suggested little headroom. macOS counts more resident
memory than Linux does, and the host's numbers are much lower. Read-only
checks on the host found:

- **2026-11-01, 14:05 PST:** a peak of 55 MiB (43%) since that day's deploy
  at 09:04 PST, and no OOM kill in the journal, which then went back to
  2026-10-19.
- **2026-11-04, 19:24 PST:** the current run, started by that evening's
  deploy at 19:22 PST, had peaked at 52 MiB, with `NRestarts` 0 and zeros
  for `max`, `oom`, and `oom_kill` in its cgroup's `memory.events`. That
  covers only two minutes, so the history comes from the journal, where
  systemd logs a memory peak for each run when it stops. The highest of
  the 58 runs it recorded since 2026-10-24 was 82.4 MiB (64%), for a run
  that ended on 2026-10-25. Every other run, including a 59-hour run that
  ended at that deploy, peaked between 45 and 71 MiB. The journal keeps 14
  days, back to 2026-10-22, and has no OOM kill, `code=killed` line, or
  abnormal exit for the unit; the kernel log has no OOM kill. For
  comparison, `screenr-web` peaked at most at 200 MiB of its 384 MiB limit.

Those logged peaks are lower bounds. Trials on the host on 2026-11-05
([#486](https://github.com/jubishop/screenr/issues/486)) showed that
systemd 255 logs the `MemoryPeak` it last read for the unit, for any
`systemctl show` or `systemctl status`, rather than the run's real peak. A
probe that allocated 96 MiB after its last read logged a 4.2M peak, and a run
that nothing read logged none. The last read of a run that ended at a deploy
was often the previous deployment's checks, seconds after the run started.

Each service now reads its own `MemoryPeak` in `ExecStopPost=` as a run
ends, while the run's cgroup remains, so systemd logs the run's real peak,
after a crash too ([#535](https://github.com/jubishop/screenr/issues/535)).
Peaks logged before that change reached production remain lower bounds. The
[daily memory check](#daily-memory-check) also reads each running service's
`MemoryPeak`, which systemd reads from the service's cgroup at that moment,
so it sees a run's peak before the run ends.

**Decision — 2026-11-01:** change nothing. Keep `MemoryMax=128M` and the
`tsx` start in the worker's settings. Answered from evidence by an
agent in [#382](https://github.com/jubishop/screenr/issues/382) and
confirmed by the 2026-11-04 re-read.

**Why:** the highest peak measured on Linux is under two thirds of the limit,
with no kill on record.

**Revisit when:** a run peaks above 75% of the limit (96 MiB) or the unit has
an OOM kill. Then run the worker from a bundled script, without `tsx`'s
resident esbuild service, rather than raising the limit. The
[daily memory check](#daily-memory-check) emails the owner when either
happens; its journal names the run.

`MemoryPeak` covers only the current run, and each deploy and Node update
restarts the worker. Read the check's findings, and earlier runs' logged
peaks, from the journal:

```sh
systemctl show screenr-worker -p MemoryPeak -p MemoryMax -p NRestarts -p ActiveEnterTimestamp
journalctl -u screenr-memory-check --no-pager
journalctl -u screenr-worker --no-pager | grep 'memory peak'
journalctl --namespace=+screenr-web -u screenr-worker --no-pager | grep -iE 'oom|code=killed|Main process exited'
journalctl _TRANSPORT=kernel --no-pager | grep -i 'out of memory'
```

## Node runtime

Production follows the latest Node LTS release, under the
[runtime decision](development-workflow.md#node-runtime). A host updater, not
Screenr's deployment, manages `/opt/node/current`. Each week it installs a new
LTS release when one is available, restarts `screenr-web` and `screenr-worker`
along with the host's other Node services, and requires the units to be active
and `http://127.0.0.1:3060/api/health` to answer. It rolls back to the previous
runtime when a check fails. Releases and activation do not change the runtime.

## Service sandbox

The web and worker run in the bundle's sandbox
([isolation](vps-service/README.md#isolation)), which started as Screenr's
([issue #118](https://github.com/jubishop/screenr/issues/118)): remote code
execution in the public web server can't list the shared host's other
processes or read other applications' files. Both run as `screenr` with no
capabilities, on a read-only system, with IPv4, IPv6, and local sockets only.
The other applications' paths they can't read come from the host's
hosted-apps list, which vps-infra installs, rather than from each unit
([#930](https://github.com/jubishop/screenr/pull/930) was the last hand edit).

Only the web writes files, and only Next's caches. Next always keeps
optimized TMDB posters and people's photos in `.next/cache/images` and has no
setting to move them, so the web's `cache` setting mounts one directory there
that every release shares, `/var/cache/screenr/images`
([issue #423](https://github.com/jubishop/screenr/issues/423)). The rest of
`.next/cache` belongs to one build and stays in the release, writable through
the `writable` setting.

A deploy or rollback therefore keeps the posters already optimized. Image
cache keys hold only the URL, width, quality, and format, so releases can
share entries. `images.maximumDiskCacheSize` in `next.config.ts` bounds the
shared directory at 512 MiB: at the first image request after each start,
Next reads the entries already there, and it deletes the least recently used
past the limit. Without it, Next would allow half the shared host's free
disk.

`MemoryDenyWriteExecute` stays off because V8's JIT writes executable
memory. In the sandbox, `os.cpus()` returns an empty list and
`os.networkInterfaces()` fails. Next calls the latter at startup when
`HOSTNAME` is unset, so the web's `environment` sets `HOSTNAME=127.0.0.1`.
`tests/test_deploy_settings.py` checks these settings.

`systemd-analyze security` rated both units 8.3 (exposed) before the sandbox
and 1.5 (OK) after, on the host's systemd 255. Network access, visibility of
other users, and the system call groups that Node uses account for the rest.

Before rollout on 2026-10-12, transient units with these settings ran beside
the live services: three releases served pages, sign-in's signed-out session,
and an optimized poster, the worker reached PostgreSQL, Resend, and TMDB, and
probes could not read other applications' files. The shared poster cache passed
the same kind of trial on 2026-11-04. Test a sandbox change that way before
releasing it in Project Starter: pass each `[Service]` setting except
`ExecStart` and the restart settings to `systemd-run` with `-p`, and set
`Environment=PORT=` to a free loopback port for the web. Leave out `[Unit]`,
so a failure starts no alert, and stop the transient units afterwards.

### Release scripts and jobs

Release code also runs outside the two units, and the same sandbox covers it
([issue #306](https://github.com/jubishop/screenr/issues/306)):

- The [deploy kit](#deploy-kit)'s `run-release-script` runs Node in a release
  as `screenr`, with `/etc/screenr/app.env`, in a transient unit with the
  worker's sandbox. Activation runs the configuration check and migrations
  through it. Run every other release script on the host through it too, as
  the runbooks do:

  ```sh
  python3 -I /usr/local/lib/screenr-deploy/run-release-script /opt/screenr/current --import tsx scripts/bootstrap.ts
  ```

- The backup, restore check, stale-backup check, backup storage check,
  memory check, crash check, and failure alert units run kit scripts and
  system programs as `screenr-db`, never release code. They have the sandbox
  too, which leaves them restic and its cache, the database socket, systemd's
  D-Bus API, the journal, and HTTPS to R2 and Resend. Only the memory and
  crash checks join the `systemd-journal` group, without which `screenr-db`
  opens no journal files. Only `screenr-db.service`, the PostgreSQL server
  itself, keeps its own settings, and `screenr-postgresql-updates.service` has
  no sandbox: its apt and dpkg run as root and write system directories, so it
  runs only its kit script and system programs.

Screenr's own job units ask for the sandbox with the line
`# vps-service: sandbox`, so no unit carries a copy. A changed job unit
applies at the job's next start. After deploying one, start the jobs by hand
and read their journals, as under [failure alerts](#failure-alerts).

## Provisioning

Provision a new host in the order the bundle's
[provisioning](vps-service/README.md#provisioning) gives, with the database
first. The [rebuild runbook](restore-and-patching.md#rebuild-on-a-replacement-host)
has the commands. The host needs vps-infra's shared Node runtime at
`/opt/node/current`.

`ops/provision.sh`, copied to the host with `ops/host/`, provisions the
database once: it installs PostgreSQL 18 from the official PostgreSQL Ubuntu
repository and `restic`, without an unused automatically started cluster,
creates the system user `screenr-db`, with no login shell, and starts the
isolated cluster. [Patching](restore-and-patching.md#patching) covers their
updates, including the newer restic that vps-infra installs in
`/usr/local/bin`. It refuses an existing cluster; inspect a partial
installation before resuming it. `bin/install-deploy-kit` then creates the
`screenr` user and its directories, and the first deployment installs and
starts every other unit.

The script initializes only the new Screenr directory with PostgreSQL's
`initdb`, as `screenr-db`, using local peer authentication and host SCRAM
authentication, and appends `ops/host/postgresql.conf` to that cluster's
configuration. Then create the non-superuser login `screenr` with a random
password, and database `screenr` owned by that login. Application connections
use that role and loopback port 5439. Keep the administrative role for local
database administration only.

`screenr-db.service` uses `Type=notify`: PostgreSQL tells systemd when it
accepts connections, so starting or restarting it returns only then, and the
units that require it start afterwards. It has no start timeout, because crash
recovery can outlast systemd's default, and a timeout would restart recovery
from the beginning. Stopping it sends SIGINT, PostgreSQL's fast shutdown, only
to the postmaster (`KillMode=mixed`), which stops its child processes in order
and writes a shutdown checkpoint. systemd kills any process that remains after
two minutes. Units ordered after `network-online.target` also pull it
in with `Wants=`, so systemd starts that target and waits for the network.
Build the app outside the VPS; do not run Next's production build on this host.

Populate `app.env` using `.env.example`. Set production HTTPS and Resend values,
Google credentials, and the TMDB read token. The activation command checks all
required values without printing them. The provider setup and callback URLs
are in [Running Screenr](running-screenr.md#provider-configuration).

The iPhone app and later features add these `app.env` settings. Each takes
effect once the issue in its row ships;
[iPhone app accounts and keys](running-screenr.md#iphone-app-accounts-and-keys)
describes the records behind them.

| Setting | Purpose | Read by |
| --- | --- | --- |
| `SENTRY_DSN` | DSN of the `screenr-server` Sentry project, for [failure reports](#failure-reports-in-sentry). Optional: without it, failures are only logged | [#223](https://github.com/jubishop/screenr/issues/223) |
| `APPLE_TEAM_ID` | Apple developer team ID, the issuer of tokens signed with either Apple key | [#215](https://github.com/jubishop/screenr/issues/215), [#240](https://github.com/jubishop/screenr/issues/240) |
| `APPLE_KEY_ID` | Key ID of the Sign in with Apple key | [#215](https://github.com/jubishop/screenr/issues/215) |
| `APPLE_PRIVATE_KEY` | Sign in with Apple key, which signs the client secret for Apple's token and revoke endpoints | [#215](https://github.com/jubishop/screenr/issues/215) |
| `APNS_KEY_ID` | Key ID of the APNs auth key | [#240](https://github.com/jubishop/screenr/issues/240) |
| `APNS_PRIVATE_KEY` | APNs auth key, which signs the provider tokens for push requests | [#240](https://github.com/jubishop/screenr/issues/240) |
| `GOOGLE_IOS_CLIENT_ID` | iOS OAuth client ID, accepted as the audience of the app's Google ID tokens | [#216](https://github.com/jubishop/screenr/issues/216) |
| `REVIEW_SIGN_IN_CODE` | Fixed six-digit sign-in code for the [demo circle](running-screenr.md#demo-circle-for-apple-review)'s reviewer, given in App Store Connect's review notes | [#247](https://github.com/jubishop/screenr/issues/247) |
| `SCREENR_IPHONE_INSTALL_URL` | Optional https link where an iPhone installs the app: the App Store listing since 2026-12-17, and TestFlight's public link before ([install link](running-screenr.md#app-store-connect)). Invitation links opened on an iPhone without a session go there after saving the invitation; without it they open the web's sign-in. Activation rejects a value that is not an https URL | [#539](https://github.com/jubishop/screenr/issues/539), [#540](https://github.com/jubishop/screenr/issues/540) |
| `SCREENR_OWNER_EMAIL` | Optional email address of the account that reviews members' [reports](data-and-access.md#content-reports), at `/reports` or with [`bin/reports`](data-and-access.md#the-reports-command), where it can also [suspend members](data-and-access.md#member-suspension), and receives an email for each new one. Without it no one can review reports. Activation rejects a value that is not an email address | [#555](https://github.com/jubishop/screenr/issues/555) |
| `PUSHOVER_API_KEY` | Optional token of the Pushover application the owner's alerts share through the Mac's `~/.env`, for a Pushover alert about each new report. Set it with `PUSHOVER_USER_KEY` or not at all; activation rejects one without the other. Change it only in `~/.env`, which vps-infra's [alert settings sync](https://github.com/jubishop/vps-infra/blob/main/docs/alert-env-sync.md) copies here and into the [working copy](#encrypted-backups-and-restore-check), then restarts `screenr-web` and `screenr-worker` | [#555](https://github.com/jubishop/screenr/issues/555) |
| `PUSHOVER_USER_KEY` | Optional Pushover user key of the owner, who receives the alerts. Change it only in `~/.env`, which the sync copies as it does `PUSHOVER_API_KEY` | [#555](https://github.com/jubishop/screenr/issues/555) |
| `SCREENR_IOS_MINIMUM_BUILD` | Optional lowest app build served; older builds get HTTP 426. Raise it only when a breaking payload change needs it, or when the owner chooses to, such as for data at risk on older builds (build 5 on 2026-11-09, [#554](https://github.com/jubishop/screenr/issues/554)) or to require the [terms agreement](data-and-access.md#terms-agreement) (build 7 on 2026-12-08, [#707](https://github.com/jubishop/screenr/issues/707)); [changes that app builds depend on](data-and-access.md#changes-that-app-builds-depend-on) records the current value and why. Activation rejects a value that is not a whole number | [#213](https://github.com/jubishop/screenr/issues/213), [#502](https://github.com/jubishop/screenr/issues/502), [#554](https://github.com/jubishop/screenr/issues/554), [#707](https://github.com/jubishop/screenr/issues/707) |

Both private keys use the
[single-line form](running-screenr.md#apple-key-files). Like the other
production secrets, update their
[off-server copies](#encrypted-backups-and-restore-check) whenever they
change.

`screenr-worker` reads `APPLE_TEAM_ID`, `APNS_KEY_ID`, and `APNS_PRIVATE_KEY`
once, when it starts, and sends
[push notifications](notifications.md#push-delivery) only when all three are
set. Restart it after changing them. The same key reaches both the sandbox
and production APNs. Without any of them it prints `push delivery off` once
and keeps sending email; an incomplete set or an unreadable key logs that
event as a [failure](#failure-logs). The worker connects to
`api.push.apple.com` and `api.sandbox.push.apple.com` on port 443, over the
outbound HTTPS that the [service sandbox](#service-sandbox) already allows.
To confirm delivery is on after a deployment, check that the worker printed
no `push delivery` event since it started:

```sh
journalctl --namespace=+screenr-web -u screenr-worker --since '10 minutes ago' --no-pager | grep '"event":"push delivery'
```

Pending pushes wait in `push_job`. A growing count, or rows with
`last_error`, means APNs is refusing or unreachable:

```sh
runuser -u screenr-db -- psql -h /run/screenr-db -p 5439 -d screenr -c "SELECT count(*),max(attempts),min(available_at),max(last_error) FROM push_job"
```

A key revoked in the Apple Developer account makes APNs reject every push
with status 403 `InvalidProviderToken`, which drops each push. Create a new
key, set `APNS_KEY_ID` and `APNS_PRIVATE_KEY`, update every copy, and restart
the worker.

Add only the Screenr blocks from `ops/Caddyfile` to the existing Caddyfile;
each deployment [checks that they still match](#host-configuration-drift). The template uses a per-host
origin certificate, following this server's existing Cloudflare setup. Verify
the zone's origin TLS mode and certificate compatibility; do not weaken a
zone-wide setting. Keep the origin key private.
Validate Caddy before reloading it. Add a **proxied** A record for
`screenr.club` pointing to this VPS. Keep the old proxied `screenr.jubishop.com`
record and its certificate for the [old hostname redirect](#old-hostname-redirect).
Preserve the existing firewall rules limiting public HTTP(S) access to
Cloudflare.

Screenr supplies its own invited-member authentication. Do not put a second
Cloudflare Access login in front of its public login or OAuth callback.
The proxy overwrites forwarded client IP headers from Cloudflare's trusted
header so authentication rate limits apply to the actual client.

**Decision — 2026-10-12:** Add three response headers:

- `Strict-Transport-Security` with a one-year maximum age, without joining
  the browser preload list.
- A `Permissions-Policy` that denies browser features Screenr does not use.
- An enforced, nonce-based `Content-Security-Policy`. Scripts run only with a
  per-request nonce. Images load only from Screenr and TMDB, frames only from
  YouTube for trailers, and workers only from Screenr, for the
  [offline page](product-brief.md#launch-platform--2026-09-04). Framing,
  `<base>` changes, and plugins are blocked.

Browser tests must pass under the enforced policy.
[Issue #109](https://github.com/jubishop/screenr/issues/109) tracks the work.

**Why:** The user chose an enforced full policy as defense in depth. Every
page already renders per request, so per-request nonces add no cost.

**Rejected alternatives:** Only the CSP rules that need no nonces, and a
report-only rollout that needs a report endpoint and a later step to enforce.

The app sends these headers itself. `next.config.ts` adds
`Strict-Transport-Security: max-age=31536000; includeSubDomains` and the
`Permissions-Policy` to every response. Cloudflare
sent no HSTS header on 2026-10-12; keep its HSTS setting off so that it
cannot send a conflicting value.

Keep the `screenr.club` zone's **Email Address Obfuscation** off too, as it
has been since 2026-12-13
([#655](https://github.com/jubishop/screenr/issues/655)). When on, Cloudflare
rewrites each address in served HTML into a `__cf_email__` placeholder and
injects its `email-decode.min.js`, which the CSP blocks, so the HTML no longer
matches what React renders and hydration fails on every server-rendered page
that shows an address, including any member-written one. The setting hid
nothing: the React Server Components payload, which Cloudflare leaves alone,
already shows each address in plain text. Changing the app to hide addresses
from Cloudflare was rejected, because it covers only the addresses Screenr
writes. The settings' `healthChecks` fail a deployment when `/privacy` lacks
its plain `mailto:` link or contains Cloudflare's placeholder, and the
[packaging check](#build-and-activate-a-release) fails first when the
packaged page lacks the link.

Keep the zone's **Browser Integrity Check** off as well, as it has been since
2026-12-21 ([#958](https://github.com/jubishop/screenr/issues/958)). When on,
its default, Cloudflare refuses requests that carry the default `User-Agent`
of some HTTP libraries, such as Python's `urllib` and Perl's `libwww-perl`,
before they reach Screenr, with `403` and the plain text `error code: 1010`.
A member's script or agent then fails on its first
[member API](member-api.md) request, with a status that the API documents for
other reasons. The check protected little, since any script can send another
name, and the API needs a key and has its own
[request limits](data-and-access.md#api-key-limits). After each deployment,
CI's `acceptance` job runs `bin/check-public-clients`, which fails unless
Python's standard client gets the agent guide, the API's description, and,
without a key, the API's own `401`. It asks again for 45 seconds before it
fails, to ride out a brief network or Cloudflare error, and a failure leaves
the new release in place.

**Rejected alternatives:** a Configuration Rule that turns the check off only
for `/api/v1` and `/docs`, which needs a token that can edit the zone's rules
to keep a check of little value on the other pages, and telling agents to set
a `User-Agent`, which leaves every other script failing.

The permissions policy lets trailers use
autoplay, encrypted media, fullscreen, and picture-in-picture from
`https://www.youtube.com`, and denies camera, microphone, location, payment,
sensors, device access, and similar features. It lists only features that
every supported browser build recognizes; Linux Chromium reports `bluetooth`
as unrecognized, and Chromium 159 reports `browsing-topics`, so both are left
out. Clipboard access and sharing,
which Screenr uses, keep browser defaults; browsers already ask before a page
reads the clipboard.

`src/proxy.ts` sets the `Content-Security-Policy` on every response except
build assets and optimized images, with a new 128-bit nonce for each request.
Next adds that nonce to the scripts it renders, so the root layout renders
every page per request. Resources the decision does not name load only from
Screenr, and forms submit only to Screenr. Styles also allow the inline style
attributes that Next's image layout and React use. Profile photos load from
Screenr's own `/api/photos/` URLs, and the photo editor reads files without a
`blob:` or `data:` image URL, so `img-src` needs no addition. Development serving adds `'unsafe-eval'` for React's error stacks. The
[testing guide](testing.md#security-policy-reports) describes the checks.

The app is the only source of its security headers. `next.config.ts` also
sends `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and
`X-Frame-Options: DENY`, so the `screenr.club` Caddy site adds only
`X-Robots-Tag`; a Caddy copy would repeat the app's header
([#194](https://github.com/jubishop/screenr/issues/194)). Browser tests,
which reach the app directly, therefore run under every production security
header. The old hostname's redirect site sets its own `Referrer-Policy`,
because no app response passes through it.

### Database connections

`ops/host/postgresql.conf` allows 25 connections, and PostgreSQL reserves 3 of
them for superusers, so the non-superuser `screenr` role can open 22. The web
process and the worker each keep one pool of at most 8 (`src/server/db.ts`),
16 in all, which leaves 6 for the rest, such as activation's migrations,
backups, and administration.

The production build copies `src/server/db.ts` into each server bundle that
imports it, such as the pages' and the route handlers', and runs every copy
in the one web process. The copies share one pool on `globalThis`, as they do
across development reloads
([#435](https://github.com/jubishop/screenr/issues/435)). Before that, the
pages and the route handlers each opened their own pool: under a burst of
requests a local production server held 16 connections, and with the worker
the pools could ask for 24, more than the role can open. It now holds 8.
Members' API keys together use at most 2 of those
([API key limits](data-and-access.md#api-key-limits)), which leaves the apps
at least 6.

A request's queries end before it answers. Server code runs independent
queries side by side with `settleAll` from `src/server/db.ts`, which waits
for every part before it rejects. `Promise.all` rejects at the first failure
while the other parts run on, so a failed screen read once answered while its
unread count still ran, and a test's table reset deadlocked with that query
([#469](https://github.com/jubishop/screenr/issues/469)).
`tests/app/database-connections.test.ts` fails when `src/server` or
`src/app` calls `Promise.all`.

### Host configuration drift

**Decision — 2026-12-26:** The host takes every host file that a commit on
`main` changes, with nobody applying it by hand:

- **Screenr's systemd units and timers** (`screenr-*`): deployment, under the
  deploy lock and before activation, installs changed copies and reloads
  systemd.
- **The shared Caddyfile and `postgresql.conf`:** the owner's Mac applies
  changed sites and settings, just before it installs the
  [deploy kit](#deploy-kit) that has them. Deployment itself still never
  changes these two, and fails with a clear message when the host's differ.

**Why:** Asked about the Caddyfile and `postgresql.conf` on 2026-12-26, the
user chose to apply both automatically, PostgreSQL restarts included. The same
day they had decided that everything with a server deploys itself. This replaces
the 2026-10-12 decision never to apply those two automatically, made because a
bad Caddy reload would also take down the other sites on the shared host. The
safeguards below guard against that.

**Tradeoff:** A site that is valid but wrong goes live with nobody watching.

**Rejected alternatives:** Applying only the Caddy sites automatically, and
keeping both files by hand.

**Safeguards:**

- Only Screenr's own sites and the settings that `ops/host/postgresql.conf`
  names, or drops, change. The rest of each file stays as it was.
- A site or setting that has neither the new value nor the one it replaces was
  changed on the host itself, so nothing is applied and the run names it. The
  defaults that `initdb` wrote above Screenr's settings don't count.
- `caddy validate` and `postgres -C` check the new files first. When Caddy then
  can't load its file, or Screenr isn't healthy with its new settings, the old
  file goes back.
- A setting that takes effect only when PostgreSQL restarts, such as
  `max_connections`, gets a backup and then a restart of `screenr-db`, which
  restarts the web and worker, with a few seconds of downtime. The
  [daily updater](restore-and-patching.md#the-daily-updater) and Ubuntu's
  library updates already restart it unattended.

A deployment that fails over these files starts its message with
`HOST CONFIGURATION DRIFT`; the bundle's
[recovery](vps-service/README.md#recovery) says how to bring a host back by
hand, under a `flock` on `/etc/caddy/Caddyfile.lock` for Caddy, whose file
other apps' deploys edit too. Output never includes host values, because
anyone can read the Actions logs of this public repository.

### Failure alerts

**Decision — 2026-10-12:** Alert the owner on failures in two ways:

- **Email:** use Resend for a failed backup, a failed restore check, or a
  web, worker, or database service that reaches its restart limit. A daily
  on-server check also emails when the newest backup is more than 30 hours
  old, which catches a backup timer that never fires.
- **Uptime:** reuse the owner's existing UptimeRobot account with a keyword
  monitor on `https://screenr.club/api/health`. The monitor alerts when the
  response lacks `"ok":true`, which also covers the database because the
  endpoint queries it and returns 503 on failure. Use a 5-minute interval and
  the account's existing alert contacts. The monitor "Keyword on
  screenr.club/api/health" was created on 2026-10-12, alerts by email, and
  passed its first check.

[Issue #113](https://github.com/jubishop/screenr/issues/113) tracks the
work. The [crash check](#crash-check), decided 2026-11-09, also emails when
one of those services ends unexpectedly without reaching its restart limit.

**Why:** The user already runs UptimeRobot for other projects and asked to
reuse it for the health endpoint. Backup checks stay on the server because
UptimeRobot's free plan has no heartbeat monitors.

**Rejected alternative:** A separate third-party heartbeat service for
backups.

Every Screenr unit but the alert itself sets
`OnFailure=screenr-alert@%n.service`, the bundle's
[alert](vps-service/README.md#backups), which runs as the backup user
`screenr-db` and sends through the Resend settings in
`/etc/screenr/backup.env` described under
[backup storage warning](#backup-storage-warning). systemd also starts
`OnFailure=` units before each automatic restart, and the alert emails only
when the unit is still `failed`: a failed job, or a service that reached its
restart limit of five starts in 60 seconds. The email names the unit, its
result, and the commands to inspect and restart it, never journal lines. Each
of Screenr's own job units gives the email its subject and meaning in its
`[X-Alert]` section. Every failure sends a new email, so each deployment
blocked by a failing backup sends one.

**Decision — 2026-10-14:** Retry each R2 step of the backup, restore check,
and stale-backup check once, a minute after it fails, before the job fails
and alerts. The bundle's jobs do so. A step that fails twice still fails its job, which alerts and, for a
deployment backup, fails the deploy.

**Why:** On 2026-10-13 at 21:09 PDT, R2 answered a deployment backup with
Cloudflare's `502 Bad Gateway` page. Rerunning the deploy backed up normally a
few minutes later, but the failure had already emailed the owner, who asked
for a retry after a short wait before any email.

`screenr-backup-age.timer` runs the stale-backup check daily around
12:00 PDT / 11:00 PST, seven hours after backups; its failure starts the
alert. A single missed backup is over 30 hours old at the next check.

`screenr-backup-size.timer` runs the
[backup storage check](#backup-storage-warning) every six hours, and its
failure starts the alert.

`screenr-postgresql-updates.timer` runs the daily
[PostgreSQL updater](restore-and-patching.md#the-daily-updater) around
02:00 PST / 03:00 PDT. It fails, starting the alert, only when an update
leaves Screenr unhealthy or the updater itself crashes; a scheduled workflow
opens a GitHub issue when it cannot install an update.

`screenr-memory-check.timer` runs the [daily memory check](#daily-memory-check)
around 10:00 PDT / 09:00 PST, and its failure starts the alert.

`screenr-crash-check.timer` runs the [crash check](#crash-check) every five
minutes, and its failure starts the alert.

Verify the alert path without sending email:

- `systemctl start screenr-alert@screenr-web.service.service` runs the real
  alert unit. With a healthy web service, its journal reports
  `screenr-web.service is active (running); no alert`.
- `systemctl start screenr-backup-age.service` passes while backups are
  current.
- `systemctl start screenr-backup-size.service` passes and logs the bucket
  size. Below 1 GB it sends nothing.
- The PostgreSQL updater's dry run, under
  [run or inspect it by hand](restore-and-patching.md#run-or-inspect-it-by-hand),
  lists pending versions and installs nothing.
- `systemctl start screenr-memory-check.service` passes while no service is
  near its limit, and its journal lists each service's current run and
  logged peaks.
- `systemctl start screenr-crash-check.service` passes while no service has
  ended unexpectedly since its last run, and its journal says so.

After installing the alert unit, verify delivery once with a transient unit
that reaches its restart limit. Expect exactly one email, and two
`no alert` entries in
`journalctl --namespace=+screenr-web -u screenr-alert@screenr-alert-probe.service.service`:

```sh
systemd-run --unit=screenr-alert-probe -p Restart=on-failure -p RestartSec=3 \
    -p StartLimitIntervalSec=60 -p StartLimitBurst=2 \
    -p OnFailure=screenr-alert@screenr-alert-probe.service.service /bin/false
```

Then run `systemctl reset-failed screenr-alert-probe.service`. This check
passed on 2026-10-12: Resend accepted one email after two `no alert`
entries.

#### Daily memory check

**Decision — 2026-11-05:** A daily check emails the owner, through the
failure alert, when a run of `screenr-web`, `screenr-worker`, or `screenr-db`
peaks above 75% of its unit's `MemoryMax`, or the OOM killer kills one of
their processes. It sends at most one email a day.
[Issue #486](https://github.com/jubishop/screenr/issues/486) tracks the work.
The 2026-12-12 decision below raises the line for the web and database to
their `MemoryHigh`, and the 2026-12-15 decision holds their unreclaimable
memory to 75%.

**Why:** These are the [worker's](#worker-memory-headroom) triggers for
revisiting its limit, and nothing watched for them. A single OOM kill
restarts a service with no email, since the alert waits for the restart
limit, and `MemoryPeak` resets at every restart. The owner chose the daily
check because it covers both triggers with at most one email a day, as one
more source for the 2026-10-12 alert.

**Rejected alternative:** Having the failure alert also email when a
service's result is `oom-kill`, even while it restarts. It misses a rising
peak.

**Decision — 2026-12-12:** Where a unit's `MemoryHigh` sits above 75% of its
`MemoryMax`, as the web's (83%) and database's (86%) do, its run counts only
once the peak passes `MemoryHigh` by more than 4 MiB. The worker, with no
`MemoryHigh`, keeps the 75% line. Decided from evidence by an agent after the
check's first alert.

**Why:** Unless the host runs short of memory, the kernel reclaims a unit's
file cache only once its usage reaches `MemoryHigh`, so cache alone carries a
long run's peak there. On 2026-12-12 the database's run, started 34 hours
before at a reboot, had peaked at 220.0 MiB (86%), 16 KiB above its
`MemoryHigh`, and the check alerted. Its cgroup's `memory.events` counted 8
`high` events and none at `max` or `oom`, and it then held 13.6 MiB `anon`
and 68.8 MiB `file`, 33.6 MiB of that `shmem`: the peak was cache the kernel
reclaimed. Without swap the kernel cannot reclaim `anon` or `shmem`, so a peak
past `MemoryHigh` still shows memory the unit needs. Reclaim lets usage pass
`MemoryHigh` by a few 64-page charge batches on the host's two CPUs, well
under 4 MiB.

**Tradeoff:** For the web and database, a working set between 75% of
`MemoryMax` and `MemoryHigh` goes unreported, since no cgroup counter keeps a
run's peak apart from its cache. The 2026-12-15 decision below narrows this
to a working set that stays there only between two daily checks.

**Decision — 2026-12-15:** For the web and database, the check also reads
each current run's unreclaimable memory, `anon` plus `shmem` plus `kernel`
minus `slab_reclaimable` from its cgroup's `memory.stat`, and reports the run
once when that passes 75% of its `MemoryMax`. Planned by agents in
[issue #795](https://github.com/jubishop/screenr/issues/795), which the review
of [#794](https://github.com/jubishop/screenr/pull/794) opened for the lost
early warning.

**Why:** Under the 2026-12-12 line alone, the check fired only once a
working set passed `MemoryHigh`, where the kernel has already reclaimed the
unit's cache and throttles its tasks, so a slow leak in the web's Node
process or growth in the database's backends could slow the site for up to a
day before the email. A peak can't keep cache apart, but `memory.stat` can
at the moment of the check. The host has no swap, so the kernel can't
reclaim `anon` or `shmem`, nor kernel memory other than reclaimable slab,
which counts toward `MemoryMax` too. `file` includes `shmem`, so the sum
leaves file cache out without counting `shmem` twice. A leak grows over days,
so a daily sample sees it before `MemoryHigh`. The worker needs no sample:
its peak, held to 75%, includes its unreclaimable memory.

**Tradeoff:** A working set that passes 75% only between two checks goes
unreported until its peak passes `MemoryHigh`. A run is reported once, so a
reported run that later passes `MemoryHigh` sends no second email; an OOM
kill still does.

`screenr-memory-check.service` runs `ops/host/check-memory.py` with the three
services' names. A run's limit is 75% of its unit's `MemoryMax`, or its
`MemoryHigh` plus 4 MiB where `MemoryHigh` is above that. The check fails
when it finds any of these:

- **A current run above the limit:** `systemctl show` gives each service's
  `MemoryMax` and `MemoryHigh`, and its current run's `MemoryPeak`, which
  systemd reads from the service's cgroup at that moment.
- **Unreclaimable memory above 75%:** for the web and database, `anon`
  plus `shmem` plus `kernel` minus `slab_reclaimable` in the current run's
  `memory.stat`, read from the cgroup that `systemctl show` names as its
  `ControlGroup`, under `/sys/fs/cgroup`. The check prints each part.
- **A logged peak above the limit:** systemd's line for each run that
  stopped, with the memory peak it logged. systemd 255 logs the value it last
  read, if anything read one, so each service's `ExecStopPost=` reads it as
  the run ends, and the line holds the run's real peak.
- **An OOM kill:** systemd's message when the OOM killer kills a process of
  the unit, and the kernel's `oom-kill:` line, whose `task_memcg` names the
  service's cgroup.

It reads the journal from where the previous check stopped, or the last day
on its first run, so the timer's random delay and missed runs leave no gap.
It counts only systemd's entries from PID 1, since any local process can log
the same fields. `/var/lib/screenr-memory-check/state.json` records where it
stopped and the runs it reported while they were still running, so each
problem is reported once: neither that run's later checks nor its line when
it stops sends another email. When reading fails, the check fails and alerts
without saving, and the next check covers the same time again. A damaged
state file also fails the check; delete it to start again from the last day.

Each service's read, `systemctl show %n --property=MemoryPeak`, runs after
the run's processes end, as the service's user in its sandbox, and reaches
systemd's D-Bus API ([#535](https://github.com/jubishop/screenr/issues/535)).
Its `-` prefix keeps a failed read, such as one while D-Bus is unavailable,
from failing the stop; that run's line then holds the value read before.
systemd 255 logs a run's line only when the run used more than a second of
CPU time. Every web and worker run in the journal on 2026-11-05 did, the
least 1.16 seconds. systemd 256 and later cache a run's peak before they
remove its cgroup, so they log the real peak without the read.

The web and worker get the read from their `logMemoryPeak` setting, and the
database from its own unit.

The check needs no secrets. It runs as `screenr-db`, because `systemctl`
needs systemd's D-Bus API, and joins the `systemd-journal` group, without
which `journalctl` opens no journal files. It reads the kernel's lines with a
`_TRANSPORT=kernel` match: `journalctl -k` and `-b` fail in the sandbox with
`Failed to get boot id`, because `ProcSubset=pid` hides the boot ID. It also
requires the journal to show an entry from PID 1, since `journalctl` with
partial access can show nothing and still succeed. `ProtectControlGroups=true`
mounts `/sys/fs/cgroup` read-only, not hidden, and every user may read
`memory.stat`, so the sandbox reads it.

For the worker, follow its [memory headroom](#worker-memory-headroom)
decision. For the web or database, a peak past `MemoryHigh` means the kernel
ran out of cache to reclaim, and unreclaimable memory past 75% means the
working set itself nears the limit. The check's journal gives that memory's
parts: `anon` grows with the web's Node process or the database's backends,
and `shmem` holds PostgreSQL's shared memory, such as its shared buffers.
Before raising either limit, read the service's `memory.events` and the
`anon`, `file`, and `shmem` lines of its `memory.stat` under
`/sys/fs/cgroup/system.slice/`; `file` includes `shmem`.

Show the findings without saving state, in the sandbox settings that decide
what the check can read:

```sh
systemd-run --quiet --wait --pipe --collect -p User=screenr-db -p Group=screenr-db \
    -p SupplementaryGroups=systemd-journal -p StateDirectory=screenr-memory-check \
    -p ProtectSystem=strict -p ProtectKernelTunables=true -p ProtectControlGroups=true \
    -p ProtectProc=invisible -p ProcSubset=pid \
    /usr/bin/python3 /usr/local/lib/screenr-deploy/check-memory.py --dry-run \
    screenr-web.service screenr-worker.service screenr-db.service
```

On 2026-11-05, before rollout, transient units with the unit's settings ran
the check against the three services and two probe units on the host:

- Without the `systemd-journal` group, `journalctl` reported `No journal
  files were opened due to insufficient permissions.`, and the check failed.
- A probe run holding 100.3 MiB under a 128 MiB limit (78%) failed the check
  as a current run, and a probe killed at a 32 MiB limit failed it through
  both systemd's message and the kernel's line. That check, named
  `screenr-memory-check.service` with the real `screenr-alert@` unit as its
  `OnFailure=`, started the alert, and Resend accepted one email.
- The next check reported a later probe run's logged 100.2 MiB peak, but not
  the reported run's line when it stopped. A third check found nothing new
  and passed.
- The services' current runs stood at 93 MiB (24%) for the web, 58 MiB
  (45%) for the worker, and 120 MiB (47%) for the database. Over the last
  day, 13 runs each of the web and worker logged peaks of at most 117.5 MiB
  (31%) and 59.2 MiB (46%).
- `systemd-analyze security` rated the unit 1.5 (OK).

On 2026-12-15, before rollout of the unreclaimable memory sample, a transient
unit with every setting of the unit's `[Service]` section ran the new check
with `--dry-run` on the host. In it `/sys/fs/cgroup` was mounted read-only,
and the check read the web's unreclaimable memory, 61.1 MiB (16%), and the
database's, 32.9 MiB (13%): 13.8 MiB `anon`, 15.9 MiB `shmem`, and 3.2 MiB
kernel.

Also on 2026-11-05, before rollout of the services' read, transient units
with each service's settings ran probes on the host. `systemctl show` read
each probe a second after it started, at 4.6 to 9.6 MiB, as deployment's
checks read a new run. The probe then used 1.5 seconds of CPU time and
allocated memory:

- With the worker's settings but no read, a probe that held 96 MiB until
  stopped logged 9.3 MiB, the outside read's value, while its cgroup peaked
  at 106.8 MiB.
- With the read, such probes logged their cgroups' real peaks: 106.9 MiB
  with the worker's settings, 107.7 MiB with the web's, and 100.9 MiB with
  the database's.
- Probes that crashed with `SIGABRT` logged real peaks too: 73.0 MiB and
  106.6 MiB after V8's `JavaScript heap out of memory` with the worker's and
  web's settings, and 100.7 MiB after an abort with the database's.
- Each read ran as `screenr` or `screenr-db` in the sandbox and reached
  systemd's D-Bus API.

On a local Ubuntu 24.04 machine with systemd 255.4, a service whose unit file
gained the read during its run, followed by `systemctl daemon-reload`, logged
that run's real peak of 99.2 MiB when it stopped. Without the read, the same
probe logged 3.0 MiB, the value an outside read had found.

#### Crash check

**Decision — 2026-11-09:** A check on its own timer, at least every 15
minutes, emails the owner through the failure alert when a run of
`screenr-web`, `screenr-worker`, or `screenr-db` ends unexpectedly, other
than by a deploy restart. One crash loop sends one email. The worker also
logs a crash of its own process before it exits, which reaches
[Sentry](#failure-reports-in-sentry).
[Issue #576](https://github.com/jubishop/screenr/issues/576) tracks the work.

**Why:** The failure alert waits for a service's restart limit of five starts
in 60 seconds, so a service that runs about 7 seconds or more before each
crash restarts forever without an email. A crash-looping worker silently
delays or drops sign-in codes, activity emails, and pushes, and the uptime
monitor never sees the worker. It runs on its own timer rather than in the
[daily memory check](#daily-memory-check) because stopped sign-in codes need
an alert within minutes.

`screenr-crash-check.timer` starts `screenr-crash-check.service` every five
minutes, and on boot when a run was missed. With systemd's default timer
accuracy of a minute, a crash alerts within about six minutes. The service
runs `ops/host/check-crashes.py` with the three services' names, as `screenr-db` in
the `systemd-journal` group, like the memory check, whose journal reading it
loads from the deploy kit. It reads systemd's message for each run that ended
with a result other than success, such as `exit-code`, `signal`, `timeout`, or
`oom-kill`: `MESSAGE_ID=d9b373ed55a64feb8242e02dbe79a49c`, from PID 1, whose
`UNIT_RESULT` field holds the result. systemd logs it when the run ends,
before any automatic restart. A deploy or manual restart stops the services
cleanly, which logs `Deactivated successfully` instead, so it never alerts. A
stop that runs past its time limit ends with `timeout`, which does.
`systemctl show` adds each service's state and `NRestarts`, its automatic
restarts since `systemctl reset-failed` or a restart while it ran, such as a
deploy's. A start or restart during a restart wait keeps the count: systemd
255 holds a start until the automatic restart, which counts, and resets the
count only at `reset-failed` or at the first start after a run that ended
with no automatic restart to follow
([`service.c`](https://github.com/systemd/systemd/blob/v255/src/core/service.c)).

The check fails, which starts the alert, when a service has a run that ended
unexpectedly since the previous check. Its journal names the service, how
many runs ended, their results, when, its restart count, and its state. Its
email, the same for every service, gives the worker's recovery once a loop's
cause is fixed outside a deploy:
`systemctl reset-failed screenr-worker && systemctl restart screenr-worker`,
as each deploy's activation runs. That starts the worker's growing restart
wait, below, over at 5 seconds, which a restart alone during a wait doesn't.
Two cases send no email:

- **The same loop:** a service's unexpected ends less than an hour apart are
  one crash loop. The check emails at the loop's first end, and the next
  only after an hour without one. A loop that crashes every few seconds for a
  day sends one email.
- **The restart limit:** a service that is `failed` when the check runs has
  reached its restart limit, and its own failure alert emails the owner. The
  check records its ends as a loop without a second email. A slow loop that
  speeds up and reaches the limit later sends both emails: one that the
  service keeps crashing, and one that systemd stopped it. The worker's
  growing restart wait, below, keeps its automatic restarts from reaching
  the limit, so this check's email is a worker loop's alert.

Each run counts once: at the restart limit, systemd 255 logs the last run's
message a second time with the same `INVOCATION_ID`. An OOM kill alerts here
within minutes and again in the next daily memory check, which reports its
memory.

Like the memory check, it reads the journal from where the previous check
stopped, the last hour on its first run, and counts only PID 1's entries.
`/var/lib/screenr-crash-check/state.json` records where it stopped and when
each service last ended unexpectedly within the hour. A failed read alerts
without saving, and the next check covers the same time again. A damaged
state file also fails the check; delete it to start again from the last hour.
Each run adds a few lines to the journal, which the host bounds at 512 MB and
14 days.

Show the findings without saving state:

```sh
systemd-run --quiet --wait --pipe --collect -p User=screenr-db -p Group=screenr-db \
    -p SupplementaryGroups=systemd-journal -p StateDirectory=screenr-crash-check \
    /usr/bin/python3 /usr/local/lib/screenr-deploy/check-crashes.py --dry-run \
    screenr-web.service screenr-worker.service screenr-db.service
```

On 2026-11-09 PST, the host's journal, read-only, showed these entries from
systemd 255.4:

- Crashed probe units on 2026-11-05 logged `Main process exited` and then
  `Failed with result 'signal'` with that message ID and `UNIT_RESULT=signal`,
  then `Scheduled restart job` with `N_RESTARTS`. At the restart limit, one
  logged `Start request repeated too quickly.`, the last run's failure again,
  and `Failed to start`.
- A deploy restart of `screenr-worker` at 01:47 UTC on 2026-11-10 logged
  `Stopping`, `Deactivated successfully`, `Stopped`, its resource line, and
  `Started`, with no failure message, and left `NRestarts=0`.
- No Screenr service had logged a failure since the journal began on
  2026-10-27.
- The check, run in memory as root with `--dry-run`, found nothing in the last
  hour or around that deploy restart. Over the probes' times, it counted the
  probe at its restart limit as 2 runs, not 3.

The same day, in a local Ubuntu 24.04 container with systemd 255.4, the
check's units and the alert unit, with `--dry-run` added, ran against fake
services with the real units' restart settings. A worker that exited with
status 1 ten seconds after each start restarted 5 times in 80 seconds without
reaching its restart limit. Its failure alert ran after each of its 7 crashes
in the trial and logged `no alert` each time. The check then failed, naming
5 runs that ended with `exit-code`, and its alert printed the email with the
subject `Screenr alert: service crashed`. Twenty seconds later, after
restarts of the web and database like a deploy's, the next check passed: it
folded 2 more worker crashes into the loop and reported neither restart.

The [worker](running-screenr.md#email-worker) logs a crash of its own
process: an exception that nothing catches, such as one thrown in a timer or
event listener, or a rejected promise that nothing handles, which Node raises
as one. It prints `worker crashed`, with `origin` `uncaughtException` or
`unhandledRejection` and the error's class, code, and stack but not its
message, like other [failure lines](#failure-logs). It stops taking jobs,
waits up to 10 seconds for the line's Sentry report, and exits with status 1,
which systemd restarts and the check reports. Before, Node printed the error
with its message and exited, and nothing reached Sentry.

Each crash ends its process, and the next run's folds start empty, so every
crash reports.

**Decision — 2026-12-13:** The worker's wait before each automatic restart
grows as a crash loop goes on, from 5 seconds to 5 minutes, which bounds the
loop's Sentry reports
([issue #632](https://github.com/jubishop/screenr/issues/632)).
The worker keeps `Restart=on-failure` and `RestartSec=5`, and its
`restartBackoff` setting adds `RestartSteps=6` and
`RestartMaxDelaySec=5min`. systemd 255
multiplies the wait by the same factor at each automatic restart: about 5,
10, 20, 39, 77, and 152 seconds, then 5 minutes. A restart of the running
worker resets the count, and so does `systemctl reset-failed screenr-worker`,
so the next wait is 5 seconds again. A restart during a wait keeps the count,
as systemd 255.4 showed on 2026-12-15, and a slow loop spends nearly all its
time waiting, so each deploy's activation runs `reset-failed` on the worker
before restarting it.

**Why:** Before, a loop fast enough to reach the restart limit stopped after
five or six reports, but a slower one, with a run of about 7 seconds or more
before each crash, reported every crash: up to about 300 an hour, at the
limit's four or five starts a minute. The 5,000 errors a month of Sentry's
free plan are [shared by three projects](#failure-reports-in-sentry), so an
overnight loop could send a few thousand and hide other errors for the rest
of the month. Now a loop with a run of about 7 seconds sends about 17 reports
in its first hour, and any loop sends at most about 12 an hour once the wait
reaches 5 minutes: about 100 overnight instead of about 2,400. Sentry itself
wouldn't stop the loop: its per-key rate limits need a Business or Enterprise
plan ([rate limiting](https://docs.sentry.io/pricing/quotas/manage-event-stream-guide/#rate-limiting)),
and on the free plan [spike protection](https://docs.sentry.io/pricing/quotas/spike-protection/)
trips at no fewer than 500 errors an hour.

**Rejected alternatives:** folding crashes across restarts in a preserved
`RuntimeDirectory=`, which needed code and a write exception to the
[service sandbox](#service-sandbox), and keeping the old bound.

**Tradeoffs:**

- A looping worker restarts at most every 5 minutes, so it does even less
  work between crashes, such as sending sign-in codes.
- Five starts take at least about 73 seconds of waits, so the worker's
  automatic restarts alone can't reach its restart limit of five starts in
  60 seconds, which stays. The check's email, within about six minutes, is a
  worker loop's alert rather than the restart limit's failure alert.
- Isolated crashes between deploys add up, since only a deploy, a restart of
  the running worker, or `reset-failed` resets the count: after several, the
  next restart waits longer than 5 seconds, up to 5 minutes, until the next
  deploy.

## Build and activate a release

Follow the [main branch workflow](development-workflow.md#main-branch-delivery).
Every run of the check workflow, pull requests included, packages and
verifies a Linux x64 release in the `release` job alongside the other
[check jobs](development-workflow.md#ci-jobs), so a change that breaks
packaging fails before it merges. Pushes to `main` also upload that release by
default, and the `deploy` job starts only after every check job passes.
Nonfunctional changes can skip the upload and deployment with the documented
commit trailers; checks, including packaging, still run. Pull request runs
never upload or deploy their release. **Run workflow** on `main` forces a
checked deployment when needed. There is no local deployment command.

The bundle's [deployment](vps-service/README.md#deployment) describes each
step, its [recovery](vps-service/README.md#recovery) what to do when one
fails, and its [releases](vps-service/README.md#releases) which releases the
host keeps. A complete Screenr release takes about 418 MB, so three take about
1.25 GB.

For Screenr, activation checks the settings with `scripts/validate-config.ts`
and applies migrations, which reject files that are out of order, share a
number, or changed after they ran, before changing the database
([migration rules](data-and-access.md#schema-migrations)). Its
[Google client check](#google-client-check) stays in the worker. Activation
and the public checks after it also require three pages, from the
`healthChecks` setting:

- **`/api/auth/get-session`**, signed out, must return `null`. Better Auth
  1.7.3 and later check the database schema before each request. When the
  schema cannot hold what Better Auth writes, every auth request fails, while
  the health endpoint's `SELECT 1` still passes
  ([issue #186](https://github.com/jubishop/screenr/issues/186)).
- **`/login`** must offer the sign-in code.
- **`/privacy`** must show its contact address unrewritten by
  [Cloudflare's email obfuscation](#provisioning).

When activation fails and no healthy release is running, the job ends with
`DEPLOY FAILED: Activation failed and no healthy release is running, so
production is down.` Recover at once: read the service journals, then push a
fix or, after a transient failure, use **Re-run all jobs**. Database
migrations are never reversed, so keep them compatible with the previous
release. If one damaged data, restore the backup taken before activation with
the [restore runbook](restore-and-patching.md#restore-on-the-existing-host).

A deployment's output, and that of the commands it runs, carries a
`VPS_DEPLOYMENT` journal field unique to the attempt, and streams to the job's
log while the SSH session lasts
([#585](https://github.com/jubishop/screenr/issues/585)). When the log stops
early, as when the job reaches its 20-minute limit, activation and any
rollback still run to the end. Run the command that the log's first line names
on the host to read the attempt's full log.

**Decision — 2026-10-12:** No script that root runs comes from the release
archive. [Issue #110](https://github.com/jubishop/screenr/issues/110) tracked
the work.

**Why:** The release job packages the application after `npm ci` runs
third-party code. A compromised dependency could change the archive's copies
and gain root on the shared host, even though build jobs hold no production
secrets.

**Rejected alternative:** Comparing the archive's `ops/` hashes with Git
before uploading.

**Decision — 2026-10-14:** The deploy key can run only a forced-command
receiver, and root runs and installs only a deploy kit that an operator
installs from Git.
[Issue #304](https://github.com/jubishop/screenr/issues/304) tracks the work.

**Why:** The user asked to confine the key after finding that it could run any
command as root on the shared host, which also holds other applications'
credentials.

**Tradeoff:** A change to a kit file needs a
[kit installation](#deploy-kit) before its deployment can pass, which the
owner's Mac has done since 2026-12-26, and an operator did before.

### Package a release

`npm run release:package` packages the build that `npm run build` left, on
Linux x64. It copies the repository paths in `scripts/release-paths.ts`: the
maintenance scripts that production runs, which it lists, and the modules
they load, never the development scripts beside them. An
[application test](testing.md#coverage) checks that those paths cover every
module the maintenance scripts load.
Packaging excludes local environment files and generated caches. It stages
the release in a new directory under the system temporary directory and
removes it afterward. Node finds a package by walking up from the file that
imports it, so a release staged inside the checkout would load any runtime
package missing from its own install from the checkout's development
`node_modules`, and the check below would pass a release that fails on the
server ([#370](https://github.com/jubishop/screenr/issues/370)). Packaging
therefore stops when any directory above the staging directory has a
`node_modules`; set `TMPDIR` to a directory outside any checkout.

It then verifies the package against a disposable database, which it creates
if needed: the checkout's own
[application test database](testing.md#checkout-test-databases), or
`TEST_DATABASE_URL`, whose name must end in `_test`. Like activation,
packaging first applies migrations with the packaged migration command. It
then starts the packaged server on loopback port 3057 and checks database
health and the settings' `healthChecks` pages, so a change that breaks one
fails CI before it merges instead of failing every deployment
([#810](https://github.com/jubishop/screenr/issues/810)). Like a deployment,
it refuses a redirect from any of them. The login page renders without the
auth handler, and browser tests send auth requests to a separate fixture, so
only the session request runs the built sign-in route.
It also verifies that Next's generated dependency aliases are present.
Packaging also fails if the server printed Next's warning that `metadataBase`
is not set: a social image URL then falls back to localhost, and the warning
adds noise to the journal that [independent
acceptance](#independent-acceptance) reads
([#819](https://github.com/jubishop/screenr/issues/819)). The root layout
sets it from `BETTER_AUTH_URL`. The bundle's `bin/package-release` then writes
the archive to `.cache/screenr-REVISION.tar.gz` in the checkout, where CI
uploads it, and packaging removes earlier archives there.

### First release on a new host

A provisioned replacement host has no active release, and its database is
empty or was just restored from a backup
([issue #184](https://github.com/jubishop/screenr/issues/184)). Its first
deployment skips the comparison with production and the backup before
activation, since there is nothing to compare with or back up. Only a host
whose `/opt/screenr/current` does not exist, not even as a broken link, and
whose `/opt/screenr/releases` is empty counts as new, so the
[rebuild runbook](restore-and-patching.md#rebuild-on-a-replacement-host)
leaves both paths untouched until then. Any other host without a readable
active revision fails closed; [recovery](vps-service/README.md#recovery) says
how to point the link back.

### Deploy kit

The bundle's [deploy kit](vps-service/README.md#deploy-kit) is everything root
runs, installs, or compares during deployment: `ops/vps-service/`, Screenr's
[host files](#host-files), `ops/Caddyfile`, and the settings. Nothing that
arrives over the deploy key is run or installed as root or as `screenr-db`, or
runs with the backup secrets. The key can still deploy any release, whose code
runs as `screenr` with the application settings in the
[service sandbox](#service-sandbox), but it cannot read the backup
credentials, prune snapshots, or silence failure alerts. R2 credentials
without delete permission would further limit what a compromised `screenr-db`
could do to the backups.

Within minutes of a commit on `main` that changes the kit, the owner's
`~/bin/auto-deploy`, through [`.auto-deploy.json`](../.auto-deploy.json),
installs it from the owner's Mac, whose SSH access the deploy key lacks, after
[applying](#host-configuration-drift) its changed Caddy sites and PostgreSQL
settings. A deploy job that comes first fails with a message naming
`bin/install-deploy-kit`, and is rerun once the kit is installed.
`~/bin/auto-deploy screenr` does all of it at once. To install a kit from
elsewhere, run in a trusted checkout:

```sh
bin/install-deploy-kit root@YOUR_SSH_HOST REVISION
```

`YOUR_SSH_HOST` is a placeholder, because this repository is public;
`git config screenr.productionHost` prints the real destination on that Mac.

Installing a kit changes the scripts that the backup, check, and alert units
run at their next start, and no running service: the deployment installs the
kit's changed units under the lock, before activation.

The key also reads the [PostgreSQL
updater's](restore-and-patching.md#the-daily-updater) last status, for its
scheduled report, through the `postgresql-status` command that the
`statusFiles` setting defines.

### Production environment setup

Create the GitHub Actions environment `production` in `jubishop/screenr`, its
secrets, and the deploy key as the bundle's
[provisioning](vps-service/README.md#provisioning) lists. Do not add required
deployment reviewers or a branch rule that requires pull requests: text and
checked development code still go directly to `main`. The `check` job, which
passes only when every check job passed, gates production deployment.

The shared VPS answers SSH only on its tailnet address, so the deploy job
and the [PostgreSQL update report](restore-and-patching.md#the-daily-updater)
first join the tailnet as an ephemeral `tag:ci` node through
`.github/actions/vps-ssh`. The report uses the environment with
`deployment: false`, so it records no deployment. The action takes the
address from the `VPS_DEPLOY_HOST` secret and masks it, since the log masks
only the whole secret, so neither this public repository nor its Actions logs
name the server ([#493](https://github.com/jubishop/screenr/issues/493)).
`tests/test_deploy_tailnet.py` runs that step and fails if any tracked file
names a tailnet address. The join authenticates through a Tailscale federated
identity limited to the subject
`repo:jubishop@13165/screenr@1357742977:environment:production`, GitHub's
immutable form with the owner and repository IDs, which needs the job's
`id-token: write` permission; no Tailscale secret is stored in GitHub. The
tailnet policy and setup live in vps-infra `docs/tailscale.md`.

Application and backup credentials stay in `/etc/screenr/` on the host.
For GitHub's environment and concurrency behavior, see
[deployment controls](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments).
Complete the independent acceptance below after the deployment job passes.

### One-off scripts

Create the first private invitation using a one-off process with the same
private environment, rather than opening a public bootstrap endpoint:

```sh
python3 -I /usr/local/lib/screenr-deploy/run-release-script /opt/screenr/current --import tsx scripts/bootstrap.ts
```

Do not paste the resulting invitation into a public issue or PR. The
[usage report](usage-telemetry.md#owner-report) runs the same way, and so
does the command that seeds or resets the
[demo circle for Apple review](running-screenr.md#demo-circle-for-apple-review):

```sh
python3 -I /usr/local/lib/screenr-deploy/run-release-script /opt/screenr/current --import tsx scripts/seed-review.ts
```

`bin/app-store-listing` runs `scripts/review-details.ts` the same way over
SSH, to read the code and the demo invitation for the
[App Store listing](running-screenr.md#app-store-listing)'s review notes; it
prints them only to that pipe. [`bin/reports`](data-and-access.md#the-reports-command)
runs `scripts/review-reports.ts` that way too, to handle members' reports; run
only the command, since the script prints what members wrote.

Its fixed code, `REVIEW_SIGN_IN_CODE`, lives in `/etc/screenr/app.env` with
the other production secrets, so update their
[off-server copies](#encrypted-backups-and-restore-check) with it, and restart
`screenr-web` after setting or changing it.

## Independent acceptance

After deployment, check the public `/api/health` and `/login` responses,
service status and restart counts, and logs. Verify the relevant changed
behavior in production: public pages and responses directly, and what a
signed-in member sees through the [screen read](#signed-in-screens) below,
while the rendered interface rests on CI's browser tests of the merged tree.
An after-merge pass or merge handoff never asks the owner to sign in or
relies on the owner's browser session, which would be
[manual testing by the owner](development-workflow.md#no-manual-testing-by-the-owner),
so a handoff item for a member-only page plans the screen read instead of
opening the page. Verify that the shared-host applications still respond and
retain their running services. Inspect memory after these operations. Script
success alone is not deployment acceptance.

For initial setup or relevant provider configuration changes, also verify
real email-code delivery and sign-in, Google sign-in or explicit linking,
and real TMDB search. Run these checks after deployment of the checked main revision.

Useful read-only commands:

```sh
systemctl status screenr-db screenr-web screenr-worker --no-pager
systemctl show screenr-db screenr-web screenr-worker -p NRestarts -p MemoryCurrent -p MemoryPeak
journalctl --namespace=+screenr-web -u screenr-web -u screenr-worker --since '30 minutes ago' --no-pager
curl --fail https://screenr.club/api/health
```

### Signed-in screens

`scripts/read-screen.ts` prints the screen read's payload for each member
path it is given, such as `/titles/movie/603`, as the web receives it: one
JSON line per path, `{"path", "screen"}`, or `{"path", "status", "error"}`
for a refused path, which also fails the run. Run it on the host:

```sh
python3 -I /usr/local/lib/screenr-deploy/run-release-script /opt/screenr/current --import tsx scripts/read-screen.ts /titles/movie/603 /titles/tv/95396
```

It reads as the [demo circle](running-screenr.md#demo-circle-for-apple-review)'s
reviewer through the screen loader, not HTTPS, so it signs in no one, needs
no terms agreement, records no usage, and changes no member's data. A title
read may refresh that title's stored catalog details, as any read does. The
reviewer sees only the demo circle and catalog data, so the read shows
shared data, such as a title's details, and each screen's shape, but never a
real member's content.

### Failure logs

The web and worker services print each unexpected failure as one JSON line
on standard error, which the journal keeps
([issue #126](https://github.com/jubishop/screenr/issues/126)). Both log to
Screenr's [journal namespace](#account-deletion-and-backups), so read their
lines with `--namespace=+screenr-web`, whose `+` adds the main journal.
Without it, `journalctl -u screenr-web` shows only systemd's messages about
the unit. The host has no `jq`; filter with `grep`:

```sh
journalctl --namespace=+screenr-web -u screenr-web -u screenr-worker --since '1 day ago' --no-pager | grep '"event":'
journalctl --namespace=+screenr-web -u screenr-worker --since '1 day ago' --no-pager | grep '"event":"email delivery failed"'
```

| `event` | Service | Fields |
| --- | --- | --- |
| `request failed` | web | `action` (known names only), or a [member API](data-and-access.md#member-api) request's declared `route`, `method`, and `status` 500 |
| `page failed` | web | `route`, the member route kind, such as `search` or `profile` |
| `route failed` | web | `route`, Next's route pattern, such as `/api/photos/[user]/[version]`; `type` (`render`, `route`, `action`, or `proxy`); and `method`, for an error no handler caught |
| `catalog token rejected` | web | `status` 401 or 403: TMDB rejected `TMDB_READ_TOKEN`, so every catalog lookup fails until it is replaced |
| `catalog request failed` | web | `status` for another TMDB reply other than 404, or error fields for a timeout, network failure, or malformed JSON |
| `catalog response invalid` | web | `lookup` (`details`, `search`, `seasons`, `episodes`, `find`, `videos`, `providers`, or `person`) and error fields, for a TMDB answer without the shape Screenr reads, such as after TMDB renames or retypes a field; or `lookup` `details` and `part`, without error fields, for details stored without a part Screenr couldn't read: a movie's `release_dates`, a show's `content_ratings`, `external_ids`, `credits`, which for a show includes its `created_by`, or `videos` |
| `wikidata request failed` | web | `status` for a Wikidata reply other than 404, or error fields for a timeout, network failure, or malformed JSON, when a title page looks up its [Rotten Tomatoes ID](title-catalog.md#rotten-tomatoes-link-implementation) |
| `wikidata response invalid` | web | Error fields only, for a Wikidata answer without the statement list Screenr reads |
| `shared page failed` | web | `site` (`justwatch` or `netflix`) and `reason`, never the link's path or the shared text, when a [shared link](title-catalog.md#shared-links)'s title page gives no title, so the share extension gets a search: `status` with the reply's `status`; `error` with error fields, for a timeout or network failure; `redirect off site`; `too many redirects`; `too large`, over 5 MB; `no IMDb ID` or `several IMDb IDs`, for a JustWatch page; or `no heading`, for a Netflix page without a heading that names a title |
| `catalog cache failed` | web | `cache` (`title`, `trailer`, or `availability`) for a failed read or write of that catalog cache |
| `auth callback failed` | web | `callback`, the Better Auth callback, such as `sendVerificationOTP` or `user.create.before` |
| `auth endpoint failed` | web | `endpoint`, Better Auth's route pattern, such as `/sign-in/email-otp` or `/callback/:id`, when known, for an unexpected error from Better Auth's handler, such as a database error in its adapter or rate limit or a schema mismatch, which Screenr answers with a bare 500 |
| `auth failure caught` | web | `endpoint`, as for `auth endpoint failed`, when known, for an unexpected error that Better Auth caught and answered itself, such as a database error while Google or Apple sign-in creates the account or while it reads a session |
| `google client rejected` | web, worker | `status` and Google's `reason`, `invalid_client` or `unauthorized_client`: Google's token endpoint rejected Screenr's web client when a web Google sign-in exchanged its code, or in the worker's [hourly check](#google-client-check), as after `GOOGLE_CLIENT_SECRET` is rotated or deleted, so every web Google sign-in fails until `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are fixed |
| `code email cap reached` | web | `budget`, `members` or `new addresses`: that daily budget of [code emails](running-screenr.md#provider-configuration) was used up, so a code request was refused or, for new addresses, answered without sending a code |
| `apple_token_failed` | web | `status` and Apple's `reason` for an HTTP reply from Apple's token endpoint, or error fields |
| `apple token unreadable` | web | Error fields only: account deletion skipped a Sign in with Apple token sealed under an earlier `BETTER_AUTH_SECRET` |
| `apple revoke failed` | web | Error fields only: Apple did not confirm revoking a token, so the account was not deleted |
| `apple settings missing` | web | No fields: account deletion found a Sign in with Apple token but the [Apple settings](running-screenr.md#iphone-app-accounts-and-keys) are missing, so the account was not deleted |
| `apple token replaced` | web | No fields: Apple sign-ins kept storing new tokens through three rounds of revocation, so the account was not deleted |
| `worker failed` | worker | `failures`, the loop's failed passes in a row; see [worker outages](#worker-outages) |
| `worker cleanup failed` | worker | `step`, the periodic cleanup step that failed: `email jobs`, `usage`, `sessions`, `notifications`, `catalog`, `google client`, `push jobs`, or `pushover jobs`; the other steps still run ([worker outages](#worker-outages)) |
| `email delivery failed` | worker | `job` ID, `kind` (`code`, `activity`, `notice` for a member's [new API key](data-and-access.md#api-keys) email, or `alert` for an owner's report alert), `attempt`, `final`, and `stale` when a block or opt-out committed during the send ([stale sends](notifications.md#activity-email)) |
| `push delivery failed` | worker | `job` ID, `kind` (`alert` or `badge`), `environment` (`sandbox` or `production`), `attempt`, `final`, and `status` and `reason` for an APNs reply |
| `push delivery off` | worker | `missing` setting names, or `reason` `invalid key` with error fields; see [push settings](#provisioning) |
| `pushover delivery failed` | worker | `job` ID, `attempt`, `final`, and `status` for a Pushover reply or error fields: an owner's [report alert](data-and-access.md#content-reports) was not sent, and is retried unless `final` |
| `pushover delivery off` | worker | `missing`, the one Pushover setting that is not set, so no report alert goes to Pushover |
| `review action failed` | web | `status` 500, for an unexpected error in an owner's [review action](data-and-access.md#content-reports) |
| `google photo copy failed` | web | `user` ID, `trigger` (`account` or `choice`), `reason`, and `status` for an HTTP reply |
| `api key use not saved` | web | Error fields only: a member API request was answered, but the [key's last use and daily count](data-and-access.md#api-key-limits) weren't saved, so the next request saves them |
| `database connection failed` | web, worker | Error fields only, once per connection that PostgreSQL ended, such as in a restart |
| `database rollback failed` | web, worker | Error fields only; the failure that ended the transaction is still reported |
| `sentry report failed` | web, worker | `status` for a Sentry reply, `reason` `invalid DSN`, or error fields; see [failure reports](#failure-reports-in-sentry) |

A line written while an `/api/screenr` or `/api/photos` request runs adds
`requestId`, which matches that response's
[`Screenr-Request-Id`](data-and-access.md#client-headers) header and the ID in
an iPhone app error report:

```sh
journalctl --namespace=+screenr-web -u screenr-web --since '1 day ago' --no-pager | grep '"requestId":"REQUEST_ID"'
```

Every failure prints its line, even when its
[Sentry report is folded](#failure-reports-in-sentry) into a count, so the
journal has a line for each request ID that a member reports. During an
outage the journal gets one line per failed request, within the
namespace's 128 MB, while Sentry gets each kind
of failure, such as `request failed` for one action, error class, and code, at
most once an hour.

A request whose client closes its connection before the server reads its
whole body, as when a member closes a page during a write, logs neither
`request failed` nor `auth endpoint failed`. Node fails the body's read with
`ECONNRESET`, and Next aborts the request's signal, so the server knows the
client left and no one receives the answer
([issue #859](https://github.com/jubishop/screenr/issues/859)).

The `catalog` events print at most once per request: one API request or
member page load that meets the same catalog failure many times, such as a
title page's details, trailer, and availability lookups during a TMDB outage,
prints one line. TMDB 404s are not failures. A `catalog token rejected` line
means the token was revoked, expired, or suspended: replace `TMDB_READ_TOKEN`
in `app.env` and restart `screenr-web`. A `catalog response invalid` line
means TMDB answered without the fields Screenr reads, for one title or, after
a TMDB contract change, for every lookup of that kind. Its stack frames locate
the check that rejected the answer. A line with `part` instead names the piece
of otherwise usable details that Screenr couldn't read: the details were
stored, but for `release_dates` the release status keeps its last dates and
the details refetch after five minutes, for `content_ratings` the title
keeps its last rating, for `external_ids` its last Wikidata item, for
`credits` its last cast and crew, and for `videos` its last trailer. The
`wikidata` events print at most once per request, too. They leave the title
page's Rotten Tomatoes link as it was, and the lookup waits five minutes.
When every share from one site logs `shared page failed`, the site blocks
the server, as `status` 403 shows, or changed its markup, as `no IMDb ID` or
`no heading` shows, and its shares give only a search until
`src/server/shared-links.ts` is fixed.

A Better Auth callback failure still gets Better Auth's own answer, such as
success for a code request whose email was never queued. When the failure
ends the request, as in an email code sign-in whose account creation fails,
it logs only `auth callback failed`, not `auth endpoint failed` as well. An
`auth endpoint failed` line reports an error from Better Auth's own code, such
as a database error in its adapter while it checks a sign-in code
([issue #415](https://github.com/jubishop/screenr/issues/415)). Better Auth's
router rethrows it (`onAPIError.throw`), so neither its router library,
better-call, nor Next prints the error itself, whose message and PostgreSQL
detail can quote the failing row. Beside these lines, Better Auth prints its
own line, such as `ERROR [Better Auth]: Failed to run background task:` for a
callback failure it catches. Screenr's `logger.log` prints only Better Auth's
message, never the error passed with it. A few messages name a value from
the request, such as an untrusted origin or callback URL.

An error that Better Auth catches and answers itself logs `auth failure
caught` ([issue #414](https://github.com/jubishop/screenr/issues/414)).
Better Auth passes the error to `logger.log` at `error` level, beside its
message, and Screenr logs the error's fields as for any failure. A database
error while a Google or Apple sign-in finds or creates the account ends an
OAuth callback in a redirect with `?error=` and an ID token sign-in in an
error answer, such as 401 `OAUTH_LINK_ERROR`. A failed session read answers
500 `FAILED_TO_GET_SESSION`, or 401 in `/link-social`'s session check, and a
failed sign-out still answers success. When Screenr itself reads the session,
as `/api/screenr` and `/api/photos` requests and member pages do, the line
names no `endpoint`, and the request's own `request failed` or `route failed`
line follows with an `APIError` whose `cause` names the same error, which
Better Auth keeps there since 1.7.12. In an `/api/screenr` request, both lines
carry its `requestId`. A callback failure that Better Auth catches logs only
`auth callback failed`. A hook matcher that throws, which ends in a 500 that
Better Auth's router answers without `auth endpoint failed`, logs `auth
failure caught` with the matcher's error.

`auth failure caught` covers every error Better Auth logs at `error` level
except three: an `APIError`, which is Better Auth's deliberate answer; a
callback failure already logged; and the error Better Auth raises when an
OAuth callback brings a state it can't use, because it is unknown, already
used, expired, or from another browser. A client causes that one, as a
repeated callback or a bot does, so it prints only Better Auth's
`Failed to parse state` line. Issue #414 left this choice to its
implementation, which settled it on 2026-11-01 from Better Auth 1.7.10's code:

- **Client errors:** the state error is the only client-caused error that
  reaches `error` level with an error object. `State not found` passes the
  callback's `error` parameter, a rejected authorization code passes Google's
  reply as a plain object (see `google client rejected` below), and Better
  Auth's router answers a malformed callback query with 400 before
  `INVALID_CALLBACK_REQUEST` can log a parse error.
- **Server failures:** they arrive in more classes than `DatabaseError` and
  Node system errors, such as pg's own `Error` for a lost connection or the
  five-second connection timeout, Better Auth's `BetterAuthError` for
  duplicate account identities, and a `TypeError` for a failed fetch to
  Google's token endpoint.
- **Rejected alternatives:** logging only `DatabaseError` and Node system
  errors would miss those, and matching Better Auth's messages would break
  when it rewords one. Screenr recognizes the state error by its
  `BetterAuthError` name and its code, such as `state_mismatch`, which the
  production build keeps; the build renames Better Auth's classes.

A web Google sign-in returns to Better Auth's OAuth callback, which exchanges
the code at Google's token endpoint. When Google rejects the exchange, Better
Auth logs Google's JSON reply, with the HTTP status and status text added, as
a plain object, then redirects with `?error=invalid_code`
([issue #441](https://github.com/jubishop/screenr/issues/441)). Most
rejections come from the client, such as an expired or already used code
(`invalid_grant`), and log nothing. `invalid_client` or `unauthorized_client`
(RFC 6749) means Google refused Screenr's own web client, as for a wrong,
rotated, or deleted `GOOGLE_CLIENT_SECRET`, and logs `google client rejected`
with the status and that code, never Google's `error_description` or anything
else from the reply. The iPhone app's ID token sign-in uses no secret and
keeps working, so it can hide this outage; the worker's
[hourly check](#google-client-check) logs the same line without waiting for
a sign-in. A deleted client fails earlier: Google shows `deleted_client` on
its own authorization page, which never returns to Screenr, so the sign-in
logs nothing. Screenr reads the
reply only at the callback for Google. Apple's callback answers 404 before it
exchanges anything
([data and access](data-and-access.md#native-sign-in)).

For a Resend reply, `email delivery failed` adds the HTTP `status` and the
`provider` error name, such as `daily_quota_exceeded` or `invalid_api_key`.
For an APNs reply, `push delivery failed` adds the HTTP `status` and APNs'
`reason`, such as `ServiceUnavailable` or `InvalidProviderToken`; a `final`
failure drops that push. Other failures of both events, and the other
events, add error fields:

- `error`: the class, such as `DatabaseError`, `TypeError`, or
  `DOMException`, and `name` when it differs, such as `TimeoutError`.
- `code`: a PostgreSQL SQLSTATE, such as `23505`, or a Node system error
  code, such as `ECONNREFUSED`. Look up SQLSTATEs in the
  [PostgreSQL error codes](https://www.postgresql.org/docs/current/errcodes-appendix.html).
- `constraint`, `table`, and `column` when PostgreSQL reports them.
- `stack`: up to 12 frames. Web frames point into the release's compiled
  `.next/server` files. Fetch failures have none.
- `cause`: the class and code of the underlying error, such as the network
  error behind a failed fetch.

A `google photo copy failed` reason is `status` (Google replied with another
HTTP status), `redirect` (a redirect left Google's image hosts or exceeded
three), `too large` (over 200 KB), `not an image`, or `error` with error
fields, such as a timeout.

Logs never include error messages, PostgreSQL details, page paths, request
bodies, email addresses, email content, device tokens, cookies, or keys.
Messages and details can quote the values that failed. `email_job.last_error`
keeps a short message until cleanup deletes the expired job, and
`push_job.last_error` keeps the APNs status and reason or the error code
until the push is sent or expires.

Next prints its own line for an error that reaches `route failed`, just
before that line, and its standalone server has no setting that stops it. In
production, `register` in `src/instrumentation.ts` makes `console.error`
print any error object as the error fields above, so Next's line reads `⨯`
and the same fields as JSON, without the message or PostgreSQL detail
([issue #428](https://github.com/jubishop/screenr/issues/428)). That covers
any library that prints an error object. Text printed as a string, such as
Better Auth's own lines, prints as it is. To read a message, reproduce the
failure locally, where development prints whole errors.

In production, Next hands a failed page render's error to `onRequestError`
twice, once as the render throws it and again as it crosses a React server
boundary, though it prints its own line only once. The hook logs each error
object once, so one failed render prints one `route failed` line and sends
one Sentry report
([issue #453](https://github.com/jubishop/screenr/issues/453)). Another
failure, even with the same fields, prints its own line.

#### Google client check

The worker checks Screenr's web Google client at most once an hour, so a
broken `GOOGLE_CLIENT_SECRET` raises `google client rejected` before a
member's web Google sign-in fails
([issue #458](https://github.com/jubishop/screenr/issues/458)). Its
periodic cleanup, which runs on its first pass after each start and about
once a minute after that, exchanges a dummy code at Google's token endpoint
with `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and the registered callback,
`BETTER_AUTH_URL` followed by `/api/auth/callback/google`. Each deploy
restarts the worker, so the first check covers the settings it starts with.
Google authenticates the client before it reads the code:

- **`invalid_grant`:** the client works, and nothing is logged.
- **`invalid_client` or `unauthorized_client`:** `screenr-worker` logs
  `google client rejected` with the HTTP `status` and that code as `reason`,
  never Google's `error_description` or anything else from the reply. Sentry
  gets it as it gets other failure lines.
- **Anything else:** another reply, a timeout after 10 seconds, or a network
  failure says nothing about the client, logs nothing, and waits for the
  next hour's check, as a failed check also does.

Without `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET`, the web has no Google
sign-in and the worker checks nothing. On 2026-11-01 a wrong secret for
Screenr's web client and an unknown client ID each answered
`401 invalid_client` for a dummy code at Screenr's callback, while a redirect
URI that breaks Google's policy, such as one on `example.test`, answered
`400 invalid_request` before Google checked the client. Whether Google's
token endpoint answers `invalid_client` for a deleted client is unverified.

When the line appears, put the web client's current ID and secret from
Google Cloud project `screenr-69420` in `app.env` and its
[working copy](#encrypted-backups-and-restore-check), then restart
`screenr-web` and `screenr-worker`. The worker's first pass checks the new
settings. To find the line:

```sh
journalctl --namespace=+screenr-web -u screenr-web -u screenr-worker --since '1 day ago' --no-pager | grep '"event":"google client rejected"'
```

**Decision — 2026-11-01:** check from the worker's periodic cleanup, at most
once an hour, and not from activation. Settled by the coordinator of
an agent issue run as routine in
[#458](https://github.com/jubishop/screenr/issues/458); the user may
override it.

**Why:** the worker already runs periodic cleanup and restarts with each
deploy, so it checks a newly deployed configuration at once and also catches
a secret rotated or deleted in Google Cloud between deploys. Activation
belongs to the deploy kit, and changing it blocks deploys until the kit is
installed over SSH.

**Tradeoff:** a broken client is noticed up to an hour after it breaks, and
each worker start adds a check, at one request each.

#### Worker outages

The worker's email, push, and report alert loops each run a pass about once
a second
([issue #358](https://github.com/jubishop/screenr/issues/358)). During an
outage, such as a PostgreSQL restart, every pass fails, so each failed pass
in a row doubles the loop's pause, from 2 seconds up to 30. Each loop logs
`worker failed` for the first failure of each kind in a run, by error class
and code, and repeats a kind only once an hour while it lasts. `failures`
counts the failed passes in a row so far. Each of these lines also goes to
Sentry, without the [folding](#failure-reports-in-sentry) that other lines
get. When a pass succeeds again, the loop prints how many failed, on
standard output, and returns to its one-second pause:

```sh
journalctl --namespace=+screenr-web -u screenr-worker --since '1 day ago' --no-pager | grep '"event":"worker'
```

```json
{"event":"worker recovered","failures":14}
```

Each loop's periodic cleanup, which runs on its first pass and every 60th,
about once a minute, stays outside that count
([issue #577](https://github.com/jubishop/screenr/issues/577)): the email
loop's [cleanup steps](running-screenr.md#email-worker), and the push and
report alert loops' deletes of their expired jobs. Each step runs on its own: one that fails, such as a
delete that a schema change broke, logs `worker cleanup failed` with its
`step` name, and the next step still runs. The pass doesn't fail, so
delivery and the one-second pause go on. That line is
[folded](#failure-reports-in-sentry) like other lines, so a step that fails
every minute reaches Sentry once an hour while the journal keeps every line.
Before, such a step started a new run of failures every minute and stopped
the steps after it. The email loop cleans up after it delivers, so during an
outage its failed passes skip the cleanup; the push and report alert loops
delete expired jobs before they send, so an outage also logs each of those
steps' failures.

When PostgreSQL ends a pooled connection, the web and the worker log
`database connection failed` instead of stopping, and the pool opens a new
connection for the next query. An activity email whose content fails to load
still records the attempt and waits for its retry, so it can't hold up the
emails behind it.

### Failure reports in Sentry

With `SENTRY_DSN` set in `app.env`, `src/server/log.ts` also sends failure
lines, folded by kind as described below, to the `screenr-server` Sentry
project ([issue #223](https://github.com/jubishop/screenr/issues/223)), under the
[Sentry decision](ios-app.md#sentry-for-the-app-and-the-server--2026-10-13).
Web and worker failures both report, because both log through it. It posts a
Sentry envelope over HTTPS and uses no Sentry package. Without a DSN, failures
go only to the journal. Restart `screenr-web` and `screenr-worker` after
setting or changing the DSN.

Sentry gets each kind of failure at most once an hour
([issue #399](https://github.com/jubishop/screenr/issues/399)). A kind is
the line's `event` and every field but `requestId` and `stack`, such as its
`action` or `route`, `error`, and `code`. The first failure of a kind reports
at once and opens an hour for that kind. Later failures of the kind in that
hour are folded: each still prints its line, but none is sent. When the hour
ends, Sentry gets the latest folded failure with `folded`, the number folded
since the kind's last report, and another hour opens. An hour that folds
nothing closes, so the kind's next failure reports at once. A failure of
another kind, such as another action, error class, or code, reports at once.

During a database outage, then, each kind of failed poll reports when the
outage starts, once an hour while it lasts, and with its remaining count
within an hour after it ends, however many clients poll. Before, each open
client sent about 20 events a minute for each of its pollers. The timers
never keep a process running, so a restart drops a pending count; the
journal still has every line.

These lines still report every time:

- `worker failed`: the worker's loops already log a kind once per run of
  failures and then hourly ([worker outages](#worker-outages)). Folding would
  hold back a new run's first failure of a kind that an earlier run reported
  within the hour.
- Lines with a field that changes each time, such as `job` and `attempt` in
  the worker's delivery failures or `user` in `google photo copy failed`:
  each line is its own kind. Their retries and backoff bound them.
- `worker crashed`: each crash ends its process, which drops the fold, so
  every crash reports. The worker's restart wait, which grows to 5 minutes in
  a crash loop, bounds them, as the [crash check](#crash-check) describes.

The hour comes from these numbers, checked on 2026-11-01:

- **Quota:** Sentry's smallest plan, the free Developer plan, includes 5,000
  errors a month ([pricing](https://sentry.io/pricing/)), and an
  organization's projects share its quota: here `screenr-server`,
  `screenr-ios`, and `podhaven`. The organization accepted 52 errors in the
  30 days before, so nearly all of the quota is headroom for outages.
- **Kinds in an outage:** a PostgreSQL restart fails requests with a few
  error kinds, such as `57P01` when PostgreSQL ends connections, `57P03`
  while it starts, and refused or timed-out connections. They multiply by
  the two pollers' actions, `screen` and `notifications`, and by the other
  actions and pages members open.
- **Bound:** with 20 kinds, an outage shorter than an hour sends at most 40
  events, each kind's first report and its folded count, and a day-long
  outage about 500, a tenth of the quota. A 10-minute window would send
  about 2,900 a day, and a 5-minute one about 5,800, more than the quota.
  The issue estimated 2,000 to 3,600 events, unfolded, for three members
  through a 30-minute outage. An hour also matches the worker's hourly
  repeat.

The event carries only the failure line:

- **Exception:** the `error` class as its type. The line's `event`, such as
  `request failed`, takes the place of the error message. A failure without an
  error uses its `event` as the type.
- **Stack trace:** the line's frames, with paths relative to the release.
- **Tags:** `event`, and `request_id` from the line's `requestId` field.
- **Failure context:** every field of the line except `stack`, plus
  `folded` in a folded report.
- **Environment:** `NODE_ENV`, which is `production` on the host.
- **Release:** the full Git revision of the release that sent it, which the
  process reads once at start from `REVISION` in the release directory, its
  working directory
  ([issue #614](https://github.com/jubishop/screenr/issues/614)). Sentry
  creates each release from the first event that names it, so the deploy
  neither creates releases nor needs a Sentry token. A checkout has no
  `REVISION`, so a report from tests or development names no release.

A folded report's `request_id` names the latest folded failure, and its
time is when the hour ended. The earlier failures it counts are in the
journal, matched by the event and the fields of the kind:

```sh
journalctl --namespace=+screenr-web -u screenr-web --since '2 hours ago' --no-pager | grep '"event":"request failed"' | grep '"action":"notifications"'
```

Like the journal, Sentry never receives error messages or anything else the
[failure logs](#failure-logs) leave out. A request or worker pass never waits
for Sentry, and a failed send never fails it. When a send fails or takes more
than 10 seconds, the service prints a `sentry report failed` line. It has
`status` for a Sentry reply, such as 429; `reason` `invalid DSN`; or error
fields for a network failure.

To confirm reporting, send a test failure from the active release:

```sh
echo 'const { logFailure } = await import("./src/server/log.ts"); logFailure("sentry check", { requestId: "sentry-check" }, new Error("check"));' |
  python3 -I /usr/local/lib/screenr-deploy/run-release-script /opt/screenr/current --import tsx --input-type=module -
```

It prints the failure line, and a `sentry report failed` line if the send
fails. The `screenr-server` project then shows an `Error: sentry check` issue
tagged `request_id:sentry-check`, whose event's release is the revision in
`/opt/screenr/current/REVISION`.

## Old hostname redirect

The `screenr.jubishop.com` site in `ops/Caddyfile` answers every request with
a permanent 308 redirect to the same path and query on `https://screenr.club`,
so old shared invitation and title links keep working. Requests to the old
host never reach the application. The redirect sends `Cache-Control: no-store`,
so browsers do not cache it.

Keep the old proxied DNS record and its origin certificate at
`/etc/caddy/certs/screenr.pem` and `/etc/caddy/certs/screenr.key`; TLS must
succeed before a browser can follow the redirect. The old Google callback
registration also stays in place, unused. No cleanup is scheduled. Production
sets `BETTER_AUTH_URL=https://screenr.club`; the registered callbacks are in
[provider configuration](running-screenr.md#provider-configuration).

The one-time move finished when issue #9 closed on 2026-09-07. Its
[cutover procedure and decision](archive/domain-cutover.md) are archived.

## Encrypted backups and restore check

The bundle's [backups](vps-service/README.md#backups) dump the database each
day and before each deployment, keep it encrypted in a private R2 bucket, and
check it. Its [backup provisioning](vps-service/README.md#backup-provisioning)
sets them up, with the values in `ops/backup.env.example`. The existing
DNS/Access Cloudflare token cannot provision R2 and must not be copied to this
server. Store a recoverable copy of the random `RESTIC_PASSWORD` outside the VPS
before initializing the repository. Losing this password loses the backups.

**Decision — 2026-10-12, changed 2026-11-08:** Keep copies of the
production secrets off the VPS in two places:

- **Working copy:** `~/.config/screenr/` on the owner's Mac, in two files.
  `production.env` mirrors `/etc/screenr/app.env`, including
  `BETTER_AUTH_SECRET`, the Resend and TMDB keys, the Google client secret,
  and the Apple keys, including the APNs key in `APNS_PRIVATE_KEY`.
  `backup.env` mirrors `/etc/screenr/backup.env`, including the restic
  repository, `RESTIC_PASSWORD`, and the R2 keys. Both files are mode 0600.
- **Home repository:** the owner's private home repository already tracks
  `~/.config/screenr/`, so its GitHub remote also holds both files.

The [restore runbook](restore-and-patching.md#production-secrets) restores
secrets from these copies. Whenever a production secret changes, update the
server and every copy together, and have the runbook
[check them](restore-and-patching.md#check-the-copies) against the server
before relying on them.

**Why:** The owner already kept the files in `~/.config/screenr/`, which
the private home repository tracks, matching other projects on the same Mac.
On 2026-11-08 the user dropped the 1Password copy that was added on
2026-10-12: the home repository's GitHub remote already holds a copy apart
from the Mac. The Screenr documents left in 1Password are no longer updated,
and restores don't use them.

**Updated — 2026-11-16:** The shared alert lines change only in the Mac's
`~/.env`, not on the server or in a copy: `RESEND_API_KEY`,
`PUSHOVER_API_KEY`, and `PUSHOVER_USER_KEY` in `app.env`, and
`RESEND_API_KEY` and `BACKUP_ALERT_TO`, from `~/.env`'s `EMAIL_TO`, in
`backup.env`. vps-infra's
[alert settings sync](https://github.com/jubishop/vps-infra/blob/main/docs/alert-env-sync.md)
copies them into both server files and both Mac copies whenever `~/.env`
changes, and daily, changing only those lines' values and keeping every
other byte, each line's quotes, and the file's owner and mode, so each server
file and its copy stay byte-identical. After rewriting `app.env` it runs
`systemctl try-restart screenr-web.service screenr-worker.service`; the
units that read `backup.env` are one-shot and read it at each start, so it
restarts nothing for that file. It leaves `SCREENR_OWNER_EMAIL` alone: it
names the account that reviews reports, which also receives their emails,
not a copy of `EMAIL_TO`. For those lines only, this supersedes updating the
server and every copy together. The owner decided in
[vps-infra#43](https://github.com/jubishop/vps-infra/issues/43) that each
app keeps its own env files, each holding a copy of `~/.env`'s shared alert
keys, and that a rotation in `~/.env` reaches every copy with no manual step.

Before trusting new backups, start `screenr-backup.service`, then
`screenr-restore-check.service`, `screenr-backup-age.service`, and
`screenr-backup-size.service`, and read their journals. A restore check first
fails when the newest snapshot is more than 30 hours old, so stopped backups
cannot pass by restoring an older snapshot. It then reads the encrypted
repository and restores the newest dump into a uniquely named temporary
database, which it drops. The `verifyQuery` setting must return a positive
number there: it counts the restored profiles, so a restore with none fails,
and also reads `comment` and calls the access function `screenr_can_read`, so
a restore without either fails too. Profile photos live in PostgreSQL, so each
dump and restore includes them
([profile photos](data-and-access.md#profile-photos)). To restore
production itself, follow the
[restore runbook](restore-and-patching.md#restore-on-the-existing-host).

Snapshots hold the dump as `/var/lib/screenr-backup/database.dump`, or as
`screenr.dump` when taken before the
[shared deploy kit](#shared-deploy-kit--2026-12-21) deployed.

Backups run daily around 05:00 PDT / 04:00 PST, the restore check weekly on
Saturdays around 07:00 PDT / 06:00 PST, the stale-backup check daily around
12:00 PDT / 11:00 PST, and the [storage check](#backup-storage-warning) every
six hours. Timers catch up after downtime. After each successful backup, the
job forgets snapshots outside the
[accepted retention](#backup-storage-warning) and prunes their data. The
schedules were chosen during implementation under the
[initial backup scope](application-stack.md#initial-backup-scope--2026-09-05);
formal recovery targets remain deferred.

R2's free allowance is shared with other account usage. Check total account
storage and request usage before enabling backups and as they grow. Keep this
deployment within the existing allowance; do not enable a paid upgrade or buy
more VPS capacity without a new decision. Restic retention does not itself
enforce an account-wide spending cap.

### Account deletion and backups

[Account deletion](data-and-access.md#account-deletion) erases a member from
the live database at once. Snapshots taken earlier still hold their data,
encrypted in R2, until [retention](#backup-storage-warning) forgets them:
seven daily and four weekly snapshots, so about a month after the deletion.
Nothing edits existing snapshots. The
[privacy policy](https://screenr.club/privacy) tells members this.

The weekly restore check restores into a temporary database and drops it, so
it never brings a deleted account back. A production
[restore](restore-and-patching.md#restore-on-the-existing-host) from a
snapshot taken before a deletion would bring that account back. Screenr keeps
no list of deleted accounts; each deletion leaves a journal line naming the
user ID instead, and the runbook's
[repeat account deletions](restore-and-patching.md#repeat-account-deletions)
step uses those lines to erase the accounts again.

**Decision — 2026-12-13:** `screenr-web` logs to its own journal namespace,
`screenr-web`, kept 40 days with its own 128 MB cap, so its deletion lines
last as long as the oldest snapshot
([#586](https://github.com/jubishop/screenr/issues/586)).

**Why:** The host's main journal, which the other services share, keeps
14 days and 512 MB, set by vps-infra's
[`ops/journald/60-retention.conf`](https://github.com/jubishop/vps-infra/blob/main/ops/journald/60-retention.conf).
On 2026-12-13 its oldest line was from 2026-11-30, so a restore from a
snapshot more than about 14 days old would have brought back every account
deleted between that snapshot and the journal's oldest line, and the runbook
could only detect it. The
[2026-10-13 decision](product-brief.md#account-deletion--2026-10-13) to keep
no list of deleted accounts rules out a durable list outside the database. A
namespace of its own, as trading's web app has, changes no other application's
logs.

**Rejected alternatives:** Documenting the 14-day limit and accepting it, and
raising the whole host's journal retention in vps-infra.

**Updated — 2026-12-21:** The [shared deploy kit](#shared-deploy-kit--2026-12-21)
puts all of Screenr's own output in this namespace, the worker's and the
backup and alert jobs' too. The host files' jobs still log to the main
journal, as systemd's messages about every unit do.

The `journal` setting names the namespace and its limits, which the bundle
writes to `/etc/systemd/journald@screenr-web.conf`, restarting the
namespace's journald after a change:

- `retention` 40 days: the oldest weekly snapshot is up to about 35 days old,
  plus a margin.
- One file a day: journald deletes a whole archived file once its first
  line is older than the retention, and never the file it writes. With
  the default month-long files, the namespace would hold as little as 10 days
  for part of each month; on the host, trading's namespace, set to 14 days,
  still held 22 days in its one file on 2026-12-13. Daily files keep at least
  39 days.
- `maxUse` 128 MiB: the web logs about 1.4 MB a month, and each day's
  file takes under 1 MB of disk, so the cap leaves ample room for an
  outage's flood. The runbook's check still catches lines a flood rotated
  out.
- No forwarding to syslog, so `/var/log/syslog` keeps no copy without these
  limits.

The namespace also keeps the web's and worker's failure lines, which hold
request IDs but no member content, 40 days instead of 14. Read it with
`journalctl --namespace=+screenr-web -u screenr-web`: the `+` adds the main
journal, which keeps systemd's own messages about the unit and a unit's
lines from before it moved, for the 14 days it keeps anything.

### Run time limits

[Issue #119](https://github.com/jubishop/screenr/issues/119) bounds the
backup jobs and migrations, so a stalled R2 connection or a stuck lock cannot
hold the deploy lock indefinitely. The bundle's backup, which a deployment
waits for, and each activation command stop after 15 minutes, inside the
deploy job's 20-minute limit, after the upload. Backups currently take
seconds. A job that passes its limit fails with the result `timeout`, which
starts the [failure alert](#failure-alerts), and a timed-out backup fails the
deployment before anything changes. A deployment during the weekly restore
check waits for that check's repository lock instead of failing.
[Migrations](data-and-access.md#schema-migrations) bound their lock waits and
statements.

### Backup storage warning

**Decision — 2026-09-25:** Keep seven daily and four weekly snapshots. After
each successful backup and prune, measure the entire dedicated R2 bucket and
email the owner through Resend when it exceeds 1 GB (1,000,000,000 bytes).
Send one warning while usage remains above the threshold. Rearm only after a
successful measurement below it. Equality neither starts nor clears a warning.
Backups continue. The owner wants notice of growth before backup costs become
material; reducing retention to one snapshot was considered and withdrawn.

**Decision — 2026-10-12:** Run the size monitor as its own unit and timer
instead of inside the backup job. Its failures then never fail the backup that
deployment requires, and [failure alerts](#failure-alerts) report them. This
supersedes measuring inside the backup job after each backup and prune.
[Issue #121](https://github.com/jubishop/screenr/issues/121) tracks the work.

**Why:** A temporary Resend or network error on the day backups passed 1 GB
would fail the backup job. The next daily run came after the 23-hour retry
window, so the warning would need manual reconciliation, and every deployment
would fail until then although the backups themselves succeeded.

**Rejected alternative:** Retrying pending warnings from the backup unit.

The [bundle's size check](vps-service/README.md#backup-storage) does both,
with the `warnAbove` setting at 1 GB. `screenr-backup-size.timer` starts it at
00:30, 06:30, 12:30, and 18:30 UTC, each up to 10 minutes late. The 12:30 UTC
run, 05:30 PDT / 04:30 PST, measures after the daily backup. Six hours keeps
automatic retries well within the 23 hours after which an uncertain delivery
stops retrying, since Resend retains its idempotency keys for
[24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys)
(verified September 25, 2026), and limits a persistent failure to four alerts
a day. The measurement is a warning, not a billing limit: R2's allowance and
billing apply to the whole account.

The check, like every alert, reads `EMAIL_FROM`, `RESEND_API_KEY`, and
`BACKUP_ALERT_TO` from the root-owned, mode-0600 `/etc/screenr/backup.env`.
Set `EMAIL_FROM` to the verified Screenr sender. The other two are copies of
the Mac's `~/.env`, which vps-infra's
[alert settings sync](https://github.com/jubishop/vps-infra/blob/main/docs/alert-env-sync.md)
keeps: `RESEND_API_KEY`, its shared sending-only key, and `BACKUP_ALERT_TO`,
its `EMAIL_TO`. Change them only in `~/.env`, as the
[secrets decision](#encrypted-backups-and-restore-check) notes. Keep the
owner's recipient private.
