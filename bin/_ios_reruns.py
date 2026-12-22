"""Tell when a failed bin/check-ios failed only for reasons outside the iPhone app's tests, so it can run once more."""

import json
from pathlib import Path
import re
import subprocess

# Where the ios-app bundle's bin/check-ios leaves each run's evidence.
RUNS = ".build/xcode/check"
RESULTS = "Tests-iPhone.xcresult"
# The whole failure text xcresulttool gives a test whose test runner ended from SIGTERM or SIGKILL. Neither comes from
# the test: on 2026-12-03, Device Hub, Xcode's Simulator app, shut down every booted Simulator as it quit, and launchd
# stopped each Simulator's processes with SIGTERM. A test's own crash ends with a signal such as SIGABRT or SIGSEGV.
STOPPED_RUNNER = re.compile(r"Test crashed with signal (term|kill)\.")
# How the failure text begins for a test bundle whose test host app or UI test runner a Simulator didn't install or
# launch. Its summary lists the bundle as one failed test without a URL. Twice on 2026-12-10, a check's first clone
# failed to launch both apps seconds after it booted, though its install log shows each installed and registered first,
# while the tests that need no app passed on it (#769).
UNLAUNCHED_RUNNER = re.compile(r"Failed to install or launch the test runner\b")


def runs(root):
    """Name the evidence folders of the runs so far."""
    folder = Path(root) / RUNS
    return {path.name for path in folder.iterdir()} if folder.is_dir() else set()


def outside_failures(root, earlier):
    """Describe the failures of the run since those in earlier, when every one came from outside the tests.

    Return an empty list when any failure is another, when the summary counts a failure that it doesn't list, or when
    it can't be read, as when the run failed before its tests.
    """
    new = sorted(runs(root) - earlier)
    bundle = Path(root) / RUNS / new[-1] / RESULTS if new else None
    if not bundle or not bundle.is_dir():
        return []
    try:
        summary = json.loads(subprocess.run(
            ["xcrun", "xcresulttool", "get", "test-results", "summary", "--path", str(bundle)], check=True,
            capture_output=True, text=True).stdout)
    except (OSError, ValueError, subprocess.CalledProcessError):
        return []
    tests, bundles = {}, []
    for failure in summary.get("testFailures") or []:
        url, text = failure.get("testIdentifierURL"), failure.get("failureText") or ""
        if url is not None and STOPPED_RUNNER.fullmatch(text):
            tests[url] = f"{url.rpartition('/')[2]}: {text}"
        elif url is None and failure.get("targetName") and UNLAUNCHED_RUNNER.match(text):
            bundles.append(f"{failure['targetName']}: {text.splitlines()[0]}")
        else:
            return []
    found = [*tests.values(), *bundles]
    return found if summary.get("failedTests") == len(found) else []
