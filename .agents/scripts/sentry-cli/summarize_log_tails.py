#!/usr/bin/env python3
"""Summarize the log tails that feedback attaches, around the time the member sent it.

FILE is a downloaded log tail, such as app.ndjson or notifications.ndjson: one
JSON object per line with time, level, category, message, launch, and fields,
as ios/README.md#logging describes. TIME is the feedback's submission time
with a zone, such as 2026-11-09T23:50:12Z. For each file it prints its time
span and how far its last line is from TIME; the launches with lines in the
window around TIME, marking those that started with problem reports off; that
window's lines; and its failed API calls, those answered 4xx or 5xx or not at
all, with their request IDs, which the server's journal and Sentry share. A
call the app gave up on at its deadline is one, though older builds logged it
as cancelled. For the app's own log, app.ndjson, it also lists and marks the
launch the feedback came from and says when the app logged "Sending feedback".

A failed call that repeats within 15 seconds, as a screen's polls do in an
outage, prints once, with how many repeats followed and the last one's time
and request ID.

It counts unreadable lines without printing them, and replaces
control characters in what it prints. The lines hold no member content, but
the user and request IDs they print must stay out of GitHub.

With --search it then finds those failed calls' errors, the server's included,
by running search_related_errors.py on their request IDs, from an hour before
the window to an hour after it. When one Sentry query can't hold them all, it
searches for each kind of failure's first call, then for the latest. FILE must
not exist yet; it receives the matches.
"""

import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
from itertools import accumulate
import json
from pathlib import Path
import re
import subprocess
import sys

TIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})", re.ASCII)
# Terminal control characters, which an untrusted attachment could use to rewrite the output.
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")
LONGEST_VALUE = 200
# The app's own log. Any other tail is another process's, such as the notification extension's, which sends no feedback.
APP_LOG = "app.ndjson"
SENDING = "Sending feedback"
LAUNCHED = "Launched"
# The only form of request ID the server takes from the app, which a search term also holds as one token.
REQUEST_ID = re.compile(r"[\w-]{1,64}", re.ASCII)
# The longest list of request IDs a search holds, about 80 UUIDs: Sentry fails on a query of 200, and a screen that
# polls every 3 seconds through an outage logs more.
LONGEST_LIST = 3000
# What differs between a launch's failed calls of one kind. The server sends Sentry a repeated failure's first call at
# once and only folds the rest into an hourly report, and the app reports a route's unreadable answer once a launch, so
# a kind's first call is the likeliest to have an event.
CALL_FIELDS = ("request_id", "duration_ms")
# A screen polls 3 seconds after its last answer, which it awaits for up to 10. The log leaves out polls that work, so
# only a longer gap shows that a failure stopped for a while.
REPEAT_GAP = timedelta(seconds=15)
# The app cancels a read that has no answer after 10 seconds, or a share's after 20. It logs that as timed out, but
# older builds logged it as they did a read whose screen the member left. The deadline's clock can start just before the
# call's.
GAVE_UP_MS = 9_500
# How far a search reaches past the window, since the device's clock may be off; a request ID matches only its call.
CLOCK_SLACK = timedelta(hours=1)


def moment(value):
    """Parse an ISO 8601 time with a zone, or return None."""
    if not isinstance(value, str) or not TIME.fullmatch(value):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:  # Such as a 13th month.
        return None


def submission(value):
    parsed = moment(value)
    if parsed is None:
        raise argparse.ArgumentTypeError("expected a time with a zone, such as 2026-11-09T23:50:12Z")
    return parsed


def minutes(value):
    try:
        number = float(value)
    except ValueError:
        number = -1
    if not 0 <= number <= 24 * 60:
        raise argparse.ArgumentTypeError("expected minutes from 0 to 1440")
    return timedelta(minutes=number)


def text(value):
    """Show a value on one line, without control characters, and cut to a readable length."""
    shown = CONTROL.sub("?", value if isinstance(value, str) else json.dumps(value))
    return shown if len(shown) <= LONGEST_VALUE else shown[:LONGEST_VALUE] + "…"


def utc(when):
    return when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def gap(when, at):
    """Describe how far a line's time is from the submission time."""
    seconds = (when - at).total_seconds()
    size = abs(seconds)
    amount = (f"{size:.1f} s" if size < 120 else f"{size / 60:.0f} min" if size < 7200
              else f"{size / 3600:.1f} h")
    return f"{amount} {'after' if seconds > 0 else 'before'} the feedback"


def entries(path):
    """Return the file's readable lines, oldest first, and how many lines it could not read."""
    readable, unreadable = [], 0
    with open(path, encoding="utf-8", errors="replace") as stream:
        for line in stream:
            if not line.strip():
                continue
            try:
                entry = json.loads(line)
            except ValueError:
                entry = None
            when = moment(entry.get("time")) if isinstance(entry, dict) else None
            if when is None:
                unreadable += 1
                continue
            fields = entry.get("fields")
            entry["fields"] = fields if isinstance(fields, dict) else {}
            entry["when"] = when
            readable.append(entry)
    readable.sort(key=lambda entry: entry["when"])
    return readable, unreadable


def failed_call(entry):
    """Report whether a line is an API call that failed: a 4xx or 5xx answer, or none at all."""
    fields = entry["fields"]
    if entry.get("category") != "api" or entry.get("message") != "Request finished":
        return False
    status, outcome, duration = (fields.get(key) for key in ("status", "outcome", "duration_ms"))
    if status is None and outcome == "cancelled":
        return isinstance(duration, (int, float)) and duration >= GAVE_UP_MS
    return (isinstance(status, int) and status >= 400) or outcome == "failed"


def line(entry):
    fields = " ".join(f"{text(key)}={text(value)}" for key, value in sorted(entry["fields"].items()))
    return (f"{utc(entry['when'])}  {text(entry.get('level', '?'))}  {text(entry.get('category', '?'))}  "
            f"{text(entry.get('message', ''))}  {fields}").rstrip()


def failure_kind(entry):
    """Return what tells a failed call from a repeat of an earlier one."""
    return (text(entry.get("launch")), *sorted((key, text(value)) for key, value in entry["fields"].items()
                                               if key not in CALL_FIELDS))


def runs(window):
    """Group lines, oldest first, into runs: a failed call with its repeats, or any other line alone."""
    grouped, latest = [], {}
    for entry in window:
        kind = failure_kind(entry) if failed_call(entry) else None
        run = latest.get(kind)
        if run and entry["when"] - run[-1]["when"] <= REPEAT_GAP:
            run.append(entry)
            continue
        grouped.append([entry])
        if kind:
            latest[kind] = grouped[-1]
    return grouped


def repeats(run):
    """Describe a run's lines after its first."""
    if len(run) == 1:
        return ""
    last = run[-1]
    return (f"  (+{len(run) - 1} repeats until {utc(last['when'])}, "
            f"request_id={text(last['fields'].get('request_id', 'none'))})")


def summarize(path, at, before, after):
    """Print one tail's summary, and return the window's failed calls."""
    readable, unreadable = entries(path)
    print(f"{path.name}: {len(readable)} lines, {unreadable} unreadable")
    if not readable:
        return []
    first, last = readable[0]["when"], readable[-1]["when"]
    print(f"  Span: {utc(first)} to {utc(last)}; its last line is {gap(last, at)}")

    app = path.name == APP_LOG
    launches, reports_off = {}, set()
    for entry in readable:
        launch = text(entry.get("launch", "?"))
        launches.setdefault(launch, []).append(entry["when"])
        if entry.get("message") == LAUNCHED and entry["fields"].get("problem_reports") is False:
            reports_off.add(launch)
    started = [launch for launch, times in launches.items() if app and times[0] <= at]
    feedback_launch = max(started, key=lambda launch: launches[launch][0]) if started else None
    start, end = at - before, at + after
    shown = [launch for launch, times in launches.items()
             if launch == feedback_launch or any(start <= when <= end for when in times)]
    scope = "in the window or the feedback's" if app else "in the window"
    print(f"  Launches {scope}, {len(shown)} of {len(launches)}{':' if shown else ''}")
    for launch in shown:
        times = launches[launch]
        off = ", started with problem reports off" if launch in reports_off else ""
        mark = "  <- the feedback's launch" if launch == feedback_launch else ""
        print(f"    {launch}  {utc(times[0])} to {utc(times[-1])}  {len(times)} lines{off}{mark}")

    sending = [entry for entry in readable if entry.get("message") == SENDING]
    for entry in sending:
        print(f"  {SENDING}: {utc(entry['when'])}, {gap(entry['when'], at)}")
    if app and not sending:
        print(f"  {SENDING}: not in this log")

    window = [entry for entry in readable if start <= entry["when"] <= end]
    levels = ", ".join(f"{level} {count}" for level, count in
                       sorted(Counter(text(entry.get("level", "?")) for entry in window).items()))
    print(f"  Window {utc(start)} to {utc(end)}: {len(window)} lines{f' ({levels})' if levels else ''}")
    grouped = runs(window)
    for run in grouped:
        print(f"    {line(run[0])}{repeats(run)}")
    failures = [entry for entry in window if failed_call(entry)]
    print(f"  Failed API calls in the window: {len(failures)}")
    for run in filter(lambda run: failed_call(run[0]), grouped):
        entry, fields = run[0], run[0]["fields"]
        answer = f"status {fields['status']}" if "status" in fields else "no answer"
        print(f"    {utc(entry['when'])}  {text(fields.get('method', '?'))} {text(fields.get('route', '?'))}  "
              f"{text(answer)}  request_id={text(fields.get('request_id', 'none'))}{repeats(run)}")
    return failures


def search(failures, start, end, out):
    """Search Sentry for the failed calls' errors, and return the search's exit status."""
    calls = [(str(entry["fields"].get("request_id") or ""), failure_kind(entry))
             for entry in sorted(failures, key=lambda entry: entry["when"])]
    calls = [(request_id, kind) for request_id, kind in calls if REQUEST_ID.fullmatch(request_id)]
    firsts = {}
    for request_id, kind in calls:
        firsts.setdefault(kind, request_id)
    request_ids = list(dict.fromkeys([*firsts.values(), *(request_id for request_id, _ in reversed(calls))]))
    if not request_ids:
        print("No failed API call in the window has a request ID to search Sentry for")
        return 0
    lengths = accumulate(len(request_id) + 1 for request_id in request_ids)
    fitting = [request_id for request_id, length in zip(request_ids, lengths) if length <= LONGEST_LIST]
    print(f"Searching Sentry for the failed calls' errors, by {len(fitting)} of {len(request_ids)} request IDs: "
          "each kind of failure's first, then the latest", flush=True)
    period = "..".join(when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                       for when in (start - CLOCK_SLACK, end + CLOCK_SLACK))
    return subprocess.run(
        [sys.executable, "-I", str(Path(__file__).resolve().with_name("search_related_errors.py")), "--period", period,
         "--query", f"request_id:[{','.join(fitting)}]", "--tag", "request_id", "--out", str(out)]).returncode


def main():
    parser = argparse.ArgumentParser(prog="summarize_log_tails.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--at", required=True, type=submission, metavar="TIME", help="the feedback's submission time")
    parser.add_argument("--before", type=minutes, default=timedelta(minutes=10), metavar="MINUTES",
                        help="minutes of the window before TIME (default 10)")
    parser.add_argument("--after", type=minutes, default=timedelta(minutes=1), metavar="MINUTES",
                        help="minutes of the window after TIME (default 1)")
    parser.add_argument("--search", type=Path, metavar="FILE",
                        help="find the failed calls' errors in Sentry, and save them to FILE")
    parser.add_argument("files", nargs="+", type=Path, metavar="FILE")
    args = parser.parse_args()
    missing = [str(path) for path in args.files if not path.is_file()]
    if missing:
        parser.error(f"no such log tail: {', '.join(missing)}")
    print(f"Feedback sent at {utc(args.at)}")
    failures = [entry for path in args.files for entry in summarize(path, args.at, args.before, args.after)]
    return search(failures, args.at - args.before, args.at + args.after, args.search) if args.search else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except OSError as error:
        print(f"Error: {error}", file=sys.stderr)
        sys.exit(1)
