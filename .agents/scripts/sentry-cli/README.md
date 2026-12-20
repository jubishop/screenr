# Sentry helper response contracts

The `analyze-sentry-issue` and `analyze-sentry-feedback` skills share these
helpers, adapted from PodHaven's. They read Sentry organization
`artisanal-software` through the installed, authenticated `sentry` CLI,
verified with version 0.45.0, and accept only Screenr's projects,
`screenr-ios` and `screenr-server`.

| Helper | Reads |
| --- | --- |
| `fetch_issue_bundle.sh` | An error issue, representative events, and tag distributions |
| `fetch_feedback_bundle.sh` | A `screenr-ios` feedback item, its event, activity, notes, and attachments |
| `download_event_attachments.sh` | An event's attachment list, and the attachments named |
| `search_related_errors.sh` | Error events in both projects that match a query in a time window, or a feedback bundle's member and its log tails' failed calls near the submission |
| `fetch_server_journal.py` | The `screenr-web` and `screenr-worker` journal for a time window, over SSH |
| `summarize_log_tails.py` | The log tails that feedback attaches, around the time it was sent |
| `summarize_metrickit_diagnostic.py` | The raw MetricKit diagnostic that a MetricKit event attaches; Screenr's dSYM for it, which `bin/upload-ios-symbols` uploads ([symbols](../../../ios/README.md#symbols)); and, for frames that MetricKit gives only by binary UUID, whether Sentry's debug files name that binary Screenr |
| `find_tracking_issues.py` | The GitHub issues that track one Sentry issue or feedback item |

Each helper's `--help` gives its usage, and each Python helper's gives its
whole contract.

`close_sentry_issue.sh`, the closeout, is the one helper that changes Sentry:
it resolves an issue or feedback item, resolves a `screenr-ios` issue in its
fixing commit on `main` with `--commit`, or archives it with `--archive`,
then reads it back and fails unless Sentry recorded the closure.

Each helper that saves evidence writes it to a fresh path that the caller
names. Keep those paths outside the repository: they hold Sentry data and
journal lines, which can identify members.

## Sentry API envelope

`sentry api <endpoint> --json` returns an HTTP response envelope with an integer
`status`, a `statusText`, and a `body`. `sentry_api_json` in `lib.sh` requires a
successful CLI exit, a 2xx HTTP status, and the expected endpoint payload type.
It writes only the validated `body` to the destination. Bare API arrays,
malformed JSON, missing fields, and unexpected types are errors. Diagnostics
name the endpoint without printing the response body. A tag value may be
null: Sentry counts the events without the tag, such as a signed-out app's
events without a user, under a null value, which the bundle summary shows as
`(not set)`.

## Bundle files

| File | Shape |
| --- | --- |
| `issue.json` | Native `issue view --json` object, unchanged |
| `events.json` | Native `issue events --json` object with a `data` list; feedback API fallback wraps the validated event list in `data` |
| `event_<id>.json` | Full event object, including nested `entries[].data` |
| `events_raw.json` | Validated API event list, present only for feedback fallback |
| `tags_<key>.json` | List of tag values and counts |
| `attachments.json` | List of attachment metadata |
| `activities.json` | Object with an `activity` list |
| `notes.json` | List of notes |
| `attachments/` | A feedback event's attachments, which `download_event_attachments.sh` names safely |

An error bundle reads the `environment`, `release`, `device`, `os`, and `user`
tags of a `screenr-ios` issue, and the `environment`, `release`, `event`, and
`request_id` tags of a `screenr-server` issue, whose release is the server
release's Git revision.

A feedback bundle's summary gives the submission time, release, and
environment; whether the member was signed in, from whether the event has a
`user.id`, which it leaves out; the event ID; the attachments; the activity
and note counts; and the member's message, quoted line by line. The message is
the issue's `metadata.message`, or else the event's
`contexts.feedback.message`, or else `unavailable`, never Sentry's title,
summary, or `ai_categorization` tags, which only paraphrase it.

Tag distributions, activities, and notes are optional evidence. A failed
request prints its error and an unavailable warning, omits that payload file,
and labels the evidence unavailable in the summary. Missing files do not mean
zero results. Successful empty lists are saved and reported as empty. Failures
of required attachment metadata, an attachment's download, or the feedback
fallback stop the helper. Feedback with no events stops with an explicit
diagnostic.

Native issue and explore commands have separate contracts. They do not use
the API envelope parser. Attachment download endpoints return raw bytes;
downloads bypass JSON parsing and preserve those bytes exactly. The CLI reads
a period's times without a zone as local time, so give them in UTC with `Z`,
such as `2026-11-08T20:00:00Z..2026-11-08T20:30:00Z`.

## Tracking issues

`find_tracking_issues.py --help` says which issues it trusts as tracking an
item, what it shows of each, and the states its `--states` mode gives the
pickers.

## Tests

`tests/test_sentry_cli_helpers.py` runs every helper against fake `sentry`,
`gh`, `ssh`, and `atos` commands, synthetic log tails, and synthetic MetricKit
diagnostics, and `bin/check --full` runs it. Never copy real issue fields,
feedback, journal lines, log tails, or attachment bytes, such as a member's
MetricKit diagnostic, into test fixtures.
