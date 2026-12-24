#!/usr/bin/env python3
"""Read the screenr-web and screenr-worker journal for one time window over SSH, read-only.

It runs only journalctl for those units on production's host, in batch mode. The
Git setting screenr.productionHost names the host, unless --host does. TIME is
UTC, such as 2026-11-08T20:14:48Z. Every line in the window goes to FILE,
which must not exist yet; keep it outside the repository, since failure lines
can carry member IDs. For each unit, it prints the time of the oldest line the
journal still keeps, saying when the window starts before it and so has lost
that unit's earlier lines: Screenr's own journal namespace keeps more days than
the main journal, which has a unit's lines from before it moved there. It also counts the window's lines, its
failure lines by event, and those whose requestId is --request-id.
It never prints a journal line. docs/deployment.md#failure-logs describes the
lines.
"""

import argparse
from collections import Counter
from datetime import datetime
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]
HOST_KEY = "screenr.productionHost"  # bin/app-store-prepare reads it too.
UNITS = ("screenr-web", "screenr-worker")
# Both log to Screenr's journal namespace; "+" adds the main journal, with their lines from before it.
JOURNAL = "journalctl --namespace=+screenr-web --no-pager -q -o short-iso-precise"
# Each precedes that unit's oldest kept line in the host's reply.
MARKERS = {f"--- {unit} ---": unit for unit in UNITS}
HOST = re.compile(r"(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9.-]*")
TIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", re.ASCII)
# The server accepts a client's Screenr-Request-Id only in this form.
REQUEST_ID = re.compile(r"[\w-]{1,64}", re.ASCII)
SEPARATOR = "--- window ---"


def utc(value):
    if not TIME.fullmatch(value):
        raise argparse.ArgumentTypeError("expected a UTC time such as 2026-11-08T20:14:48Z")
    return value


def matching(pattern, description):
    def check(value):
        if not pattern.fullmatch(value):
            raise argparse.ArgumentTypeError(f"expected {description}")
        return value
    return check


def arguments():
    parser = argparse.ArgumentParser(prog="fetch_server_journal.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", type=matching(HOST, "USER@HOST"), metavar="USER@HOST")
    parser.add_argument("--since", required=True, type=utc, metavar="TIME")
    parser.add_argument("--until", required=True, type=utc, metavar="TIME")
    parser.add_argument("--out", required=True, type=Path, metavar="FILE")
    parser.add_argument("--request-id", type=matching(REQUEST_ID, "a request ID of letters, digits, _, and -"),
                        metavar="ID")
    args = parser.parse_args()
    if args.since >= args.until:
        parser.error("--since must come before --until")
    if args.out.exists() or args.out.is_symlink():
        parser.error(f"output file must not already exist; choose a fresh path: {args.out}")
    if args.host is None:
        args.host = subprocess.run(["git", "-C", ROOT, "config", "--get", HOST_KEY], stdin=subprocess.DEVNULL,
                                   capture_output=True, text=True).stdout.strip()
        if not HOST.fullmatch(args.host):
            parser.error(f"name production's SSH destination with: git config {HOST_KEY} root@YOUR_SSH_HOST")
    return args


def remote_command(since, until):
    """Print each unit's marker and oldest kept line, a separator, then the window; every value is validated above.

    The oldest line matches only the unit's own lines: systemd's messages about
    the web stay in the main journal and could be older than its namespace's
    first line.
    """
    oldest = "".join(f"echo '{marker}'; {JOURNAL} _SYSTEMD_UNIT={unit}.service | head -n 1; "
                     for marker, unit in MARKERS.items())
    units = " ".join(f"-u {unit}" for unit in UNITS)
    return f"{oldest}echo '{SEPARATOR}'; {JOURNAL} {units} --since {since} --until {until}"


def oldest_lines(head):
    """Map each unit to the time text of its oldest kept line, or "" when it has none."""
    oldest, unit = {}, None
    for line in head.splitlines():
        if line in MARKERS:
            unit = MARKERS[line]
            oldest[unit] = ""
        elif unit is None or oldest[unit]:
            raise ValueError("unexpected line")
        else:
            oldest[unit] = line.split(" ", 1)[0].strip()
            datetime.fromisoformat(oldest[unit])
    if list(oldest) != list(UNITS):
        raise ValueError("missing unit")
    return oldest


def failure(line):
    """Return a journal line's failure fields, or None for any other line."""
    start = line.find("{")
    if start < 0:
        return None
    try:
        fields = json.loads(line[start:])
    except ValueError:
        return None
    return fields if isinstance(fields, dict) and isinstance(fields.get("event"), str) else None


def main():
    args = arguments()
    try:
        result = subprocess.run(
            ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", args.host,
             remote_command(args.since, args.until)],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        print("Error: the journal read over SSH took more than 5 minutes.", file=sys.stderr)
        return 1
    if result.returncode != 0:
        print(f"Error: the journal read over SSH failed with exit status {result.returncode}.", file=sys.stderr)
        if result.stderr:
            print(result.stderr.rstrip()[-2000:], file=sys.stderr)
        return 1
    head, separator, window = result.stdout.partition(SEPARATOR + "\n")
    if not separator:
        print("Error: the host's reply had no window separator.", file=sys.stderr)
        return 1
    try:
        oldest = oldest_lines(head)
    except ValueError:
        print("Error: the host's reply had no readable time for each unit's oldest journal line.",
              file=sys.stderr)
        return 1
    lines = window.splitlines()
    args.out.write_text(window)

    failures = [fields for fields in map(failure, lines) if fields is not None]
    print(f"Journal of {' and '.join(UNITS)}")
    print(f"  Window: {args.since} to {args.until}")
    for unit, kept in oldest.items():
        print(f"  Oldest kept {unit} line: {kept or 'none; the journal has no lines for it'}")
        if not kept or datetime.fromisoformat(kept) > datetime.fromisoformat(args.since):
            print(f"    The window starts before it, so its earlier {unit} lines are gone.")
    print(f"  Lines in window: {len(lines)}; failure lines: {len(failures)}")
    for event, count in sorted(Counter(fields["event"] for fields in failures).items()):
        print(f"    {event}: {count}")
    if args.request_id:
        matches = [fields for fields in failures if fields.get("requestId") == args.request_id]
        print(f"  Failure lines for request {args.request_id}: {len(matches)}")
        for event, count in sorted(Counter(fields["event"] for fields in matches).items()):
            print(f"    {event}: {count}")
    print(f"  Output: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
