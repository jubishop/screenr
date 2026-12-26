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
  release was built from.
- **False fatal hangs:** app builds through 1.1 (12) can report a
  `Fatal App Hang` that never happened after iOS launches them in the
  background, as for a notification's Reply or for Siri; 1.1.1 (13) has the
  fix ([#1067](https://github.com/jubishop/screenr/issues/1067)). One is such a
  report only when its digest has both
  `no app.lifecycle breadcrumb since Sentry started` and a `Shared issue` line.
  Judge any other as a real hang, since a long session can push the breadcrumb
  out, and a stack without a `Shared issue` line can hold Screenr's own code.
  Close an issue of only such false reports as `track-sentry-findings` closes a
  stale build's issue, but while the App Store's build, which
  `bin/appstore --status` shows, lacks the fix, give `--release` that build's
  release, so a real hang there reopens it.

## Related errors and logs

The app sends a `Screenr-Request-Id` with every API call, and the server
answers with the same ID, or its own when the app's is malformed. It is the
`request_id` tag of an app error captured with its request, of the app's
`http` breadcrumbs and `http.client` transactions, and of a `screenr-server`
event, and `requestId` in that event's failure context and its journal line.

App events carry the Sentry user, an opaque Screenr user ID, only while a
member is signed in, so the `user` tag counts members. The
[iPhone app's Sentry settings](../ios/README.md#sentry), which include
AppTelemetry's `crashText: .drop`, and the
[server's failure reports](deployment.md#failure-reports-in-sentry) describe
what each side sends.

Search both projects' errors, and the app's Sentry logs, which hold warnings
and above from Release builds, by what ties them to the event:

- `request_id:<id>` finds one call's errors on both sides.
- `user.id:<id>` finds what else the same app reported, by the user ID in the
  issue digest.
- `trace:<id>` does so for a signed-out event, by the digest's trace ID, which
  a launch keeps outside its traced calls.

```bash
.agents/scripts/sentry-cli/search_related_errors.py --tag request_id \
  --query '<search>' --period '<start>Z..<end>Z' --out <dir>/errors-<n>.json
sentry explore artisanal-software/screenr-ios --dataset logs \
  --field timestamp --field severity --field message --field error \
  --field route --field request_id \
  --query '<search>' --period '<start>Z..<end>Z' --limit 100 --json
```

Start with 10 minutes on either side of the event, widen to 30 when that is
too sparse, and report the key and period. To tell an issue's occurrences
apart, make the first call for `issue:<short-id>` over `30d`, which lists the
newest 25 with their times, builds, and request IDs.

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
([#631](https://github.com/jubishop/screenr/issues/631)). Without one, rebuild
a hang's tree from the `parentIndex` values of the event's `rawStacktrace`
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

The [closeout decision](development-workflow.md#sentry-closeout) says why
Screenr resolves an issue in a commit, in a release, or plainly.
