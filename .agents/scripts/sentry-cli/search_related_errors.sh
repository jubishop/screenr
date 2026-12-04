#!/bin/bash
# Search both Screenr projects' error events in a time window via `sentry explore`.
#
# Usage:
#   search_related_errors.sh --period PERIOD --query QUERY --out FILE [--limit N]
#   search_related_errors.sh --bundle DIR --out FILE [--limit N]
#
# QUERY must also match a filter for screenr-ios and screenr-server; give
# alternatives in list form, such as request_id:[a,b]. Give range times in UTC
# with Z: the CLI reads a time without a zone as local time. FILE must not
# exist yet.
#
# --bundle reads a fetch_feedback_bundle.sh directory. It searches the member's
# errors by user.id, or by release, release-wide, when they were signed out,
# from 10 minutes before the submission to 1 minute after, widening the start
# to 30 minutes when that finds nothing, and searches the request IDs of the
# failed API calls that its log tails record in that wider window, the latest
# that fit in one query. It prints each search's window, query, and matches,
# nearest the submission first, and saves both searches to FILE.
#
# Examples:
#   search_related_errors.sh --period '2026-11-08T20:00:00Z..2026-11-08T20:30:00Z' \
#     --query 'request_id:<id>' --out "$work/request.json"
#   search_related_errors.sh --period 90d --query 'user.id:<id>' --out "$work/user.json" --limit 25
#   search_related_errors.sh --bundle "$work/bundle" --out "$work/related.json"

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${SCRIPT_DIR}/lib.sh"

PERIOD=""
QUERY=""
BUNDLE=""
OUT=""
LIMIT=25

while [[ $# -gt 0 ]]; do
  case "$1" in
    --period)
      PERIOD="$2"
      shift 2
      ;;
    --query)
      QUERY="$2"
      shift 2
      ;;
    --bundle)
      BUNDLE="$2"
      shift 2
      ;;
    --out)
      OUT="$2"
      shift 2
      ;;
    --limit)
      LIMIT="$2"
      shift 2
      ;;
    -h | --help)
      sed -n '1,25p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -n "$BUNDLE" && (-n "$PERIOD" || -n "$QUERY") ]]; then
  echo "Error: --bundle derives the window and queries; drop --period and --query." >&2
  exit 1
fi
if [[ -z "$OUT" || (-z "$BUNDLE" && (-z "$PERIOD" || -z "$QUERY")) ]]; then
  echo "Usage: search_related_errors.sh --period PERIOD --query QUERY --out FILE [--limit N]" >&2
  echo "       search_related_errors.sh --bundle DIR --out FILE [--limit N]" >&2
  exit 1
fi
if [[ -e "$OUT" || -L "$OUT" ]]; then
  echo "Error: output file must not already exist; choose a fresh path: $OUT" >&2
  exit 1
fi

# search PERIOD QUERY FILE
search() {
  sentry_cmd explore "${SENTRY_ORG}/" --dataset errors \
    --field project --field issue --field title --field timestamp --field 'user.id' \
    --field request_id --field release --field environment \
    --query "${SENTRY_PROJECT_FILTER} $2" --period "$1" --limit "$LIMIT" --json >"$3"
}

if [[ -z "$BUNDLE" ]]; then
  require_sentry_auth
  search "$PERIOD" "$QUERY" "$OUT"
  python3 -I - "$OUT" "$PERIOD" "$QUERY" <<'PY'
import json
import sys

out, period, query = sys.argv[1], sys.argv[2], sys.argv[3]
payload = json.load(open(out))
rows = payload.get("data", [])
print(f"Matched {len(rows)} events")
print(f"Period: {period}")
print(f"Query: {query}")
print(f"Output: {out}")
print()
for row in rows:
    print(
        f"  {row.get('timestamp')}  {row.get('project')}  {row.get('issue')}  "
        f"{(row.get('title') or '')[:80]}  request_id={row.get('request_id')}  user.id={row.get('user.id')}"
    )
PY
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf -- "$WORK"' EXIT

# The plan's lines: the submission time, the narrow and wide windows, the member's query and its scope,
# the failed calls' query or an empty line, how many request IDs a search could not hold, and how many
# earlier ones the query left out.
python3 -I - "$SCRIPT_DIR" "$BUNDLE" >"${WORK}/plan" <<'PY'
from datetime import timedelta, timezone
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from summarize_log_tails import entries, failed_call, moment, utc  # noqa: E402

bundle = Path(sys.argv[2])
# Values that a search term holds as one token, such as a UUID or com.artisanalsoftware.Screenr@1.0+5.
SAFE = re.compile(r"[A-Za-z0-9._@+:-]{1,200}", re.ASCII)
# The longest list of request IDs a query holds, about 80 UUIDs: Sentry's API failed on 200 of them, a 7.4 KB query,
# and a screen that polls every 3 seconds during an outage logs far more.
LONGEST_LIST = 3000

path = bundle / "events.json"
try:
    event = json.loads(path.read_text())["data"][0]
    submitted = moment(event.get("dateCreated"))
except (OSError, ValueError, LookupError, TypeError, AttributeError) as error:
    raise SystemExit(f"Error: no feedback event in {path}: {error!r}")
if submitted is None:
    raise SystemExit(f"Error: no feedback event with a readable dateCreated in {path}")
user = (event.get("user") or {}).get("id")
tags = {tag.get("key"): tag.get("value") for tag in event.get("tags") or [] if isinstance(tag, dict)}
if user:
    term, value, scope = "user.id", str(user), "the same member"
elif tags.get("release"):
    term, value, scope = "release", str(tags["release"]), "release-wide since the member was signed out"
else:
    raise SystemExit("Error: the feedback event has neither a user ID nor a release to search by")
if not SAFE.fullmatch(value):
    raise SystemExit(f"Error: the feedback event's {term} has characters that a search cannot hold")

start, wide_start, end = (submitted + timedelta(minutes=minutes) for minutes in (-10, -30, 1))
failures, skipped = [], 0
for tail in sorted((bundle / "attachments").glob("*.ndjson")):
    for entry in entries(tail)[0]:
        if wide_start <= entry["when"] <= end and failed_call(entry):
            request_id = entry["fields"].get("request_id")
            if isinstance(request_id, str) and SAFE.fullmatch(request_id):
                failures.append((entry["when"], request_id))
            else:
                skipped += 1
request_ids = list(dict.fromkeys(request_id for _, request_id in sorted(failures)))
fitting, length = 0, -1
for request_id in reversed(request_ids):
    length += len(request_id) + 1
    if length > LONGEST_LIST:
        break
    fitting += 1
left_out = len(request_ids) - fitting
request_ids = request_ids[left_out:]


def window(since):
    return "..".join(when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") for when in (since, end))


print(utc(submitted), window(start), window(wide_start), f"{term}:{value}", scope,
      f"request_id:[{','.join(request_ids)}]" if request_ids else "", skipped, left_out, sep="\n")
PY

{
  read -r SUBMITTED
  read -r NARROW
  read -r WIDE
  read -r QUERY
  read -r SCOPE
  read -r REQUESTS
  read -r SKIPPED
  read -r LEFT_OUT
} <"${WORK}/plan"

require_sentry_auth
search "$NARROW" "$QUERY" "${WORK}/member.json"
PERIODS="$NARROW"
if python3 -I -c 'import json, sys; sys.exit(bool(json.load(open(sys.argv[1])).get("data")))' \
  "${WORK}/member.json"; then
  search "$WIDE" "$QUERY" "${WORK}/member.json"
  PERIODS="${NARROW} ${WIDE}"
fi
if [[ -n "$REQUESTS" ]]; then
  search "$WIDE" "$REQUESTS" "${WORK}/requests.json"
fi

python3 -I - "$SCRIPT_DIR" "$WORK" "$OUT" "$SUBMITTED" "$QUERY" "$SCOPE" "$PERIODS" "$REQUESTS" "$WIDE" \
  "$SKIPPED" "$LEFT_OUT" <<'PY'
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from summarize_log_tails import moment, text  # noqa: E402

work, out = Path(sys.argv[2]), sys.argv[3]
submitted, query, scope, periods, requests, wide, skipped, left_out = sys.argv[4:12]
at = moment(submitted)


def rows(name):
    return json.loads((work / name).read_text()).get("data", [])


def offset(row):
    when = moment(row.get("timestamp"))
    return None if when is None else int((when - at).total_seconds())


def show(found, searched):
    print(f"  Window: {', then '.join(searched)}")
    print(f"  Matched {len(found)} events{', nearest the submission first:' if found else ''}")
    for row in sorted(found, key=lambda row: abs(offset(row)) if offset(row) is not None else float("inf")):
        seconds = offset(row)
        shown = "?" if seconds is None else "{}{}m{:02d}s".format("-" if seconds < 0 else "+", *divmod(abs(seconds), 60))
        print(f"    {shown}  {text(row.get('timestamp'))}  {text(row.get('project'))}  {text(row.get('issue'))}  "
              f"{text(row.get('title') or '')[:80]}  request_id={text(row.get('request_id') or 'none')}")


member = {"query": query, "scope": scope, "periods": periods.split(), "data": rows("member.json")}
failed_calls = {"query": requests, "period": wide, "data": rows("requests.json")} if requests else None
with open(out, "w") as stream:
    json.dump({"submitted": submitted, "member": member, "failed_calls": failed_calls,
               "skipped_request_ids": int(skipped), "left_out_request_ids": int(left_out)}, stream, indent=2)
    stream.write("\n")

print(f"Feedback sent at {submitted}")
print(f"Member's errors: {query}, {scope}")
show(member["data"], member["periods"])
if failed_calls:
    print(f"Failed calls' errors: {requests}")
    show(failed_calls["data"], [wide])
    if int(left_out):
        print(f"  Left out the {left_out} earliest request ID{'s' if int(left_out) != 1 else ''}, "
              "which would make the search too long")
elif not int(skipped):
    print("Failed calls' errors: the log tails record no failed API call in the wider window")
else:
    print("Failed calls' errors: none searched")
if int(skipped):
    print(f"  Skipped {skipped} request ID{'s' if int(skipped) != 1 else ''} that a search cannot hold")
print(f"Output: {out}")
PY
