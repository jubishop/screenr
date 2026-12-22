"""Verify Screenr's own Sentry triage helpers against a fake ssh command and synthetic log tails."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from _process_waits import HANG_SECONDS

ROOT = Path(__file__).resolve().parents[1]
HELPERS = ROOT / ".agents/scripts/sentry-cli"

# Records its arguments, then prints FAKE_SSH_OUTPUT and exits with FAKE_SSH_EXIT.
FAKE_SSH = r'''
import json
import os
import sys

with open(os.environ["FAKE_CALL_LOG"], "a") as stream:
    stream.write(json.dumps(["ssh", *sys.argv[1:]]) + "\n")
sys.stdout.write(os.environ.get("FAKE_SSH_OUTPUT", ""))
if os.environ.get("FAKE_SSH_EXIT", "0") != "0":
    print("Permission denied (publickey).", file=sys.stderr)
raise SystemExit(int(os.environ.get("FAKE_SSH_EXIT", "0")))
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
        ssh = self.tools / "ssh"
        ssh.write_text("#!" + sys.executable + "\n" + FAKE_SSH)
        ssh.chmod(0o755)

    def run_helper(self, name: str, *arguments: str,
                   extra_environment: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        environment = {key: value for key, value in os.environ.items() if not key.startswith("FAKE_")}
        environment.update(PATH=f"{self.tools}{os.pathsep}{environment.get('PATH', '')}",
                           FAKE_CALL_LOG=str(self.call_log), **(extra_environment or {}))
        return subprocess.run([sys.executable, "-I", str(HELPERS / name), *arguments], cwd=ROOT, env=environment,
                              capture_output=True, text=True, check=False, timeout=HANG_SECONDS)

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
        for term in ("--host USER@HOST", "--since TIME", "--out FILE", "--request-id ID", "journalctl",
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


def request_line(time: str, request_id: str, level: str = "info", **outcome: object) -> str:
    return log_line(time, "Request finished", level, "api", method="GET", route="/api/screenr/screen",
                    request_id=request_id, duration_ms=120, **outcome)


class LogTailSummaryTests(SentryHelperTests):
    def summarize(self, files: dict[str, str], *arguments: str) -> subprocess.CompletedProcess[str]:
        paths = []
        for name, body in files.items():
            path = self.root / name
            path.write_text(body)
            paths.append(str(path))
        return self.run_helper("summarize_log_tails.py", *arguments, *paths)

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
        self.assertIn("    launch-1  2026-11-09T22:00:00.000Z to 2026-11-09T22:00:00.000Z  1 lines\n", result.stdout)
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
        for term in ("--at TIME", "--before MINUTES", "ios/README.md#logging", "how far its last line",
                     "Sending feedback", "4xx or 5xx", "control characters", "out of GitHub"):
            self.assertIn(term, result.stdout)
        self.assertEqual(result.stdout.lower().count("usage:"), 1, result.stdout)
        self.assertEqual(self.calls(), [])


if __name__ == "__main__":
    unittest.main()
