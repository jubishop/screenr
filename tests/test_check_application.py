"""Verify the application checks that bin/check --full runs, with simulated tools, and that CI runs them all."""

import ast
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest

from _process_waits import HANG_SECONDS

SOURCE = Path(__file__).resolve().parents[1]


def script_constant(name):
    """Read the value of a constant that bin/check-application sets."""
    return next(ast.literal_eval(node.value) for node in ast.parse((SOURCE / "bin/check-application").read_text()).body
                if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) == name)


# How many runs check at once on a Mac.
SLOTS = script_constant("SLOTS")
# The oldest Python that runs the checks, as major and minor version.
PYTHON_MINIMUM = script_constant("PYTHON_MINIMUM")
# macOS's /usr/bin/python3, the oldest Python a developer would plausibly run the checks with.
SYSTEM_PYTHON = (3, 9)
SCRIPTS = ("format:check", "typecheck", "test", "test:browser")
# A recorded pass for the same iOS files lets bin/check-ios skip itself.
IOS_CHECK = ["check-ios", "--reuse"]
NEXT = {"version": "16.4.2", "resolved": "https://registry.npmjs.org/next/-/next-16.4.2.tgz",
        "integrity": "sha512-next-16.4.2"}
REACT = {"version": "19.3.1", "resolved": "https://registry.npmjs.org/react/-/react-19.3.1.tgz",
         "integrity": "sha512-react-19.3.1"}
# npm skips an optional package built for another platform, as it does esbuild's Linux build on a Mac.
LINUX_ESBUILD = {"version": "0.28.2", "resolved": "https://registry.npmjs.org/@esbuild/linux-x64/-/linux-x64-0.28.2.tgz",
                 "integrity": "sha512-esbuild-0.28.2", "optional": True, "os": ["linux"], "cpu": ["x64"]}
LOCKED = {"node_modules/next": NEXT, "node_modules/react": REACT, "node_modules/@esbuild/linux-x64": LINUX_ESBUILD}
# What npm ci installs from LOCKED on a Mac, recorded in its hidden lockfile.
INSTALLED = {"node_modules/next": NEXT, "node_modules/react": REACT}
# The workflow's jobs that the check job requires.
CHECK_JOBS = ("app", "browser", "release", "static")
# What the two probe Python tests record. They run in parallel, so they may record in either order.
PROBES = (["first"], ["second"])


class CheckApplicationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="screenr application checks ")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        self.repo = base / "checkout"
        (self.repo / "bin").mkdir(parents=True)
        for name in ("bin/check-application", "bin/_checks.py", "bin/_ios_app.py", "bin/_ios_reruns.py",
                     "bin/_knowledge.py", "bin/_npm_packages.py", "bin/_python_tests.py", ".project-starter.json"):
            shutil.copy2(SOURCE / name, self.repo / name)
        shutil.copy2(SOURCE / "package.json", self.repo / "package.json")
        (self.repo / "package-lock.json").write_text(json.dumps(self.lockfile(LOCKED, root=True)))
        self.install(INSTALLED)
        (self.repo / "ops").mkdir()
        (self.repo / "ops/deploy.sh").write_text("#!/bin/sh\nexit 0\n")
        (self.repo / "ops/Caddyfile").write_text("example.invalid\n")
        (self.repo / "tests").mkdir()
        self.events = base / "events.jsonl"
        for name in ("first", "second"):
            self.write_probe(name, f"""
                with open(os.environ['CHECK_EVENTS'], 'a') as stream:
                    stream.write(json.dumps(['{name}']) + '\\n')
                self.assertIsNone(os.environ.get('FAIL_PYTHON'), 'the test sets FAIL_PYTHON')
                """)
        self.tools = base / "tools"
        self.tools.mkdir()
        (self.tools / "python3").symlink_to(sys.executable)
        self.tool("node", "import os\nprint(os.environ.get('CHECK_NODE_VERSION', 'v24.20.0'))\n")
        self.tool("shellcheck", "import json, os, sys\n"
                                "open(os.environ['CHECK_EVENTS'], 'a').write(json.dumps(['shellcheck', *[os.path.basename(a) for a in sys.argv[1:]]]) + '\\n')\n")
        self.tool("npm", "import json, os, sys\n"
                         "shard = ['SCREENR_TEST_SHARD=' + os.environ['SCREENR_TEST_SHARD']] "
                         "if 'SCREENR_TEST_SHARD' in os.environ else []\n"
                         "open(os.environ['CHECK_EVENTS'], 'a').write(json.dumps(['npm', *sys.argv[1:], *shard]) + '\\n')\n"
                         "if sys.argv[-1] == os.environ.get('FAIL_APPLICATION'):\n"
                         "    print('application check failed: ' + sys.argv[-1], file=sys.stderr)\n"
                         "    sys.exit(17)\n"
                         # A run that hangs here holds its slot, as a long suite would, until the test process ends,
                         # however it ends: that closes the pipe start() gives the run as its input (#932).
                         "if sys.argv[-1] == os.environ.get('HANG_APPLICATION'):\n"
                         "    open(os.environ['CHECK_EVENTS'], 'a').write(json.dumps(['hung']) + '\\n')\n"
                         "    sys.stdin.read()\n"
                         "    sys.exit('the test process ended')\n")
        # The checks run here as on a Mac, even in CI, with slots kept apart from real checks on this Mac.
        self.slots = base / "slots"
        self.slots.mkdir()
        self.env = {key: value for key, value in os.environ.items()
                    if key not in {"FAIL_PYTHON", "FAIL_APPLICATION", "HANG_APPLICATION", "FAIL_IOS", "GITHUB_ACTIONS"}
                    and not key.startswith("GIT_")}
        self.env.update(PATH=str(self.tools), CHECK_EVENTS=str(self.events), PYTHONDONTWRITEBYTECODE="1",
                        GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                        SCREENR_CHECK_APPLICATION_SLOT_DIR=str(self.slots))
        (self.tools / "git").symlink_to(shutil.which("git"))
        check_ios = self.repo / "bin/check-ios"
        check_ios.write_text("#!" + sys.executable + "\n"
                             "import json, os, sys\n"
                             "open(os.environ['CHECK_EVENTS'], 'a').write(json.dumps(['check-ios', *sys.argv[1:]]) + '\\n')\n"
                             "sys.exit(19 if 'FAIL_IOS' in os.environ else 0)\n")
        check_ios.chmod(0o755)
        (self.repo / "bin/ios-packages").write_text(
            "#!" + sys.executable + "\nimport json, os, sys\n"
            "open(os.environ['CHECK_EVENTS'], 'a').write(json.dumps(['ios-packages', *sys.argv[1:]]) + '\\n')\n"
            "sys.exit(1)\n")
        (self.repo / "bin/ios-packages").chmod(0o755)

    @staticmethod
    def lockfile(packages, root=False):
        """Return an npm lockfile; the hidden one that npm writes in node_modules leaves out the root package."""
        top = {"": {"name": "screenr", "version": "0.1.0"}} if root else {}
        return {"name": "screenr", "version": "0.1.0", "lockfileVersion": 3, "requires": True,
                "packages": top | packages}

    def install(self, packages, root=False):
        (self.repo / "node_modules").mkdir(exist_ok=True)
        (self.repo / "node_modules/.package-lock.json").write_text(json.dumps(self.lockfile(packages, root)))

    def assert_stops_for_packages(self, *details):
        for args in ([], ["--part", "static"], ["--part", "app"], ["--part", "browser", "--shard", "1/2"]):
            with self.subTest(args=args):
                self.events.unlink(missing_ok=True)
                result = self.check(*args)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Run npm ci", result.stderr)
                for detail in details:
                    self.assertIn(detail, result.stderr)
                self.assertEqual(self.recorded(), [])

    def tool(self, name, body):
        path = self.tools / name
        path.write_text("#!" + sys.executable + "\n" + body)
        path.chmod(0o755)

    def git(self, *args):
        subprocess.run(["git", "-c", "user.name=Check", "-c", "user.email=check@example.invalid", *args],
                       cwd=self.repo, env=self.env, check=True, capture_output=True)

    def on_mac_with_main(self):
        """Simulate macOS with Xcode, in a checkout whose origin/main includes the iPhone app."""
        self.tool("xcodebuild", "import sys\nsys.exit(1)\n")
        (self.repo / "ios/Screenr").mkdir(parents=True)
        (self.repo / "ios/Screenr/ScreenrApp.swift").write_text("struct ScreenrApp {}\n")
        (self.repo / "bin/format-swift").write_text("#!/bin/sh\n")
        self.git("init", "--quiet", "--initial-branch=main")
        self.git("add", "--all")
        self.git("commit", "--quiet", "--message", "Main")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")

    def edit_app(self):
        (self.repo / "ios/Screenr/ScreenrApp.swift").write_text("struct ScreenrApp { let edited = true }\n")

    def assert_ios_checks_run_last(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        # Sharing the packages' files only saves disk space, so its failure fails nothing.
        self.assertEqual(self.recorded()[-3:], [["npm", "run", SCRIPTS[-1]], IOS_CHECK, ["ios-packages", "share"]])
        self.assertIn("Running iOS checks: the iOS files differ from origin/main", result.stdout)

    def check(self, *args, **extra):
        return subprocess.run([str(self.repo / "bin/check-application"), *args], cwd=self.repo,
                              env=self.env | extra, text=True, capture_output=True, timeout=HANG_SECONDS)

    def recorded(self):
        """Return the recorded events, with the probe Python tests' events in name order where they fell."""
        events = [json.loads(line) for line in self.events.read_text().splitlines()] if self.events.exists() else []
        probes = [index for index, event in enumerate(events) if event in PROBES]
        for index, event in zip(probes, sorted(events[index] for index in probes)):
            events[index] = event
        return events

    def write_probe(self, name, body):
        """Write the probe Python test of this name, which runs this body."""
        (self.repo / "tests" / f"test_{name}.py").write_text(
            "import json, os, time, unittest\n"
            "from pathlib import Path\n"
            "class Probe(unittest.TestCase):\n"
            "    def test_probe(self):\n" + textwrap.indent(textwrap.dedent(body), " " * 8))

    def test_runs_shell_lint_python_tests_then_npm_scripts_in_order(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.recorded(), [["shellcheck", "--shell=sh", "deploy.sh"], ["first"], ["second"],
                                           *[["npm", "run", script] for script in SCRIPTS]])
        self.assertIn("Application checks passed", result.stdout)

    def test_newer_node_majors_run_the_checks(self):
        for version in ("v25.8.0", "v26.8.1", "v28.0.0"):
            with self.subTest(version=version):
                self.events.unlink(missing_ok=True)
                result = self.check(CHECK_NODE_VERSION=version)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.recorded()[-1], ["npm", "run", SCRIPTS[-1]])

    def test_old_or_missing_node_stops_before_any_check(self):
        for version in ("v20.19.5", "v22.18.0", "v23.11.1"):
            with self.subTest(version=version):
                result = self.check(CHECK_NODE_VERSION=version)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Node.js >=24 is required", result.stderr)
                self.assertIn("latest Node LTS", result.stderr)
                self.assertIn(version, result.stderr)
                self.assertEqual(self.recorded(), [])
        (self.tools / "node").unlink()
        result = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Node.js >=24 is required", result.stderr)
        self.assertEqual(self.recorded(), [])

    def as_python(self, version):
        """Return the environment in which each Python the checks start reports this version."""
        site = self.repo.parent / ("python-" + ".".join(map(str, version)))
        site.mkdir(exist_ok=True)
        (site / "sitecustomize.py").write_text(f"import sys\nsys.version_info = {(*version, 'final', 0)!r}\n")
        return {"PYTHONPATH": str(site)}

    def test_pythons_older_than_the_minimum_stop_before_any_check(self):
        # bin/sentry-intake and its tests failed to load on macOS's Python 3.9 (#662).
        major, minor = PYTHON_MINIMUM
        for version in ((*SYSTEM_PYTHON, 6), (major, minor - 1, 9)):
            for args in ([], ["--part", "static"]):
                with self.subTest(version=version, args=args):
                    result = self.check(*args, **self.as_python(version))
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(f"Python {major}.{minor} or later is required", result.stderr)
                    self.assertIn("Select the latest Python 3 release", result.stderr)
                    self.assertIn("Found Python " + ".".join(map(str, version)), result.stderr)
                    self.assertEqual(self.recorded(), [])

    def test_the_minimum_python_runs_the_checks(self):
        # Every other test runs the checks on the Python that runs the tests, the newest one in CI.
        result = self.check(**self.as_python((*PYTHON_MINIMUM, 0)))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.recorded()[-1], ["npm", "run", SCRIPTS[-1]])

    def test_an_older_python_can_read_the_checks_to_reach_the_python_check(self):
        # Python parses the whole script before it runs any of it.
        ast.parse((SOURCE / "bin/check-application").read_bytes(), "bin/check-application",
                  feature_version=SYSTEM_PYTHON)

    def test_the_setup_guide_names_the_minimum_python(self):
        guide = " ".join((SOURCE / "docs/running-screenr.md").read_text().split())
        self.assertIn("Python %d.%d or later" % PYTHON_MINIMUM, guide)

    def test_stale_installed_packages_stop_before_any_check(self):
        # A pull moved package-lock.json to Next.js 16.4.2 while node_modules kept 16.4.0 (#334).
        self.install(INSTALLED | {"node_modules/next": NEXT | {
            "version": "16.4.0", "resolved": "https://registry.npmjs.org/next/-/next-16.4.0.tgz",
            "integrity": "sha512-next-16.4.0"}})
        self.assert_stops_for_packages("node_modules/next: 16.4.0 is installed but 16.4.2 is locked")

    def test_any_difference_from_the_lockfile_stops_before_any_check(self):
        for installed, detail in (
                ({"node_modules/next": NEXT}, "node_modules/react: 19.3.1 is locked but not installed"),
                (INSTALLED | {"node_modules/left-pad": {"version": "1.3.0"}},
                 "node_modules/left-pad: 1.3.0 is installed but not in package-lock.json"),
                (INSTALLED | {"node_modules/next": NEXT | {"integrity": "sha512-rebuilt"}},
                 "node_modules/next: 16.4.2 is installed from another source than the locked one"),
                (INSTALLED | {"node_modules/@esbuild/linux-x64": LINUX_ESBUILD | {"version": "0.27.0"}},
                 "node_modules/@esbuild/linux-x64: 0.27.0 is installed but 0.28.2 is locked")):
            with self.subTest(detail=detail):
                self.install(installed)
                self.assert_stops_for_packages(detail)

    def test_missing_or_unreadable_installed_packages_stop_before_any_check(self):
        shutil.rmtree(self.repo / "node_modules")
        self.assert_stops_for_packages("No packages are installed", "node_modules/.package-lock.json")
        self.install(INSTALLED)
        (self.repo / "node_modules/.package-lock.json").write_text("{")
        self.assert_stops_for_packages("node_modules/.package-lock.json cannot be read")

    def test_installed_packages_may_leave_out_optional_ones_npm_skipped(self):
        # Only the packages count, not the project's own entry at the root.
        for installed, root in ((INSTALLED, False), (LOCKED, False), (INSTALLED, True)):
            with self.subTest(optional="node_modules/@esbuild/linux-x64" in installed, root=root):
                self.events.unlink(missing_ok=True)
                self.install(installed, root)
                result = self.check()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.recorded()[-1], ["npm", "run", SCRIPTS[-1]])

    def test_runs_the_python_tests_side_by_side(self):
        # Each probe waits for the other to start, which only tests that run at the same time can do.
        for name, other in (("first", "second"), ("second", "first")):
            self.write_probe(name, f"""
                started = Path(os.environ['CHECK_EVENTS']).with_name('{name}.started')
                started.touch()
                deadline = time.monotonic() + {HANG_SECONDS / 2}
                while not started.with_name('{other}.started').exists():
                    self.assertLess(time.monotonic(), deadline, 'test_{other} never ran beside this test')
                    time.sleep(0.05)
                """)
        result = self.check("--part", "static")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 2 tests", result.stdout)

    def test_a_python_test_that_ends_its_process_fails_while_the_others_still_run(self):
        self.write_probe("first", "os._exit(3)")
        result = self.check("--part", "static")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ERROR: test_probe (test_first.Probe.test_probe)\n" + "-" * 70 +
                      "\nIts test process exited with status 3 while it ran.", result.stdout)
        self.assertEqual(self.recorded(), [["shellcheck", "--shell=sh", "deploy.sh"], ["second"]])

    def test_python_tests_that_cannot_load_stop_before_any_runs(self):
        (self.repo / "tests/test_broken.py").write_text("import a_module_no_check_installs\n")
        result = self.check("--part", "static")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("No module named 'a_module_no_check_installs'", result.stderr)
        self.assertIn("The Python tests could not be loaded.", result.stderr)
        self.assertEqual(self.recorded(), [["shellcheck", "--shell=sh", "deploy.sh"]])

    def python_tests(self, *names):
        return subprocess.run([sys.executable, "-B", str(self.repo / "bin/_python_tests.py"), *names], cwd=self.repo,
                              env=self.env, text=True, capture_output=True, timeout=HANG_SECONDS)

    def test_the_python_tests_start_python3_scripts_on_their_own_python(self):
        # CI runs the tests again on the minimum Python, which must run the bin/ scripts they start too (#873).
        (self.tools / "python3").unlink()
        self.tool("python3", "import sys\nsys.exit('the python3 on PATH ran instead of the tests\\' Python')\n")
        self.write_probe("started", """
            import subprocess, sys
            script = Path(os.environ['CHECK_EVENTS']).with_name('script')
            script.write_text('#!/usr/bin/env python3\\nimport sys\\nprint(sys.executable)\\n')
            script.chmod(0o755)
            started = subprocess.run([str(script)], capture_output=True, text=True)
            self.assertEqual(started.returncode, 0, started.stderr)
            self.assertEqual(os.path.realpath(started.stdout.strip()), os.path.realpath(sys.executable))
            """)
        result = self.python_tests("test_started")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 1 tests", result.stdout)

    def test_the_python_tests_can_run_only_the_named_tests(self):
        result = self.python_tests("test_second")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 1 tests", result.stdout)
        self.assertEqual(self.recorded(), [["second"]])

    def test_named_python_tests_that_cannot_load_stop_before_any_runs(self):
        result = self.python_tests("test_second", "test_missing")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("No module named 'test_missing'", result.stderr)
        self.assertIn("The Python tests could not be loaded.", result.stderr)
        self.assertEqual(self.recorded(), [])

    def test_failures_propagate_and_stop_later_commands(self):
        result = self.check(FAIL_PYTHON="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("FAIL: test_probe (test_first.Probe.test_probe)", result.stdout)
        self.assertIn("AssertionError: '1' is not None : the test sets FAIL_PYTHON", result.stdout)
        self.assertNotIn("npm", [event[0] for event in self.recorded()])
        for index, script in enumerate(SCRIPTS):
            with self.subTest(script=script):
                self.events.unlink(missing_ok=True)
                result = self.check(FAIL_APPLICATION=script)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("application check failed: " + script, result.stderr)
                self.assertEqual([event for event in self.recorded() if event[0] == "npm"],
                                 [["npm", "run", name] for name in SCRIPTS[:index + 1]])

    def test_a_full_run_ignores_an_inherited_application_test_shard(self):
        result = self.check(SCREENR_TEST_SHARD="1/2")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(["npm", "run", "test"], self.recorded())

    def test_ci_parts_split_the_full_run(self):
        static = [["shellcheck", "--shell=sh", "deploy.sh"], ["first"], ["second"],
                  ["npm", "run", "format:check"], ["npm", "run", "typecheck"]]
        for args, events in (
                (["--part", "static"], static),
                (["--part", "app"], [["npm", "run", "test"]]),
                (["--part", "app", "--shard", "2/3"], [["npm", "run", "test", "SCREENR_TEST_SHARD=2/3"]]),
                (["--part", "browser"], [["npm", "run", "test:browser"]]),
                (["--part", "browser", "--shard", "3/3"], [["npm", "run", "test:browser", "--", "--shard=3/3"]])):
            with self.subTest(args=args):
                self.events.unlink(missing_ok=True)
                result = self.check(*args, SCREENR_TEST_SHARD="1/2")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.recorded(), events)
                self.assertIn(f"Application {args[1]} checks passed", result.stdout)

    def test_ci_parts_never_run_ios_checks(self):
        self.on_mac_with_main()
        self.edit_app()
        for part in ("static", "app", "browser"):
            with self.subTest(part=part):
                result = self.check("--part", part)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertNotIn("check-ios", [event[0] for event in self.recorded()])

    def test_invalid_parts_and_shards_stop_before_any_check(self):
        for args in (["--part", "ios"], ["--shard", "1/2"], ["--part", "static", "--shard", "1/2"],
                     ["--part", "app", "--shard", "0/2"], ["--part", "app", "--shard", "3/2"],
                     ["--part", "browser", "--shard", "1"], ["--part", "browser", "--shard", "a/b"]):
            with self.subTest(args=args):
                result = self.check(*args)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("usage: check-application", result.stderr)
                self.assertEqual(self.recorded(), [])

    def test_failures_in_a_part_propagate(self):
        result = self.check("--part", "static", FAIL_APPLICATION="typecheck")
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("Application static checks passed", result.stdout)
        result = self.check("--part", "browser", "--shard", "1/2", FAIL_APPLICATION="--shard=1/2")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("application check failed: --shard=1/2", result.stderr)

    def test_skips_ios_checks_without_xcode(self):
        (self.repo / "ios").mkdir()
        (self.repo / "ios/Changed.swift").write_text("struct Changed {}\n")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("check-ios", [event[0] for event in self.recorded()])
        self.assertIn("Skipping iOS checks: they need macOS with Xcode.", result.stdout)

    def test_runs_ios_checks_on_a_mac_for_a_committed_ios_change(self):
        self.on_mac_with_main()
        self.edit_app()
        self.git("commit", "--quiet", "--all", "--message", "Edit the app")
        self.assert_ios_checks_run_last()

    def test_runs_ios_checks_on_a_mac_for_a_staged_or_unstaged_ios_change(self):
        self.on_mac_with_main()
        self.edit_app()
        self.assert_ios_checks_run_last()
        self.events.unlink()
        self.git("add", "--all")
        self.assert_ios_checks_run_last()

    def test_runs_ios_checks_on_a_mac_for_an_untracked_ios_file(self):
        self.on_mac_with_main()
        (self.repo / "ios/Screenr/New.swift").write_text("struct New {}\n")
        self.assert_ios_checks_run_last()

    def test_skips_ios_checks_on_a_mac_when_ios_matches_main(self):
        self.on_mac_with_main()
        (self.repo / "ops/deploy.sh").write_text("#!/bin/sh\nexit 0\n# Edited.\n")
        self.git("commit", "--quiet", "--all", "--message", "Web only")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("check-ios", [event[0] for event in self.recorded()])
        self.assertIn("Skipping iOS checks: the iOS files match origin/main", result.stdout)

    def test_skips_ios_checks_on_a_mac_for_changes_to_markdown_directly_in_ios(self):
        self.on_mac_with_main()
        (self.repo / "ios/README.md").write_text("# The iPhone app\n")
        self.git("add", "--all")
        self.git("commit", "--quiet", "--message", "Document the app")
        (self.repo / "ios/AGENTS.md").write_text("# Rules\n")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("check-ios", [event[0] for event in self.recorded()])
        self.assertIn("Skipping iOS checks: the iOS files match origin/main", result.stdout)

    def test_runs_ios_checks_on_a_mac_for_markdown_in_a_folder_under_ios(self):
        # Xcode builds every file in the app's synchronized folder, Markdown included.
        self.on_mac_with_main()
        (self.repo / "ios/Screenr/Notes.md").write_text("Draft notes.\n")
        self.assert_ios_checks_run_last()

    def test_runs_ios_checks_on_a_mac_for_a_change_to_what_or_how_they_check(self):
        self.on_mac_with_main()
        for name in ("bin/format-swift", "bin/simulator-relay", "Packages/AppTelemetry/Sources/Telemetry.swift"):
            with self.subTest(file=name):
                self.events.unlink(missing_ok=True)
                path = self.repo / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("# Changed.\n")
                self.assert_ios_checks_run_last()
                self.git("clean", "--quiet", "--force", "-d", "--", name)
                self.git("checkout", "--quiet", "--", ".")
        settings = self.repo / ".project-starter.json"
        settings.write_text(settings.read_text().replace('"iPhone"', '"iPhone", "iPad"'))
        self.git("commit", "--quiet", "--all", "--message", "Check the iPad too")
        self.events.unlink()
        self.assert_ios_checks_run_last()

    def test_runs_ios_checks_on_a_mac_without_origin_main(self):
        self.on_mac_with_main()
        self.git("update-ref", "-d", "refs/remotes/origin/main")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(IOS_CHECK, self.recorded())
        self.assertIn("Running iOS checks: there is no origin/main to compare the iOS files with.", result.stdout)

    def test_ios_check_failures_fail_the_application_checks(self):
        self.on_mac_with_main()
        self.edit_app()
        result = self.check(FAIL_IOS="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.recorded()[-1], IOS_CHECK)
        self.assertNotIn("Application checks passed", result.stdout)

    def ios_checks_that_fail_once(self, summary):
        """Have bin/check-ios fail on its first run, leaving evidence whose test results have this summary."""
        self.on_mac_with_main()
        self.edit_app()
        self.tool("xcrun", "import os, sys\nfrom pathlib import Path\n"
                           "assert sys.argv[1:5] == ['xcresulttool', 'get', 'test-results', 'summary']\n"
                           "print((Path(sys.argv[-1]) / 'summary.json').read_text())\n")
        (self.repo / "bin/check-ios").write_text(
            "#!" + sys.executable + "\nimport json, os, sys\nfrom pathlib import Path\n"
            "open(os.environ['CHECK_EVENTS'], 'a').write(json.dumps(['check-ios', *sys.argv[1:]]) + '\\n')\n"
            "runs = Path('.build/xcode/check')\n"
            "first = not (runs / '20261222-090000-b').exists()\n"
            "bundle = runs / '20261222-090000-b/Tests-iPhone.xcresult'\n"
            "if first:\n"
            "    bundle.mkdir(parents=True)\n"
            f"    (bundle / 'summary.json').write_text({json.dumps(json.dumps(summary))})\n"
            "sys.exit(1 if first else 0)\n")
        # An earlier run's evidence is no part of this one's.
        earlier = self.repo / ".build/xcode/check/20261221-090000-a/Tests-iPhone.xcresult"
        earlier.mkdir(parents=True)
        (earlier / "summary.json").write_text("{}")

    def test_ios_checks_run_once_more_when_every_failure_came_from_outside_the_tests(self):
        tests = "test://com.apple.xcode/Screenr/ScreenrUITests/"
        self.ios_checks_that_fail_once({"failedTests": 3, "testFailures": [
            {"testIdentifierURL": tests + "ReportTests/testReports",
             "failureText": "Test crashed with signal term."},
            {"testIdentifierURL": tests + "FeedTests/testFeed", "failureText": "Test crashed with signal kill."},
            {"targetName": "ScreenrAppTests",
             "failureText": "Failed to install or launch the test runner\nUnderlying error"}]})
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.recorded()[-3:], [IOS_CHECK, IOS_CHECK, ["ios-packages", "share"]])
        self.assertIn("so they run once more:\n  testReports: Test crashed with signal term.\n  testFeed: Test "
                      "crashed with signal kill.\n  ScreenrAppTests: Failed to install or launch the test runner\n",
                      result.stdout)

    def test_ios_checks_with_any_other_failure_do_not_run_again(self):
        stopped = {"testIdentifierURL": "test://com.apple.xcode/Screenr/ScreenrUITests/FeedTests/testFeed",
                   "failureText": "Test crashed with signal term."}
        self.ios_checks_that_fail_once({})
        for summary in (
                {"failedTests": 2, "testFailures": [stopped, stopped | {"failureText": "XCTAssertTrue failed"}]},
                {"failedTests": 1, "testFailures": [stopped | {"failureText": "Test crashed with signal abrt."}]},
                # A failure that the summary counts but doesn't list, or none, as after a warning.
                {"failedTests": 2, "testFailures": [stopped]}, {"failedTests": 0}):
            with self.subTest(summary=summary):
                shutil.rmtree(self.repo / ".build", ignore_errors=True)
                self.events.unlink(missing_ok=True)
                script = self.repo / "bin/check-ios"
                script.write_text(re.sub(r"write_text\(.*\)", lambda _: f"write_text({json.dumps(json.dumps(summary))})",
                                         script.read_text()))
                result = self.check()
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual([event for event in self.recorded() if event[0] == "check-ios"], [IOS_CHECK])

    def test_a_stopped_run_stops_the_ios_checks_and_waits_for_their_cleanup(self):
        self.on_mac_with_main()
        self.edit_app()
        cleaned = self.repo / "cleaned"
        (self.repo / "bin/check-ios").write_text(
            "#!" + sys.executable + "\nimport signal, sys, time\nfrom pathlib import Path\n"
            "def stop(*_):\n    time.sleep(0.5)\n    Path('cleaned').touch()\n    sys.exit(130)\n"
            "signal.signal(signal.SIGTERM, stop)\nprint('checking', flush=True)\n"
            f"time.sleep({HANG_SECONDS})\n")
        process = subprocess.Popen([str(self.repo / "bin/check-application")], cwd=self.repo, env=self.env, text=True,
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.addCleanup(lambda: (process.poll() is None and process.kill(), process.stdout.close()))
        for line in process.stdout:
            if line == "checking\n":
                break
        process.terminate()
        self.assertEqual(process.wait(timeout=HANG_SECONDS), 128 + signal.SIGTERM)
        self.assertTrue(cleaned.exists())

    def start(self, name, *args, **extra):
        """Start a run in the background, with its own events and output files named for it, and stop it and what
        it started if the test ends first."""
        events = self.events.with_name(f"{name}.jsonl")
        with self.events.with_name(f"{name}.out").open("w") as output:
            process = subprocess.Popen([str(self.repo / "bin/check-application"), *args], cwd=self.repo,
                                       env=self.env | {"CHECK_EVENTS": str(events)} | extra, stdin=subprocess.PIPE,
                                       stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        process.name = name

        def stop():
            self.kill_group(process.pid)
            process.stdin.close()
            process.wait(timeout=HANG_SECONDS)
        self.addCleanup(stop)
        return process

    @staticmethod
    def kill_group(group):
        # Once the test has stopped a group, macOS can refuse it with EPERM while its processes finish exiting.
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(group, signal.SIGKILL)

    @staticmethod
    def group_members(group):
        """List the processes of this group that still run, leaving out any that only wait to be reaped."""
        listing = subprocess.run(["ps", "-A", "-o", "pgid=,stat=,pid=,command="], text=True, capture_output=True,
                                 check=True, timeout=HANG_SECONDS)
        members = [line.split(maxsplit=2) for line in listing.stdout.splitlines()]
        return [process for member, state, process in members if int(member) == group and not state.startswith("Z")]

    def output(self, process):
        return self.events.with_name(f"{process.name}.out").read_text()

    def wait_until(self, ready, failure, process):
        """Wait until ready() is true, failing at once if process, the run it waits on, exits first.

        Only a hang reaches the bound, HANG_SECONDS: a loaded Mac can start each fake step seconds late.
        """
        deadline = time.monotonic() + HANG_SECONDS
        while not ready():
            # What the run does before it exits, it has done by the time it exits, so look once more.
            if process.poll() is not None and not ready():
                self.fail(f"{failure}: the run exited with status {process.returncode} first:\n"
                          + self.output(process))
            self.assertLess(time.monotonic(), deadline, failure)
            time.sleep(0.05)

    def lines(self, process, count):
        """Wait until a started run has written at least count whole lines, and return them all."""
        self.wait_until(lambda: self.output(process).count("\n") >= count, f"the run wrote fewer than {count} lines",
                        process)
        return self.output(process).splitlines()

    def wait_for_hang(self, process):
        """Wait until a run reaches its hanging step."""
        events = self.events.with_name(f"{process.name}.jsonl")
        self.wait_until(lambda: events.exists() and ["hung"] in map(json.loads, events.read_text().splitlines()),
                        "the run never reached its hanging step", process)

    def finish(self, process):
        """Wait for a started run to end, and return its output."""
        process.wait(timeout=HANG_SECONDS)
        return self.output(process)

    @contextlib.contextmanager
    def holding_slots(self, *numbers):
        """Hold these slots, as other runs on the Mac would, until the block ends, and yield their open files."""
        with contextlib.ExitStack() as stack:
            slots = []
            for number in numbers:
                slot = stack.enter_context((self.slots / f"screenr-check-application-slot-{number}.lock").open("w"))
                fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)
                slots.append(slot)
            yield slots

    def free_slots(self, count):
        """Name the slots that no run holds."""
        free = []
        for number in range(1, count + 1):
            with (self.slots / f"screenr-check-application-slot-{number}.lock").open("a") as slot:
                try:
                    fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    continue
                free.append(number)
        return free

    def with_slots(self, count):
        """Give this checkout's copy of the check count slots, as a Mac with more would have, and return count."""
        script = self.repo / "bin/check-application"
        text, replaced = re.subn(r"^SLOTS = \d+$", f"SLOTS = {count}", script.read_text(), flags=re.M)
        self.assertEqual(replaced, 1)
        script.write_text(text)
        return count

    def test_at_most_slots_runs_check_at_once_and_the_rest_wait_naming_the_holders(self):
        root = self.repo.resolve()
        for count in sorted({SLOTS, 3}):
            with self.subTest(slots=count):
                self.with_slots(count)
                holders = []
                for number in range(1, count + 1):
                    holder = self.start(f"holder-{count}-{number}", "--part", "app", HANG_APPLICATION="test")
                    self.wait_for_hang(holder)
                    # It took its slot before its first step.
                    self.assertEqual(self.output(holder), f"Took application check slot {number} of {count}.\n")
                    holders.append(holder)
                self.assertEqual(self.free_slots(count), [])
                waiter = self.start(f"waiter-{count}", "--part", "app")
                lines = self.lines(waiter, 1 + count)
                self.assertEqual(lines[0], "Waiting for an application check slot, held by other bin/check-application "
                                           "runs on this Mac:")
                for holder, line in zip(holders, lines[1:]):
                    self.assertRegex(line, rf"^  pid {holder.pid} since \d{{4}}-\d\d-\d\d \d\d:\d\d:\d\d \S+: "
                                           rf"bin/check-application --part app in {re.escape(str(root))}$")
                # It runs no check while it waits.
                self.assertFalse(self.events.with_name(f"waiter-{count}.jsonl").exists())
                # The system frees a killed run's slot, though the step it started still runs.
                holders[-1].kill()
                holders[-1].wait(timeout=HANG_SECONDS)
                lines = self.finish(waiter).splitlines()
                self.assertEqual(waiter.returncode, 0, "\n".join(lines))
                self.assertRegex(lines[1 + count],
                                 rf"^Took application check slot {count} of {count} after waiting \d+\.\d minutes\.$")
                self.assertEqual(lines[-1], "Application app checks passed.")
                self.assertEqual(self.events.with_name(f"waiter-{count}.jsonl").read_text(),
                                 json.dumps(["npm", "run", "test"]) + "\n")
                for holder in holders:
                    os.killpg(holder.pid, signal.SIGKILL)
                    holder.wait(timeout=HANG_SECONDS)

    def test_a_hung_run_ends_when_its_test_process_is_killed(self):
        # A killed test process runs no cleanup, and the run's own session keeps the kill from reaching it (#932).
        killed = textwrap.dedent("""
            import os, signal
            from test_check_application import CheckApplicationTests
            case = CheckApplicationTests()
            case.setUp()
            run = case.start("hung", "--part", "app", HANG_APPLICATION="test")
            case.wait_for_hang(run)
            print(run.pid, flush=True)
            os.kill(os.getpid(), signal.SIGKILL)
            """)
        # It can't remove its temporary folder either, so that goes in this test's.
        result = subprocess.run([sys.executable, "-B", "-c", killed], cwd=SOURCE / "tests",
                                env=os.environ | {"TMPDIR": str(self.tools.parent)}, text=True, capture_output=True,
                                timeout=HANG_SECONDS)
        self.assertEqual(result.returncode, -signal.SIGKILL, result.stderr)
        group = int(result.stdout)
        self.addCleanup(self.kill_group, group)
        deadline = time.monotonic() + HANG_SECONDS
        while running := self.group_members(group):
            self.assertLess(time.monotonic(), deadline, f"these processes still run: {running}")
            time.sleep(0.05)

    def test_a_waiting_run_names_each_new_holder(self):
        count = self.with_slots(3)
        with self.holding_slots(*range(1, count + 1)) as slots:
            slots[0].write("pid 1 since 2026-12-13 22:00:00 PST: bin/check-application in /first\n")
            slots[0].flush()
            waiter = self.start("waiter")
            # A slot whose holder has written no record yet belongs to a run that is just starting.
            self.assertEqual(self.lines(waiter, 1 + count), [
                "Waiting for an application check slot, held by other bin/check-application runs on this Mac:",
                "  pid 1 since 2026-12-13 22:00:00 PST: bin/check-application in /first",
                *["  a run that is just starting"] * (count - 1)])
            # Another run took the first slot between two looks. A run writes its record over the last one at once.
            os.pwrite(slots[0].fileno(),
                      b"pid 2 since 2026-12-13 22:05:00 PST: bin/check-application --part app in /second\n", 0)
            self.assertEqual(self.lines(waiter, 2 + 2 * count)[1 + count:], [
                "Still waiting for an application check slot, now held by:",
                "  pid 2 since 2026-12-13 22:05:00 PST: bin/check-application --part app in /second",
                *["  a run that is just starting"] * (count - 1)])
        lines = self.finish(waiter).splitlines()
        self.assertEqual(waiter.returncode, 0, "\n".join(lines))
        self.assertRegex(lines[2 + 2 * count], r"^Took application check slot \d of 3 after waiting \d+\.\d minutes\.$")

    def test_ci_takes_no_slot(self):
        with self.holding_slots(*range(1, SLOTS + 1)):
            result = self.check(GITHUB_ACTIONS="true")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("slot", result.stdout)
        self.assertEqual(self.recorded()[-1], ["npm", "run", SCRIPTS[-1]])

    def test_a_run_holds_its_slot_through_its_checks_and_frees_it_for_the_ios_checks(self):
        self.on_mac_with_main()
        self.edit_app()
        # Each step records which slots are free as it runs.
        observe = ("import fcntl, json, os, sys\n"
                   "free = []\n"
                   "for number in range(1, int(os.environ['CHECK_SLOTS']) + 1):\n"
                   "    with open(os.path.join(os.environ['SCREENR_CHECK_APPLICATION_SLOT_DIR'], "
                   "f'screenr-check-application-slot-{number}.lock'), 'a') as slot:\n"
                   "        try:\n"
                   "            fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)\n"
                   "        except BlockingIOError:\n"
                   "            continue\n"
                   "        free.append(number)\n"
                   "open(os.environ['CHECK_EVENTS'], 'a').write(json.dumps([os.path.basename(sys.argv[0]), "
                   "sys.argv[-1], free]) + '\\n')\n")
        self.tool("npm", observe)
        (self.repo / "bin/check-ios").write_text("#!" + sys.executable + "\n" + observe)
        with self.holding_slots(*range(1, SLOTS)):
            result = self.check(CHECK_SLOTS=str(SLOTS))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"Took application check slot {SLOTS} of {SLOTS}.", result.stdout)
        steps = [event for event in self.recorded() if event[0] in ("npm", "check-ios")]
        self.assertEqual(steps, [*[["npm", script, []] for script in SCRIPTS], ["check-ios", "--reuse", [SLOTS]]])


class WorkflowTests(unittest.TestCase):
    """CI's parallel jobs run every part of the full check, and deployment waits for all of them."""

    def setUp(self):
        jobs = (SOURCE / ".github/workflows/check.yml").read_text().split("\njobs:\n")[1]
        self.jobs = dict(re.findall(r"^  ([a-z]+):\n((?:(?:    .*)?\n)*)", jobs, re.M))

    def test_ci_runs_the_foundation_and_every_part_and_shard(self):
        script = ast.parse((SOURCE / "bin/check-application").read_text())
        parts = next(ast.literal_eval(node.value) for node in script.body
                     if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) == "PARTS")
        self.assertIn("        run: ./bin/check\n", self.jobs["static"])
        for part in parts:
            with self.subTest(part=part):
                job = self.jobs[part]
                if part == "static":
                    self.assertIn("        run: bin/check-application --part static\n", job)
                    continue
                self.assertIn(f"run: bin/check-application --part {part} "
                              "--shard ${{ matrix.shard }}/${{ strategy.job-total }}\n", job)
                shards = json.loads(re.search(r"^        shard: (\[.*\])$", job, re.M)[1])
                self.assertEqual(shards, list(range(1, len(shards) + 1)))

    def test_check_reports_every_check_job_and_gates_deployment(self):
        checks = [name for name in self.jobs if name not in ("check", "deploy", "acceptance")]
        self.assertEqual(sorted(checks), list(CHECK_JOBS))
        self.assertIn(f"    needs: [{', '.join(checks)}]\n", self.jobs["check"])
        self.assertIn("    if: ${{ !cancelled() }}\n", self.jobs["check"])
        self.assertIn("    needs: [check, release]\n", self.jobs["deploy"])
        # Without an if of its own, this job runs only after a successful deployment.
        self.assertIn("    needs: deploy\n", self.jobs["acceptance"])
        self.assertNotRegex(self.jobs["acceptance"], r"(?m)^    if:")

    def test_every_check_job_runs_for_every_change(self):
        # A change to Markdown alone can fail a check (#470), so no job waits
        # on another or decides to skip.
        for name in CHECK_JOBS:
            with self.subTest(job=name):
                self.assertNotRegex(self.jobs[name], r"(?m)^    (needs|if):")

    def test_check_passes_only_when_every_job_passed(self):
        script = textwrap.dedent(self.jobs["check"].split("        run: |\n", 1)[1])

        def check(**results):
            needs = {name: {"result": results.get(name, "success"), "outputs": {}} for name in CHECK_JOBS}
            # GitHub runs a step's script with these bash options.
            return subprocess.run(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script],
                                  env={**os.environ, "NEEDS": json.dumps(needs)},
                                  capture_output=True, text=True).returncode == 0

        self.assertTrue(check())
        for name in CHECK_JOBS:
            for result in ("failure", "cancelled", "skipped"):
                with self.subTest(job=name, result=result):
                    self.assertFalse(check(**{name: result}))

    def test_every_run_packages_the_release_and_only_a_deployment_uploads_it(self):
        # A pull request that breaks packaging fails CI instead of blocking the next deployment.
        steps = re.split(r"^      - ", self.jobs["release"], flags=re.M)[1:]
        find = lambda text: next(step for step in steps if text in step)
        package = find("npm run release:package\n")
        for text in ("uses: ./.github/actions/node-lts\n", "npm run release:package\n"):
            with self.subTest(step=text):
                self.assertNotRegex(find(text), r"(?m)^(        )?if:")
        self.assertLess(package.index("npm ci\n"), package.index("npm run build\n"))
        self.assertLess(package.index("npm run build\n"), package.index("npm run release:package\n"))
        deploying = "steps.decision.outputs.deploy == 'true' && github.repository == 'jubishop/screenr'"
        self.assertIn(f"        if: {deploying}\n", find("uses: actions/upload-artifact@"))
        self.assertIn("    if: needs.release.outputs.deploy == 'true' && github.repository == 'jubishop/screenr'\n",
                      self.jobs["deploy"])

    def test_check_jobs_use_the_ubuntu_mirror_only_for_missing_tools(self):
        # A slow mirror held Playwright's --with-deps past a job's timeout (#320).
        # The runner image already has Chromium's libraries and ShellCheck.
        for name in ("app", "browser"):
            with self.subTest(job=name):
                job = re.sub(r"^ *#.*\n", "", self.jobs[name], flags=re.M)
                self.assertIn("      - run: npx playwright install --only-shell chromium\n", job)
                for apt in ("--with-deps", "install-deps", "apt-get", "ci-apt.conf"):
                    self.assertNotIn(apt, job)
        static = self.jobs["static"]
        guard = static.index("if ! command -v shellcheck >/dev/null; then\n")
        end = static.index("fi\n", guard)
        uses = [use.start() for use in re.finditer("apt-get", static)]
        self.assertTrue(uses)
        self.assertTrue(all(guard < use < end for use in uses), static)
        # tests/test_ci_apt.py exercises the policy that the static job installs.
        self.assertIn("sudo install -m 0644 .github/ci-apt.conf /etc/apt/apt.conf.d/99-screenr-ci\n",
                      static[:guard])

    def test_every_ci_database_runs_without_jit(self):
        # Compiling the feed query on each read held an app shard past its timeout (#770).
        databases = [name for name, job in self.jobs.items() if "        image: postgres:" in job]
        self.assertIn("app", databases)
        for name in databases:
            with self.subTest(job=name):
                self.assertIn("        command: postgres -c jit=off\n", self.jobs[name])


if __name__ == "__main__":
    unittest.main()
