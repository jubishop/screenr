"""Check that ScreenrKit's package tests do not touch UserDefaults.

`swift test` runs ScreenrKitTests directly on macOS, outside any Simulator
sandbox. Creating a `UserDefaults(suiteName:)` there leaves an empty 42-byte
plist behind in `~/Library/Preferences/` even after `removePersistentDomain`,
so every run adds more files to the Mac's preferences directory. Package tests
must use an in-memory `DefaultsStorage` instead; Simulator-hosted tests in
`ios/ScreenrAppTests` cover real `UserDefaults`.
"""

from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
PACKAGE_TESTS = Path("ios/ScreenrKit/Tests")
USER_DEFAULTS = re.compile(r"\bUserDefaults\b")


def user_defaults_references(root):
    """Each Swift line in ScreenrKit's package tests, outside comments, that names UserDefaults."""
    found = []
    for path in sorted((root / PACKAGE_TESTS).rglob("*.swift")):
        relative = path.relative_to(root)
        for number, line in enumerate(path.read_text().splitlines(), 1):
            if not line.lstrip().startswith("//") and USER_DEFAULTS.search(line):
                found.append(f"{relative}:{number}: {line.strip()}")
    return found


class IOSPackageTestDefaultsTests(unittest.TestCase):
    def test_screenrkit_package_tests_do_not_use_user_defaults(self):
        self.assertEqual(
            [],
            user_defaults_references(ROOT),
            "ScreenrKitTests runs directly on macOS via `swift test`, where "
            "`UserDefaults(suiteName:)` leaves empty plist files in ~/Library/Preferences/ "
            "even after removePersistentDomain. Use InMemoryDefaults instead.",
        )

    def test_the_check_reads_screenrkit_package_tests(self):
        # A moved package test directory would leave this check passing without reading anything.
        swift_files = list((ROOT / PACKAGE_TESTS).rglob("*.swift"))
        self.assertTrue(swift_files, f"Expected Swift test files under {PACKAGE_TESTS}")


if __name__ == "__main__":
    unittest.main()
