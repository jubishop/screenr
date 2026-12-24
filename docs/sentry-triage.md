---
status: current
---

# Sentry triage in Screenr

What the `analyze-sentry-issue` and `analyze-sentry-feedback` skills need to
know about Screenr. For feedback, also read
[Sentry feedback triage](sentry-feedback-triage.md).

`screenr-ios` is the iPhone app, and `screenr-server` the web and worker
services. On the owner's Mac, `git config screenr.productionHost` prints
production's SSH destination.

## Builds and known fixes

- **App:** each event's release is
  `com.artisanalsoftware.Screenr@<version>+<build>`, built from the commit
  tagged `ios-v<version>b<build>`
  ([TestFlight releases](development-workflow.md#testflight-releases)).
  Builds after 1.0 (10) also carry that commit in their `git-commit-hash`
  tag.
- **Server:** each event's release is the full Git revision the sending
  release was built from. Events from before 2026-12-14 name none
  ([#614](https://github.com/jubishop/screenr/issues/614)).

## Request IDs across the app and the server

The app sends a `Screenr-Request-Id` with every API call, and the server
answers with the same ID, or its own when the app's is malformed. It is the
`request_id` tag of an app error captured with its request, of the app's
`http` breadcrumbs and `http.client` transactions, and of a `screenr-server`
event, and `requestId` in that event's failure context and its journal line.

Pass `--tag request_id` to `search_related_errors.py`, and search both
projects for a request's errors with `--query 'request_id:<id>'` over a
window around the event. Distribute `request_id`, and for a server issue
`event`, with `--tag` when it could tell occurrences apart, and search
earlier tracking issues by the server's `event` too. The
[iPhone app's Sentry settings](../ios/README.md#sentry), which include
AppTelemetry's `crashText: .drop`, and the
[server's failure reports](deployment.md#failure-reports-in-sentry) describe
what each side sends.

App events carry the Sentry user, an opaque Screenr user ID, only while a
member is signed in, so the `user` tag counts members. To see what else the
same app reported near the event, search errors with `--query 'user.id:<id>'`,
and the app's Sentry logs, which hold warnings and above from Release builds.
For a signed-out event, search by its trace ID instead, `trace:<id>`, which a
launch keeps outside its traced calls:

```bash
sentry explore artisanal-software/screenr-ios --dataset logs \
  --field timestamp --field severity --field message --field request_id \
  --query 'user.id:<id>' --period '<start>Z..<end>Z' --limit 100 --json
```

Start with 10 minutes on either side of the event, widen to 30 when that is
too sparse, and report the key and period. A result far from the event time
means correlation failed.

An app with [problem reports turned off](../ios/README.md#sentry) sends only
feedback, with its log tails but no breadcrumbs, so these searches find no
error or Sentry log of its own. The log tail summary marks a launch that
started that way.

## Server journal

For a `screenr-server` issue, and for app calls that got a 5xx answer or none,
read the journal around each representative event or call. It doesn't record
a 4xx answer, the server's designed response, as a failure; trace that in the
route's code instead. The journal keeps every failure line, while Sentry gets
each kind of failure at most once an hour; a report with `folded` in its
failure context counts the failures folded since the kind's last report, and
its time is when that hour ended.

```bash
python3 -I .agents/scripts/sentry-cli/fetch_server_journal.py \
  --since <start>Z --until <end>Z --request-id <id> \
  --out <dir>/journal-<event-id>.txt
```

Use a window of 10 minutes on either side of the event, or the whole hour
before a folded report. The output file also holds the lines around a
failure, such as Next's `⨯` line or Better Auth's own, and the
[failure logs](deployment.md#failure-logs) describe each event and its
fields.

## MetricKit diagnostics

Builds from 1.0.1 (7) on attach iOS's raw diagnostic to a MetricKit event
([#631](https://github.com/jubishop/screenr/issues/631)), so when an event
from one lists none, record that it failed to arrive. Without it, rebuild a
hang's tree from the `parentIndex` values of the event's `rawStacktrace`
frames. Sentry keeps the first 50 and the last 200 frames of a longer list,
so a `parentIndex` beyond the list shows the cut.

## Reporting checks

The [deployment runbook](deployment.md#failure-reports-in-sentry) checks
server reporting with a test failure, `Error: sentry check`, tagged
`event:sentry check` and `request_id:sentry-check`. An issue of only such
events is no defect: record that, with their times, and close it as
`track-sentry-findings` closes a stale build's issue.

## Tracking

- Relabel `investigation` when the findings define work: `bug` for a defect
  to fix, `improvement`, such as for diagnostics to add, or `feature`. Add any
  other `area:` label the findings implicate.
- Proposed diagnostics stay within the privacy rules of
  [Sentry](../ios/README.md#sentry) and [logging](../ios/README.md#logging)
  for the app, which may also deliver evidence as a line in the log tails,
  and of [failure logs](deployment.md#failure-logs) for the server, which may
  also deliver it to the journal.
- Write the production host as `root@YOUR_SSH_HOST`, and keep launch IDs out
  of GitHub.

### Closeout

In an error issue's closeout, replace the skills' list with the one mode that
fits where its fix ships, under the
[closeout decision](development-workflow.md#sentry-closeout):

- **`--commit`:** only for a `screenr-ios` issue whose fix ships in the
  iPhone app, with the full SHA of the commit that lands it on `main`.
- **`--resolve`:** for a `screenr-server` issue, and for a `screenr-ios` one
  that no app build fixes, such as a server fix or a stale-build recurrence.
- **`--archive`:** when the error is accepted as expected behavior.
