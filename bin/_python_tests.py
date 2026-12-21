#!/usr/bin/env python3
"""Run the Python tests in tests/ in parallel processes, as bin/check-application does.

It runs the tests that `python3 -m unittest discover -s tests -p 'test_*.py'`
finds, or only the tests it names as unittest would from tests/, such as
test_deploy_settings. Each worker process runs one test at a time and takes the next
when it finishes, so the tests that wait on the processes they start overlap.
The tests, and the scripts they start through python3, run on the Python that
runs this script. See docs/development-workflow.md#ci-jobs.
"""

import argparse
import collections
import json
import os
from pathlib import Path
import selectors
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "tests"
SERVE = "--serve"
# Most tests wait on the processes they start, so twice as many workers as CPUs keeps them busy.
WORKERS = 2 * (os.cpu_count() or 1)
LABELS = {"FAIL": "failures", "ERROR": "errors", "UNEXPECTED SUCCESS": "unexpected successes"}


def tests_in(suite):
    """Yield each test in a discovered suite, in discovery order."""
    for test in suite:
        if isinstance(test, unittest.TestSuite):
            yield from tests_in(test)
        else:
            yield test


def run(name):
    """Run the named test with its output buffered, as unittest's -b does, and report how it went."""
    result = unittest.TestResult()
    result.buffer = True
    unittest.defaultTestLoader.loadTestsFromName(name).run(result)
    problems = [("ERROR", str(test), text) for test, text in result.errors]
    problems += [("FAIL", str(test), text) for test, text in result.failures]
    problems += [("UNEXPECTED SUCCESS", str(test), "") for test in result.unexpectedSuccesses]
    if problems:
        outcome = problems[0][0]
    elif result.skipped:
        outcome = f"skipped {result.skipped[0][1]!r}"
    else:
        outcome = "expected failure" if result.expectedFailures else "ok"
    return {"outcome": outcome, "problems": problems, "skipped": len(result.skipped)}


def serve():
    """Run each test named on stdin, one a line, and write how each went to stdout as a line of JSON."""
    names = os.fdopen(os.dup(0), "r")
    results = os.fdopen(os.dup(1), "w")
    # Keep the tests and their processes off these pipes: they read nothing, and they print to stderr.
    null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null, 0)
    os.close(null)
    os.dup2(2, 1)
    sys.path.insert(0, str(TESTS))
    for name in iter(names.readline, ""):
        results.write(json.dumps(run(name.strip())) + "\n")
        results.flush()


def main(names):
    loader = unittest.TestLoader()
    if names:
        sys.path.insert(0, str(TESTS))
        suite = loader.loadTestsFromNames(names)
    else:
        suite = loader.discover(str(TESTS), pattern="test_*.py")
    found = {test.id(): str(test) for test in tests_in(suite)}
    if loader.errors or not found:
        print(*loader.errors, "The Python tests could not be loaded." if found else "No Python tests were found.",
              sep="\n", file=sys.stderr)
        return 1
    waiting = list(reversed(found))
    count = min(WORKERS, len(found))
    print(f"Running {len(found)} Python tests in {count} processes.", flush=True)
    started = time.monotonic()
    # Scripts the tests start through python3, such as the commands in bin/, run on this Python too, so a run on
    # an older one, as CI's on the minimum Python, covers them (#873).
    links = tempfile.TemporaryDirectory(prefix="screenr-python-tests-")
    os.symlink(sys.executable, os.path.join(links.name, "python3"))
    environment = os.environ | {"PATH": links.name + os.pathsep + os.environ.get("PATH", os.defpath)}
    selector = selectors.DefaultSelector()
    # Each worker, and the test it runs with the time it started.
    workers, running = [], {}
    problems, skipped = [], 0

    def assign(worker):
        """Give the worker the next test, or let it exit once none are left."""
        if waiting:
            running[worker] = waiting.pop(), time.monotonic()
            worker.stdin.write(running[worker][0] + "\n")
            worker.stdin.flush()
        else:
            del running[worker]
            selector.unregister(worker.stdout)
            worker.stdin.close()

    def start():
        worker = subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), SERVE], cwd=ROOT,
                                  env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        workers.append(worker)
        selector.register(worker.stdout, selectors.EVENT_READ, worker)
        assign(worker)

    try:
        for _ in range(count):
            start()
        while running:
            for key, _ in selector.select():
                worker = key.data
                (name, since), line = running[worker], worker.stdout.readline()
                seconds = time.monotonic() - since
                if line:
                    result = json.loads(line)
                    assign(worker)
                else:
                    del running[worker]
                    selector.unregister(worker.stdout)
                    message = f"Its test process exited with status {worker.wait()} while it ran."
                    result = {"outcome": "ERROR", "problems": [("ERROR", found[name], message)], "skipped": 0}
                    if waiting:
                        start()
                print(f"{found[name]} ... {result['outcome']} ({seconds:.1f}s)", flush=True)
                problems += result["problems"]
                skipped += result["skipped"]
    except BaseException:
        for worker in workers:
            if worker.poll() is None:
                worker.terminate()
        raise
    finally:
        for worker in workers:
            worker.wait()
        links.cleanup()
    for kind, description, text in problems:
        print("=" * 70, f"{kind}: {description}", "-" * 70, text, sep="\n")
    print("-" * 70, f"Ran {len(found)} tests in {time.monotonic() - started:.3f}s", "", sep="\n")
    tally = collections.Counter(LABELS[kind] for kind, _, _ in problems)
    details = [f"{label}={tally[label]}" for label in LABELS.values() if tally[label]]
    details += [f"skipped={skipped}"] if skipped else []
    print(("FAILED" if problems else "OK") + (f" ({', '.join(details)})" if details else ""), flush=True)
    return 1 if problems else 0


def arguments():
    parser = argparse.ArgumentParser(prog="_python_tests.py", description=__doc__.splitlines()[0])
    parser.add_argument("names", nargs="*", metavar="NAME", help="run only this test, module, or class in tests/")
    return parser.parse_args().names


if __name__ == "__main__":
    try:
        sys.exit(serve() if sys.argv[1:] == [SERVE] else main(arguments()))
    except KeyboardInterrupt:
        sys.exit(130)
