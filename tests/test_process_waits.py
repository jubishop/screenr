"""Python tests wait for their processes under one bound that only a hang reaches."""
import ast
from pathlib import Path
import re
import unittest

from _process_waits import HANG_SECONDS

ROOT = Path(__file__).resolve().parents[1]
# subprocess functions and Popen methods that take a timeout.
WAITS = {'run', 'call', 'check_call', 'check_output', 'communicate', 'wait'}
# A poll's deadline, a bound added to a reading of a clock that only measures durations, and an elapsed time, a
# start subtracted from one, in a test or in a fake it writes as text. time.time also makes timestamps, so it is left
# out.
TIMINGS = re.compile(r'\b(?:monotonic|perf_counter)\(\)\s*(?:\+\s*(?P<bound>[^\n#,;]+)|-\s*[^\n#,;)]+)')
# Deadlines a test needs as they are, as "file: bound". Each file says beside its bound why.
DELIBERATE = {'test_check_ios.py: 600'}


class ProcessWaitTests(unittest.TestCase):
    maxDiff = None

    def test_every_process_wait_uses_the_hang_bound(self):
        # A bound sized for an idle Mac fails the test when parallel checks load it.
        waits, others = 0, []
        for path in sorted((ROOT / 'tests').glob('*.py')):
            for node in ast.walk(ast.parse(path.read_text(), str(path))):
                if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                        and node.func.attr in WAITS):
                    continue
                for keyword in node.keywords:
                    if keyword.arg == 'timeout':
                        waits += 1
                        if not (isinstance(keyword.value, ast.Name) and keyword.value.id == 'HANG_SECONDS'):
                            others.append(f'{path.name}:{node.lineno}: timeout={ast.unparse(keyword.value)}')
        self.assertGreater(waits, 0)
        self.assertEqual(others, [], 'Pass HANG_SECONDS from tests/_process_waits.py as the timeout.')

    def test_every_poll_waits_for_the_hang_bound_and_no_test_times_its_work(self):
        # A deadline or a run's time sized for an idle Mac fails the test when parallel checks load it (#663).
        deadlines, others, kept = 0, [], set()
        for path in sorted((ROOT / 'tests').glob('*.py')):
            text = path.read_text()
            for match in TIMINGS.finditer(text):
                bound = (match['bound'] or '').strip()
                if 'HANG_SECONDS' in bound:
                    deadlines += 1
                elif bound and f'{path.name}: {bound}' in DELIBERATE:
                    kept.add(f'{path.name}: {bound}')
                else:
                    others.append(f'{path.name}:{text.count(chr(10), 0, match.start()) + 1}: {match[0].strip()}')
        self.assertGreater(deadlines, 0)
        self.assertEqual(others, [], 'Bound a poll with HANG_SECONDS from tests/_process_waits.py, and check what the '
                                     'work did, such as the lines it printed, rather than how long it took.')
        self.assertEqual(kept, DELIBERATE)

    def test_a_hung_process_fails_its_test_before_ci_cancels_the_job(self):
        # The static job runs the Python tests, the others beside a hung one,
        # and its other steps take under a minute, so one hang still reports
        # which test hung.
        workflow = (ROOT / '.github/workflows/check.yml').read_text()
        job = re.search(r'^  static:\n(?:(?:    .*)?\n)*', workflow, re.M)[0]
        self.assertIn('run: bin/check-application --part static\n', job)
        limit = re.search(r'^    timeout-minutes: (\d+)$', job, re.M)
        self.assertLessEqual(HANG_SECONDS, int(limit[1]) * 60 - 5 * 60)


if __name__ == '__main__':
    unittest.main()
