"""Check that the iPhone app's Swift tests bound time limits and waits only to end a hang.

Parallel checks and Simulators booting beside them starved ScreenrKit's tests
for over a minute, so one-minute time limits failed hundreds of healthy tests
(#721, #745). ios/ScreenrKit/Tests/ScreenrKitTests/Support/TestWaits.swift
holds the shared bounds: `.hang` for `.timeLimit` and `TestWaits.hang` for a
`Task.sleep` that bounds a wait. The hosted tests, which can't import it, have
the same `.hang` in ios/ScreenrAppTests/TestWaits.swift. ScreenrKit's file also
holds the one wait on a fake's state, `Mutex.wait`, which throws
CancellationError once its test is cancelled: in #721, fakes' own waits that
returned instead hung the whole run (#757). See memory/process-test-waits.md.
"""

from pathlib import Path
import re
import unittest

from _process_waits import HANG_SECONDS

ROOT = Path(__file__).resolve().parents[1]
TESTS = ("ios/ScreenrKit/Tests", "ios/ScreenrAppTests")
WAITS = Path("ios/ScreenrKit/Tests/ScreenrKitTests/Support/TestWaits.swift")
HOSTED_WAITS = Path("ios/ScreenrAppTests/TestWaits.swift")
# A call's argument, allowing one level of nested parentheses, such as `.minutes(1)`.
ARGUMENT = r"((?:[^()]|\([^()]*\))*)"
TIME_LIMIT = re.compile(r"\.timeLimit\(" + ARGUMENT + r"\)")
TASK_SLEEP = re.compile(r"Task\.sleep\(" + ARGUMENT + r"\)")
CONTINUATION = re.compile(r"\bwith(?:Checked|Unsafe)(?:Throwing)?Continuation\b")
FUNCTION = re.compile(r"\bfunc (\w+)")
# Fakes' held replies, as "file: function", which wait for the test to release
# them and ignore cancellation on purpose, as a server that already has a
# request still answers it. Tests release them in a `defer`.
HELD_REPLIES = {"GatedAPI.swift: send", "TestSupport.swift: hold", "FindSupport.swift: wait"}


def calls(root, pattern, allowed):
    """Return how many calls match `pattern` outside comments, and each whose argument isn't `allowed`."""
    count, others = 0, []
    for directory in TESTS:
        for path in sorted((root / directory).rglob("*.swift")):
            relative = path.relative_to(root)
            for number, line in enumerate(path.read_text().splitlines(), 1):
                for match in pattern.finditer(line.split("//", 1)[0]):
                    count += 1
                    if match.group(1).strip() != allowed:
                        others.append(f"{relative}:{number}: {match.group(0)}")
    return count, others


def minutes(name):
    """The default of a limit in minutes in bin/_ios_tests.py, such as QUIET_MINUTES."""
    pattern = rf'^{name} = float\(os\.environ\.get\("\w+", (\d+)\)\)$'
    match = re.search(pattern, (ROOT / "bin/_ios_tests.py").read_text(), re.M)
    assert match, f"Expected {name} in bin/_ios_tests.py"
    return float(match[1])


class IOSTestWaitTests(unittest.TestCase):
    maxDiff = None

    def test_every_time_limit_is_the_hang_bound(self):
        count, others = calls(ROOT, TIME_LIMIT, ".hang")
        self.assertGreater(count, 0)
        self.assertEqual([], others, "Pass .hang from TestWaits.swift to .timeLimit, so load never trips it.")

    def test_every_sleep_that_bounds_a_wait_is_the_hang_bound(self):
        count, others = calls(ROOT, TASK_SLEEP, "for: TestWaits.hang")
        self.assertGreater(count, 0)
        self.assertEqual([], others, "Pass TestWaits.hang from TestWaits.swift to Task.sleep(for:).")

    def test_every_wait_on_a_fake_uses_the_shared_wait(self):
        self.assertRegex((ROOT / WAITS).read_text(), CONTINUATION)
        others, kept = [], set()
        for path in sorted((ROOT / "ios/ScreenrKit/Tests").rglob("*.swift")):
            relative = path.relative_to(ROOT)
            if relative == WAITS:
                continue
            function = None
            for number, line in enumerate(path.read_text().splitlines(), 1):
                code = line.split("//", 1)[0]
                if match := FUNCTION.search(code):
                    function = match[1]
                if CONTINUATION.search(code):
                    if f"{path.name}: {function}" in HELD_REPLIES:
                        kept.add(f"{path.name}: {function}")
                    else:
                        others.append(f"{relative}:{number}: in {function}")
        self.assertEqual(
            [], others,
            "Wait on a fake's state with Mutex.wait from TestWaits.swift, which throws "
            "CancellationError once the test is cancelled.",
        )
        self.assertEqual(kept, HELD_REPLIES)

    def test_a_hang_fails_by_name_before_bin_check_ios_stops_the_tests(self):
        # A wait's bound ends first and says what hung, then the test's limit
        # names the test, before either of bin/check-ios's limits stops the
        # swift test step or the Simulator tests without naming one.
        text = (ROOT / WAITS).read_text()
        wait = re.search(r"static let hang: Duration = \.seconds\((\d+)\)", text)
        pattern = r"static let hang: Self = \.minutes\((\d+)\)"
        limit = re.search(pattern, text)
        self.assertTrue(wait and limit, f"Expected both hang bounds in {WAITS}")
        hosted = re.search(pattern, (ROOT / HOSTED_WAITS).read_text())
        self.assertTrue(hosted, f"Expected the hosted tests' limit in {HOSTED_WAITS}")
        self.assertEqual(hosted[1], limit[1], f"Give {HOSTED_WAITS} the limit in {WAITS}.")
        self.assertGreaterEqual(int(wait[1]), HANG_SECONDS)
        self.assertGreater(int(limit[1]) * 60, int(wait[1]))
        self.assertLess(int(limit[1]), minutes("QUIET_MINUTES"))
        self.assertLess(int(limit[1]), minutes("BUILD_MINUTES"))


if __name__ == "__main__":
    unittest.main()
