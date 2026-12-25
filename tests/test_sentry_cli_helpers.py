"""Verify Screenr's own Sentry triage helpers against fake ssh and sentry commands and synthetic log tails."""

import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import unittest
import uuid

from _process_waits import HANG_SECONDS

ROOT = Path(__file__).resolve().parents[1]
HELPERS = ROOT / ".agents/scripts/sentry-cli"

# Records its arguments, then, as ssh, prints FAKE_SSH_OUTPUT and exits with FAKE_SSH_EXIT, and likewise as sentry. A
# failure prints the tool's own error; without a login, sentry prints this one and exits with 10.
FAKE_TOOL = r'''
import json
import os
import sys

tool = os.path.basename(sys.argv[0])
with open(os.environ["FAKE_CALL_LOG"], "a") as stream:
    stream.write(json.dumps([tool, *sys.argv[1:]]) + "\n")
sys.stdout.write(os.environ.get(f"FAKE_{tool.upper()}_OUTPUT", ""))
status = int(os.environ.get(f"FAKE_{tool.upper()}_EXIT", "0"))
if status:
    print({"ssh": "Permission denied (publickey).",
           "sentry": "Error: Not authenticated. Run 'sentry auth login' first."}[tool], file=sys.stderr)
raise SystemExit(status)
'''

# Screenr's namespace keeps more days than the main journal, with the worker's lines from before it moved there.
JOURNAL = (
    "--- screenr-web ---\n"
    "2026-10-20T19:59:59.000001+00:00 host node[1]: Ready in 120ms\n"
    "--- screenr-worker ---\n"
    "2026-11-08T19:59:59.000001+00:00 host node[2]: Worker started\n"
    "--- window ---\n"
    '2026-11-08T20:14:40.000001+00:00 host node[1]: {"event":"request failed","action":"screen",'
    '"status":500,"requestId":"request-1","error":"DatabaseError","code":"57P01"}\n'
    '2026-11-08T20:14:41.000001+00:00 host node[1]: ⨯ {"error":"DatabaseError","code":"57P01"}\n'
    '2026-11-08T20:14:42.000001+00:00 host node[1]: {"event":"request failed","action":"notifications",'
    '"status":500,"requestId":"request-2","error":"DatabaseError","code":"57P01"}\n'
    '2026-11-08T20:14:43.000001+00:00 host node[2]: {"event":"worker failed","failures":1}\n'
    "2026-11-08T20:14:44.000001+00:00 host node[2]: Started screenr-worker.service\n"
)


class SentryHelperTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="screenr sentry helpers ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.call_log = self.root / "calls.jsonl"
        self.tools = self.root / "tools"
        self.tools.mkdir()
        for name in ("ssh", "sentry"):
            tool = self.tools / name
            tool.write_text("#!" + sys.executable + "\n" + FAKE_TOOL)
            tool.chmod(0o755)

    def run_helper(self, name: str, *arguments: str,
                   extra_environment: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        return self.run_command(sys.executable, "-I", str(HELPERS / name), *arguments,
                                extra_environment=extra_environment)

    def run_command(self, *command: str,
                    extra_environment: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        environment = {key: value for key, value in os.environ.items() if not key.startswith(("FAKE_", "SENTRY_"))}
        environment.update(PATH=f"{self.tools}{os.pathsep}{environment.get('PATH', '')}",
                           FAKE_CALL_LOG=str(self.call_log), **(extra_environment or {}))
        return subprocess.run(command, cwd=ROOT, env=environment, capture_output=True, text=True, check=False,
                              timeout=HANG_SECONDS)

    def calls(self, tool: str | None = None) -> list[list[str]]:
        if not self.call_log.exists():
            return []
        calls = [json.loads(line) for line in self.call_log.read_text().splitlines()]
        return [call[1:] for call in calls if tool is None or call[0] == tool]


class ServerJournalTests(SentryHelperTests):
    def journal(self, *arguments: str, output: Path | None = None, **environment: str):
        output = output or self.root / "journal.txt"
        return output, self.run_helper(
            "fetch_server_journal.py", "--host", "root@example.invalid", "--since", "2026-11-08T20:00:00Z",
            "--until", "2026-11-08T20:30:00Z", "--out", str(output), *arguments,
            extra_environment={"FAKE_SSH_OUTPUT": JOURNAL, **environment})

    def test_journal_window_is_saved_and_counted_without_printing_lines(self) -> None:
        output, result = self.journal("--request-id", "request-1")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(output.read_text(), JOURNAL.split("--- window ---\n", 1)[1])
        self.assertIn("Oldest kept screenr-web line: 2026-10-20T19:59:59.000001+00:00\n", result.stdout)
        self.assertIn("Oldest kept screenr-worker line: 2026-11-08T19:59:59.000001+00:00\n", result.stdout)
        self.assertNotIn("earlier", result.stdout)
        self.assertIn("Lines in window: 5; failure lines: 3", result.stdout)
        self.assertIn("    request failed: 2\n    worker failed: 1\n", result.stdout)
        self.assertIn("Failure lines for request request-1: 1\n    request failed: 1\n", result.stdout)
        self.assertNotIn("DatabaseError", result.stdout + result.stderr)

    def test_journal_reads_only_the_screenr_units_in_batch_mode(self) -> None:
        _, result = self.journal()

        self.assertEqual(result.returncode, 0, result.stderr)
        [call] = self.calls("ssh")
        self.assertEqual(call[:5], ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "root@example.invalid"])
        [remote] = call[5:]
        # Both log to Screenr's namespace; "+" adds the main journal, with their lines from before it. Each
        # unit's oldest line matches only its own lines, not systemd's messages about it.
        journal = "journalctl --namespace=+screenr-web --no-pager -q -o short-iso-precise"
        self.assertEqual(remote, f"echo '--- screenr-web ---'; {journal} _SYSTEMD_UNIT=screenr-web.service | head -n 1; "
                                 f"echo '--- screenr-worker ---'; {journal} _SYSTEMD_UNIT=screenr-worker.service "
                                 f"| head -n 1; echo '--- window ---'; {journal} -u screenr-web -u screenr-worker "
                                 "--since 2026-11-08T20:00:00Z --until 2026-11-08T20:30:00Z")

    def test_journal_reads_the_host_that_git_names_without_the_option(self) -> None:
        window = ("--since", "2026-11-08T20:00:00Z", "--until", "2026-11-08T20:30:00Z")
        # Git reads these settings over the checkout's own, which on the owner's Mac names production.
        for index, (host, status) in enumerate((("root@configured.invalid", 0), ("", 2), ("-oProxyCommand=touch", 2))):
            with self.subTest(host=host):
                result = self.run_helper(
                    "fetch_server_journal.py", *window, "--out", str(self.root / f"journal-{index}.txt"),
                    extra_environment={"FAKE_SSH_OUTPUT": JOURNAL, "GIT_CONFIG_COUNT": "1",
                                       "GIT_CONFIG_KEY_0": "screenr.productionHost", "GIT_CONFIG_VALUE_0": host})
                self.assertEqual(result.returncode, status, result.stderr)
                if status:
                    self.assertIn("git config screenr.productionHost root@YOUR_SSH_HOST", result.stderr)
        [call] = self.calls("ssh")
        self.assertEqual(call[4], "root@configured.invalid")

    def test_journal_says_which_units_lost_the_windows_earlier_lines(self) -> None:
        web = "--- screenr-web ---\n2026-10-20T19:59:59.000001+00:00 host node[1]: Ready\n"
        for index, (worker, lost) in enumerate((
                ("2026-11-08T20:10:00.000001+00:00 host node[2]: Worker started\n",
                 "Oldest kept screenr-worker line: 2026-11-08T20:10:00.000001+00:00\n"),
                ("", "Oldest kept screenr-worker line: none; the journal has no lines for it\n"))):
            with self.subTest(worker=worker):
                output, result = self.journal(output=self.root / f"journal-{index}.txt",
                                              FAKE_SSH_OUTPUT=f"{web}--- screenr-worker ---\n{worker}--- window ---\n")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(lost + "    The window starts before it, so its earlier screenr-worker lines are gone.\n",
                              result.stdout)
                self.assertNotIn("earlier screenr-web lines", result.stdout)
                self.assertIn("Lines in window: 0; failure lines: 0", result.stdout)
                self.assertEqual(output.read_text(), "")

    def test_journal_rejects_unsafe_values_before_connecting(self) -> None:
        cases = (
            ("--host", "-oProxyCommand=touch", "USER@HOST"),
            ("--host", "root@host;reboot", "USER@HOST"),
            ("--since", "2026-11-08 20:00:00", "UTC time"),
            ("--since", "2026-11-08T20:00:00Z;reboot", "UTC time"),
            ("--request-id", "request-1'; reboot; '", "request ID"),
        )
        for option, value, diagnostic in cases:
            with self.subTest(option=option, value=value):
                arguments = {"--host": "root@example.invalid", "--since": "2026-11-08T20:00:00Z",
                             "--until": "2026-11-08T20:30:00Z", "--out": str(self.root / "journal.txt")}
                arguments[option] = value
                result = self.run_helper("fetch_server_journal.py",
                                         *[f"{name}={given}" for name, given in arguments.items()])
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
        _, result = self.journal("--until", "2026-11-08T19:00:00Z")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--since must come before --until", result.stderr)
        self.assertEqual(self.calls("ssh"), [])

    def test_journal_keeps_an_existing_output_file(self) -> None:
        output = self.root / "journal.txt"
        output.write_text("earlier")

        _, result = self.journal(output=output)

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("must not already exist", result.stderr)
        self.assertEqual(output.read_text(), "earlier")
        self.assertEqual(self.calls("ssh"), [])

    def test_journal_failures_stop_without_an_output_file(self) -> None:
        for index, (environment, diagnostic) in enumerate((
                ({"FAKE_SSH_EXIT": "255"}, "exit status 255"),
                ({"FAKE_SSH_OUTPUT": "partial reply\n"}, "no window separator"),
                ({"FAKE_SSH_OUTPUT": "garbled\n--- window ---\n"}, "no readable time"),
                ({"FAKE_SSH_OUTPUT": "--- screenr-web ---\ngarbled\n--- screenr-worker ---\n--- window ---\n"},
                 "no readable time"),
                ({"FAKE_SSH_OUTPUT": "--- screenr-web ---\n--- window ---\n"}, "no readable time"))):
            with self.subTest(environment=environment):
                output, result = self.journal(output=self.root / f"journal-{index}.txt", **environment)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertFalse(output.exists())

    def test_help_gives_the_window_the_output_and_the_summary(self) -> None:
        result = self.run_helper("fetch_server_journal.py", "--help")

        self.assertEqual(result.returncode, 0, result.stderr)
        for term in ("--host USER@HOST", "screenr.productionHost", "--since TIME", "--out FILE", "--request-id ID", "journalctl",
                     "must not exist", "oldest line", "never prints a journal line",
                     "docs/deployment.md#failure-logs"):
            self.assertIn(term, result.stdout)
        self.assertEqual(result.stdout.lower().count("usage:"), 1, result.stdout)
        self.assertEqual(self.calls(), [])


def log_line(time: str, message: str, level: str = "info", category: str = "app", launch: str = "launch-2",
             **fields: object) -> str:
    """One synthetic line of the app's log file, as ios/README.md#logging describes it."""
    return json.dumps({"time": time, "level": level, "category": category, "message": message,
                       "launch": launch, "fields": fields}, sort_keys=True) + "\n"


def request_line(time: str, request_id: str, level: str = "info", launch: str = "launch-2", **outcome: object) -> str:
    return log_line(time, "Request finished", level, "api", launch, method="GET", route="/api/screenr/screen",
                    request_id=request_id, **{"duration_ms": 120, **outcome})


class LogTailSummaryTests(SentryHelperTests):
    def summarize(self, files: dict[str, str], *arguments: str,
                  **environment: str) -> subprocess.CompletedProcess[str]:
        paths = []
        for name, body in files.items():
            path = self.root / name
            path.write_text(body)
            paths.append(str(path))
        return self.run_helper("summarize_log_tails.py", *arguments, *paths, extra_environment=environment)

    def searches(self) -> list[dict[str, str]]:
        """Return each Sentry search's --query and --period."""
        return [{name: call[call.index(name) + 1] for name in ("--query", "--period")}
                for call in self.calls("sentry") if call[0] == "explore"]

    def test_summary_marks_the_feedback_launch_and_lists_the_window_and_its_failed_calls(self) -> None:
        tail = (log_line("2026-11-09T22:00:00.000Z", "Registered for pushes", launch="launch-1")
                + request_line("2026-11-09T23:40:30.000Z", "request-1", status=200)
                + request_line("2026-11-09T23:45:00.250Z", "request-2", "warning", status=503)
                + request_line("2026-11-09T23:46:00.000Z", "request-3", "warning", outcome="failed")
                + request_line("2026-11-09T23:47:00.000Z", "request-4", status=404)
                + log_line("2026-11-09T23:49:59.500Z", "Sending feedback", screenshots=1)
                + log_line("2026-11-09T23:52:00.000Z", "Registered for pushes"))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("app.ndjson: 7 lines, 0 unreadable\n", result.stdout)
        self.assertIn("its last line is 2 min after the feedback", result.stdout)
        self.assertIn("    launch-2  2026-11-09T23:40:30.000Z to 2026-11-09T23:52:00.000Z  6 lines"
                      "  <- the feedback's launch\n", result.stdout)
        self.assertIn("Sending feedback: 2026-11-09T23:49:59.500Z, 0.5 s before the feedback", result.stdout)
        self.assertIn("Window 2026-11-09T23:40:00.000Z to 2026-11-09T23:51:00.000Z: 5 lines (info 3, warning 2)",
                      result.stdout)
        self.assertIn("    2026-11-09T23:45:00.250Z  warning  api  Request finished  duration_ms=120 method=GET "
                      "request_id=request-2 route=/api/screenr/screen status=503\n", result.stdout)
        window = result.stdout.split("  Window ", 1)[1]
        self.assertNotIn("22:00:00", window)
        self.assertNotIn("23:52:00", window)
        failures = window.split("Failed API calls in the window: 3\n", 1)[1]
        self.assertEqual(failures, (
            "    2026-11-09T23:45:00.250Z  GET /api/screenr/screen  status 503  request_id=request-2\n"
            "    2026-11-09T23:46:00.000Z  GET /api/screenr/screen  no answer  request_id=request-3\n"
            "    2026-11-09T23:47:00.000Z  GET /api/screenr/screen  status 404  request_id=request-4\n"))

    def test_summary_counts_unreadable_lines_and_neutralizes_control_characters(self) -> None:
        tail = ("not json\n[]\n" + json.dumps({"time": "yesterday", "message": "skipped line"}) + "\n\n"
                + log_line("2026-11-09T23:49:00.000Z", "Shown \x1b[2J", detail="x" * 300))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("app.ndjson: 1 lines, 3 unreadable", result.stdout)
        self.assertNotIn("\x1b", result.stdout)
        self.assertIn("Shown ?[2J", result.stdout)
        self.assertIn(f"detail={'x' * 200}…", result.stdout)
        self.assertNotIn("x" * 201, result.stdout)
        self.assertNotIn("not json", result.stdout)
        self.assertNotIn("skipped line", result.stdout)

    def test_summary_shows_each_file_and_how_far_an_old_tail_is_from_the_feedback(self) -> None:
        files = {"app.ndjson": log_line("2026-11-09T20:50:00.000Z", "Registered for pushes"),
                 "notifications.ndjson": ""}

        result = self.summarize(files, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("its last line is 3.0 h before the feedback", result.stdout)
        self.assertIn("Sending feedback: not in this log", result.stdout)
        self.assertIn("0 lines\n  Failed API calls in the window: 0\nnotifications.ndjson: 0 lines, 0 unreadable\n",
                      result.stdout)

        widened = self.summarize(files, "--at", "2026-11-09T23:50:00Z", "--before", "240")
        self.assertIn(": 1 lines (info 1)", widened.stdout)

    def test_summary_marks_only_the_apps_launch_as_the_feedbacks(self) -> None:
        # The app sends feedback, so another process's log never holds its launch or its "Sending feedback" line.
        files = {"app.ndjson": log_line("2026-11-09T23:49:59.000Z", "Sending feedback", launch="app-launch"),
                 "notifications.ndjson": log_line("2026-11-09T23:45:00.000Z", "Handled", launch="extension-launch")}

        result = self.summarize(files, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        app, extension = result.stdout.split("notifications.ndjson: ", 1)
        self.assertRegex(app, r"    app-launch  .*  1 lines  <- the feedback's launch\n")
        self.assertRegex(extension, r"    extension-launch  .*  1 lines\n")
        self.assertNotIn("Sending feedback", extension)

    def test_summary_marks_the_launches_that_started_with_problem_reports_off(self) -> None:
        # A launch usually starts long before the window that shows its lines.
        tail = (log_line("2026-11-09T20:00:00.000Z", "Launched", launch="launch-1", problem_reports=True)
                + log_line("2026-11-09T21:00:00.000Z", "Launched", problem_reports=False)
                + log_line("2026-11-09T23:41:00.000Z", "Entered the background", launch="launch-1")
                + log_line("2026-11-09T23:49:59.000Z", "Sending feedback"))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertRegex(result.stdout, r"    launch-1  .*  2 lines\n")
        self.assertRegex(result.stdout, r"    launch-2  .*  2 lines, started with problem reports off"
                                        r"  <- the feedback's launch\n")

    def test_summary_lists_only_the_feedbacks_launch_and_those_in_the_window(self) -> None:
        # A 256 KB tail can hold hundreds of launches, such as one for each push.
        old = "".join(log_line(f"2026-11-09T{hour:02d}:00:00.000Z", "Handled", launch=f"old-{hour}") for hour in range(20))
        files = {"app.ndjson": (old + log_line("2026-11-09T23:20:00.000Z", "Launched")
                                + log_line("2026-11-09T23:52:00.000Z", "Launched", launch="launch-3")),
                 "notifications.ndjson": old + log_line("2026-11-09T23:45:00.000Z", "Handled", launch="recent"),
                 "share.ndjson": old}

        result = self.summarize(files, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("old-", result.stdout)
        self.assertNotIn("launch-3", result.stdout)
        self.assertRegex(result.stdout, r"  Launches in the window or the feedback's, 1 of 22:\n"
                                        r"    launch-2  .*  1 lines  <- the feedback's launch\n")
        self.assertRegex(result.stdout, r"  Launches in the window, 1 of 21:\n    recent  .*  1 lines\n")
        self.assertIn("  Launches in the window, 0 of 20\n", result.stdout)

    def test_summary_folds_a_run_of_failed_polls(self) -> None:
        # A screen polls every 3 seconds through an outage, here beside another live read. The screen's polls work again
        # for a minute, which the log leaves out, then fail as before.
        def polls(minute: int, name: str, count: int, **fields: object) -> str:
            return "".join(request_line(f"2026-11-09T23:{minute}:{second * 3:02d}.000Z", f"{name}-{second}", "warning",
                                        outcome="failed", **fields) for second in range(count))
        tail = (polls(44, "early", 20, error="offline") + polls(44, "other", 2, error="timedOut")
                + polls(46, "late", 1, error="offline"))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(": 23 lines (warning 23)\n", result.stdout)
        window, failures = result.stdout.split("  Failed API calls in the window: 23\n", 1)
        repeats = "  (+19 repeats until 2026-11-09T23:44:57.000Z, request_id=early-19)\n"
        other = "  (+1 repeats until 2026-11-09T23:44:03.000Z, request_id=other-1)\n"
        self.assertEqual(failures, (
            f"    2026-11-09T23:44:00.000Z  GET /api/screenr/screen  no answer  request_id=early-0{repeats}"
            f"    2026-11-09T23:44:00.000Z  GET /api/screenr/screen  no answer  request_id=other-0{other}"
            "    2026-11-09T23:46:00.000Z  GET /api/screenr/screen  no answer  request_id=late-0\n"))
        self.assertEqual(window.count("Request finished"), 3)
        self.assertIn(f"request_id=early-0 route=/api/screenr/screen{repeats}", window)

    def test_summary_counts_a_read_past_its_deadline_as_a_failed_call(self) -> None:
        # The app gives up on a read that gets no answer within 10 seconds, which older builds logged as cancelled, then
        # polls again 3 seconds later. A read it cancels because the member left the screen is no failure.
        tail = ("".join(request_line(f"2026-11-09T23:45:{number * 13:02d}.000Z", f"hung-{number}", outcome="cancelled",
                                     duration_ms=10003.2 + number) for number in range(4))
                + request_line("2026-11-09T23:46:00.000Z", "left", outcome="cancelled", duration_ms=450.5))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        window, failures = result.stdout.split("  Failed API calls in the window: 4\n", 1)
        self.assertEqual(failures, "    2026-11-09T23:45:00.000Z  GET /api/screenr/screen  no answer  request_id=hung-0"
                                   "  (+3 repeats until 2026-11-09T23:45:39.000Z, request_id=hung-3)\n")
        self.assertEqual(window.count("Request finished"), 2)
        self.assertIn("request_id=left", window)

    def test_search_finds_the_errors_of_every_tails_failed_calls_by_request_id(self) -> None:
        app = (request_line("2026-11-09T23:20:00.000Z", "too-early", "warning", status=503)
               + request_line("2026-11-09T23:45:00.000Z", "request-1", "warning", status=503)
               + request_line("2026-11-09T23:45:30.000Z", "request-1", "warning", outcome="failed")
               + request_line("2026-11-09T23:46:00.000Z", "succeeded", status=200)
               + request_line("2026-11-09T23:47:00.000Z", "request-3] user.id:1", "warning", outcome="failed"))
        share = request_line("2026-11-09T23:46:00.000Z", "request-2", status=404)
        row = {"project": "screenr-server", "issue": "SCREENR-SERVER-1", "title": "Error: request failed",
               "timestamp": "2026-11-09T23:45:00+00:00", "request_id": "request-1"}
        out = self.root / "failed-calls.json"

        result = self.summarize({"app.ndjson": app, "share.ndjson": share}, "--at", "2026-11-09T23:50:00Z",
                                "--search", str(out), FAKE_SENTRY_OUTPUT=json.dumps({"data": [row]}))

        self.assertEqual(result.returncode, 0, result.stderr)
        # The device's clock may be off, and a request ID matches only its own call, so the search reaches further.
        self.assertEqual(self.searches(), [{
            "--query": "project:[screenr-ios,screenr-server] request_id:[request-1,request-2]",
            "--period": "2026-11-09T22:40:00Z..2026-11-10T00:51:00Z"}])
        self.assertLess(result.stdout.index("share.ndjson: 1 lines"), result.stdout.index("Matched 1 event(s)"))
        self.assertIn("SCREENR-SERVER-1", result.stdout)
        self.assertIn("request_id=request-1\n", result.stdout)
        self.assertEqual(json.loads(out.read_text())["data"], [row])

    def test_search_holds_each_kinds_first_failed_call_and_the_latest_that_fit_in_one_query(self) -> None:
        # A screen polls every 3 seconds through an outage, and Sentry fails on a query of 200 request IDs. It gets only
        # the first of a repeated failure at once, so the search must keep the calls that began the outage.
        request_ids = [str(uuid.UUID(int=number)) for number in range(120)]
        changes = {0: {"status": 503}, 10: {"status": 503, "launch": "launch-3"}, 20: {"status": 500},
                   30: {"outcome": "failed", "error": "offline"}}
        kinds = [changes[max(start for start in changes if start <= number)] for number in range(120)]
        tail = "".join(request_line(f"2026-11-09T23:{44 + number // 20}:{number % 20 * 3:02d}.000Z",
                                    request_ids[number], "warning", **kinds[number]) for number in range(120))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z", "--search",
                                str(self.root / "failed-calls.json"), FAKE_SENTRY_OUTPUT='{"data": []}')

        self.assertEqual(result.returncode, 0, result.stderr)
        [search] = self.searches()
        kept = [request_ids[number] for number in (*changes, *range(119, 42, -1))]
        self.assertEqual(search["--query"], f"project:[screenr-ios,screenr-server] request_id:[{','.join(kept)}]")
        self.assertIn("81 of 120 request IDs: each kind of failure's first, then the latest", result.stdout)

    def test_search_without_a_usable_request_id_asks_sentry_nothing(self) -> None:
        out = self.root / "failed-calls.json"
        for tail in (request_line("2026-11-09T23:46:00.000Z", "succeeded", status=200),
                     request_line("2026-11-09T23:46:00.000Z", "not one] id", status=503)):
            with self.subTest(tail=tail):
                result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z", "--search", str(out))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("No failed API call in the window has a request ID to search Sentry for\n", result.stdout)
                self.assertFalse(out.exists())
        self.assertEqual(self.calls("sentry"), [])

    def test_search_failure_fails_the_summary(self) -> None:
        tail = request_line("2026-11-09T23:46:00.000Z", "request-1", status=503)

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z", "--search",
                                str(self.root / "failed-calls.json"), FAKE_SENTRY_EXIT="10")

        self.assertEqual(result.returncode, 1)
        self.assertIn("Failed API calls in the window: 1\n", result.stdout)
        self.assertIn("Sentry authentication is required", result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_summary_rejects_bad_times_and_missing_files(self) -> None:
        existing = self.root / "app.ndjson"
        existing.write_text("")
        for arguments, diagnostic in (
                (("--at", "2026-11-09 23:50:00", str(existing)), "expected a time with a zone"),
                (("--at", "2026-13-09T23:50:00Z", str(existing)), "expected a time with a zone"),
                (("--at", "2026-11-09T23:50:00Z", "--before", "-5", str(existing)), "expected minutes"),
                (("--at", "2026-11-09T23:50:00Z", str(self.root / "missing.ndjson")), "no such log tail")):
            with self.subTest(arguments=arguments):
                result = self.run_helper("summarize_log_tails.py", *arguments)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
                self.assertNotIn("Traceback", result.stderr)

    def test_help_gives_the_tails_the_window_and_the_summary(self) -> None:
        result = self.run_helper("summarize_log_tails.py", "--help")

        self.assertEqual(result.returncode, 0, result.stderr)
        for term in ("--at TIME", "--before MINUTES", "--search FILE", "ios/README.md#logging", "how far its last line",
                     "Sending feedback", "4xx or 5xx", "control characters", "out of GitHub"):
            self.assertIn(term, result.stdout)
        self.assertEqual(result.stdout.lower().count("usage:"), 1, result.stdout)
        self.assertEqual(self.calls(), [])


class PageTests(SentryHelperTests):
    """The helper calls that the triage pages give, which agents make without reading a helper's help first."""

    def test_each_helper_takes_the_calls_the_pages_give(self) -> None:
        attachments = self.root / "bundle/attachments"
        attachments.mkdir(parents=True)
        (attachments / "app.ndjson").write_text(
            request_line("2026-11-08T20:14:40Z", "request-1", "warning", outcome="failed", error="server", status=500))
        values = {"dir": shlex.quote(str(self.root)), "start": "2026-11-08T20:00:00", "end": "2026-11-08T20:30:00",
                  "submission-time": "2026-11-08T20:14:48Z", "id": "request-1", "event-id": "e1",
                  "search": "request_id:request-1", "n": "1"}
        named = set()
        for page in ("sentry-triage.md", "sentry-feedback-triage.md"):
            for block in re.findall(r"```bash\n(.*?)```", (ROOT / "docs" / page).read_text(), re.S):
                for call in block.replace("\\\n", " ").splitlines():
                    helper = re.search(r"\.agents/scripts/sentry-cli/(\w+\.py)", call)
                    if helper is None:
                        continue
                    named.add(helper[1])
                    with self.subTest(page=page, helper=helper[1]):
                        filled = re.sub(r"<([^<>]+)>", lambda placeholder: values[placeholder[1]], call)
                        result = self.run_command("bash", "-c", filled, extra_environment={
                            "FAKE_SSH_OUTPUT": JOURNAL, "FAKE_SENTRY_OUTPUT": '{"data": []}', "GIT_CONFIG_COUNT": "1",
                            "GIT_CONFIG_KEY_0": "screenr.productionHost", "GIT_CONFIG_VALUE_0": "root@example.invalid"})
                        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(named, {"search_related_errors.py", "fetch_server_journal.py", "summarize_log_tails.py"})


if __name__ == "__main__":
    unittest.main()
