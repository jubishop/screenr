"""Verify that this repository's pre-push gate runs the ios-app bundle's with Screenr's own settings.

The bundle's own tests cover its gate; these cover the files that Screenr's checkedPaths names.
"""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from _process_waits import HANG_SECONDS

SOURCE = Path(__file__).resolve().parents[1]
XCODEBUILD = """#!/bin/sh
printf 'Xcode 27.0\\nBuild version 27A266a\\n'
"""
# What bin/check-ios does once it passes.
RECORD = """import sys
sys.path.insert(0, "bin")
import _ios_app as app
settings = app.settings(*app.CHECKS)
app.record(app.working_key(settings), app.toolchain(), "evidence")
"""


class PrePushTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="screenr pre-push ")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name).resolve()
        tools = base / "tools"
        tools.mkdir()
        (tools / "python3").symlink_to(sys.executable)
        (tools / "xcodebuild").write_text(XCODEBUILD)
        (tools / "xcodebuild").chmod(0o755)
        self.env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        self.env.update(PATH=f"{tools}:{Path(shutil.which('git')).parent}:/usr/bin:/bin", PYTHONDONTWRITEBYTECODE="1",
                        GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        self.repo, remote = base / "checkout", base / "remote.git"
        modules = [str(path.relative_to(SOURCE)) for path in (SOURCE / "bin").glob("_*.py")]
        for name in (*modules, "bin/check-ios", "bin/check-swift-results", "bin/format-swift",
                     "bin/pre-push-application", "bin/pre-push-ios", "bin/simulator-relay"):
            (self.repo / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SOURCE / name, self.repo / name)
        # Without a map of UI tests, the gate asks for a pass that ran them all, and the checkout needs no tests here.
        manifest = json.loads((SOURCE / ".project-starter.json").read_text())
        manifest["bundles"]["ios-app"]["uiTestMap"] = ""
        self.write(".project-starter.json", json.dumps(manifest))
        self.write("ios/Screenr/ScreenrApp.swift", "struct ScreenrApp {}\n")
        self.git("init", "--quiet", "--initial-branch=main")
        self.git("init", "--quiet", "--bare", str(remote))
        self.git("remote", "add", "origin", str(remote))
        self.git("add", "--all")
        self.git("commit", "--quiet", "--message", "Main")
        self.git("push", "--quiet", "origin", "main")
        self.git("remote", "set-head", "origin", "main")
        # Project Starter's managed bin/hooks/pre-push runs this checkout's bin/pre-push-application the same way.
        (self.repo / ".git/hooks").mkdir(exist_ok=True)
        (self.repo / ".git/hooks/pre-push").symlink_to(self.repo / "bin/pre-push-application")
        self.git("switch", "--quiet", "--create", "change")

    def write(self, name, text):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def git(self, *args, check=True):
        return subprocess.run(["git", "-c", "user.name=Push", "-c", "user.email=push@example.invalid", *args],
                              cwd=self.repo, env=self.env, check=check, capture_output=True, text=True,
                              timeout=HANG_SECONDS)

    def push(self, name):
        """Commit a change to this file on a new branch from main, and return the result of pushing it."""
        self.git("switch", "--quiet", "--force-create", "change", "main")
        path = self.repo / name
        self.write(name, (path.read_text() if path.exists() else "") + "# Changed.\n")
        self.git("add", "--all")
        self.git("commit", "--quiet", "--message", f"Change {name}")
        return self.git("push", "--force", "origin", "change", check=False)

    def test_a_push_that_changes_what_the_ios_check_covers_needs_its_recorded_pass(self):
        for name in ("ios/Screenr/ScreenrApp.swift", "ios/Screenr/Notes.md", "bin/simulator-relay",
                     "Packages/AppTelemetry/Sources/AppTelemetry/Telemetry.swift"):
            with self.subTest(file=name):
                result = self.push(name)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Run bin/check-ios --landing --reuse in this checkout", result.stderr)
                subprocess.run([sys.executable, "-c", RECORD], cwd=self.repo, env=self.env, check=True,
                               timeout=HANG_SECONDS)
                result = self.git("push", "--force", "origin", "change", check=False)
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_a_push_that_leaves_them_alone_needs_none(self):
        for name in ("ios/README.md", "bin/pre-push-application", "scripts/app-store-listing.ts"):
            with self.subTest(file=name):
                result = self.push(name)
                self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
