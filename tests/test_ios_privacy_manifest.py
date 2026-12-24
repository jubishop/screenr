"""Check that the iPhone app and its extensions ship valid privacy manifests.

Xcode generates a privacy report only in its Organizer window, with no CLI
command, so this check verifies two things on every run:

1. Each target that ships an executable (Screenr, ScreenrShare, and
   ScreenrNotificationService) has a well-formed PrivacyInfo.xcprivacy file
   declaring no tracking and only Apple-approved required-reason API
   categories and reason codes.
2. Every Apple required-reason API category referenced in a target's own Swift
   sources, or in ScreenrKit or AppTelemetry, which every target links
   statically, is declared in that target's PrivacyInfo.xcprivacy.
"""

from pathlib import Path
import plistlib
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]

SCREENR_KIT = "ios/ScreenrKit/Sources/ScreenrKit"
# Every target links AppTelemetry through ScreenrKit.
APP_TELEMETRY = "Packages/AppTelemetry/Sources"
TARGETS = {
    "Screenr": (
        Path("ios/Screenr/PrivacyInfo.xcprivacy"),
        ("ios/Screenr", SCREENR_KIT, APP_TELEMETRY),
    ),
    "ScreenrShare": (
        Path("ios/ScreenrShare/PrivacyInfo.xcprivacy"),
        ("ios/ScreenrShare", SCREENR_KIT, APP_TELEMETRY),
    ),
    "ScreenrNotificationService": (
        Path("ios/ScreenrNotificationService/PrivacyInfo.xcprivacy"),
        ("ios/ScreenrNotificationService", SCREENR_KIT, APP_TELEMETRY),
    ),
}

# Apple's required-reason API categories and the reason codes approved for apps
# and app extensions (SDK-only codes such as 0A2A.1 and C56D.1 are excluded).
APPROVED_REASONS = {
    "NSPrivacyAccessedAPICategoryFileTimestamp": {
        "DDA9.1",
        "C617.1",
        "3B52.1",
    },
    "NSPrivacyAccessedAPICategorySystemBootTime": {
        "35F9.1",
        "8FFB.1",
        "3D61.1",
    },
    "NSPrivacyAccessedAPICategoryDiskSpace": {
        "85F4.1",
        "E174.1",
        "7D9E.1",
        "B728.1",
    },
    "NSPrivacyAccessedAPICategoryActiveKeyboards": {
        "3EC4.1",
        "54BD.1",
    },
    "NSPrivacyAccessedAPICategoryUserDefaults": {
        "CA92.1",
        "1C8F.1",
        "AC6B.1",
    },
}

# API symbols Apple lists for each required-reason API category.
CATEGORY_PATTERNS = {
    "NSPrivacyAccessedAPICategoryFileTimestamp": re.compile(
        r"\b(?:"
        r"creationDate|creationDateKey|fileCreationDate|modificationDate|fileModificationDate"
        r"|contentModificationDateKey|contentAccessDateKey|attributeModificationDateKey"
        r"|NSFileCreationDate|NSFileModificationDate"
        r"|NSURLCreationDateKey|NSURLContentModificationDateKey"
        r"|NSURLContentAccessDateKey|NSURLAttributeModificationDateKey"
        r"|getattrlist|getattrlistbulk|fgetattrlist|getattrlistat"
        r"|fstat|fstatat|lstat"
        r")\b|\bstat\s*\("
    ),
    "NSPrivacyAccessedAPICategorySystemBootTime": re.compile(
        r"\b(?:systemUptime|mach_absolute_time|mach_continuous_time)\b"
    ),
    "NSPrivacyAccessedAPICategoryDiskSpace": re.compile(
        r"\b(?:"
        r"volumeAvailableCapacityKey|volumeAvailableCapacityForImportantUsageKey"
        r"|volumeAvailableCapacityForOpportunisticUsageKey|volumeTotalCapacityKey"
        r"|NSURLVolumeAvailableCapacityKey|NSURLVolumeAvailableCapacityForImportantUsageKey"
        r"|NSURLVolumeAvailableCapacityForOpportunisticUsageKey|NSURLVolumeTotalCapacityKey"
        r"|systemFreeSize|systemSize|NSFileSystemFreeSize|NSFileSystemSize"
        r"|statfs|statvfs|fstatfs|fstatvfs"
        # Apple lists these under file timestamps too, so a use needs both.
        r"|getattrlist|fgetattrlist|getattrlistat"
        r")\b"
    ),
    "NSPrivacyAccessedAPICategoryActiveKeyboards": re.compile(
        r"\bactiveInputModes\b"
    ),
    "NSPrivacyAccessedAPICategoryUserDefaults": re.compile(
        r"\b(?:UserDefaults|NSUserDefaults)\b|@AppStorage\b"
    ),
}

STANDARD_USER_DEFAULTS = re.compile(
    r"\b(?:UserDefaults|NSUserDefaults)\.standard\b"
    r"|\b(?:UserDefaults|NSUserDefaults)\s*\(\s*\)"
    r"|defaults:\s*\.standard\b|@AppStorage\b"
)
APP_GROUP_USER_DEFAULTS = re.compile(
    r"\b(?:UserDefaults|NSUserDefaults)\s*\(\s*suiteName:"
)

# Strip comments and string literals before scanning Swift code so doc prose or
# strings naming an API never trigger false positives.
SWIFT_NON_CODE = re.compile(
    r"//[^\n]*|/\*.*?\*/|\"\"\"[\s\S]*?\"\"\"|\"(?:\\.|[^\"\\\n])*\"",
    re.DOTALL,
)


def strip_non_code(source):
    return SWIFT_NON_CODE.sub(" ", source)


def scan_swift_text(source):
    """Return {category: [matching snippets]} found in a Swift source string."""
    code = strip_non_code(source)
    found = {}
    for category, pattern in CATEGORY_PATTERNS.items():
        matches = [match.group(0) for match in pattern.finditer(code)]
        if matches:
            found[category] = matches
    return found


def scan_directories(root, directories):
    """Return {category: [(relative_path, snippet)]} and UserDefaults scope flags."""
    found = {}
    uses_standard_defaults = False
    uses_app_group_defaults = False
    file_count = 0
    for directory in directories:
        for path in sorted((root / directory).rglob("*.swift")):
            file_count += 1
            relative = str(path.relative_to(root))
            code = strip_non_code(path.read_text())
            for category, pattern in CATEGORY_PATTERNS.items():
                for match in pattern.finditer(code):
                    found.setdefault(category, []).append((relative, match.group(0)))
            if STANDARD_USER_DEFAULTS.search(code):
                uses_standard_defaults = True
            if APP_GROUP_USER_DEFAULTS.search(code):
                uses_app_group_defaults = True
    return found, uses_standard_defaults, uses_app_group_defaults, file_count


def load_manifest(path):
    with path.open("rb") as handle:
        data = plistlib.load(handle)
    if not isinstance(data, dict):
        raise AssertionError(f"{path} must be a plist dictionary")
    return data


class IOSPrivacyManifestTests(unittest.TestCase):
    def test_each_target_manifest_is_valid_and_covers_its_required_reason_apis(self):
        for target, (manifest_rel, source_dirs) in TARGETS.items():
            with self.subTest(target=target):
                manifest_path = ROOT / manifest_rel
                self.assertTrue(
                    manifest_path.is_file(),
                    f"Missing privacy manifest for {target}: {manifest_rel}",
                )
                manifest = load_manifest(manifest_path)

                self.assertIs(
                    manifest.get("NSPrivacyTracking"),
                    False,
                    f"{manifest_rel}: NSPrivacyTracking must be false",
                )
                self.assertEqual(
                    manifest.get("NSPrivacyTrackingDomains"),
                    [],
                    f"{manifest_rel}: NSPrivacyTrackingDomains must be empty",
                )

                entries = manifest.get("NSPrivacyAccessedAPITypes")
                self.assertIsInstance(
                    entries,
                    list,
                    f"{manifest_rel}: NSPrivacyAccessedAPITypes must be an array",
                )
                declared = {}
                for entry in entries:
                    self.assertIsInstance(entry, dict)
                    self.assertEqual(
                        set(entry.keys()),
                        {"NSPrivacyAccessedAPIType", "NSPrivacyAccessedAPITypeReasons"},
                        f"{manifest_rel}: unexpected keys in API entry {entry!r}",
                    )
                    category = entry["NSPrivacyAccessedAPIType"]
                    reasons = entry["NSPrivacyAccessedAPITypeReasons"]
                    self.assertIn(
                        category,
                        APPROVED_REASONS,
                        f"{manifest_rel}: unknown API category {category!r}",
                    )
                    self.assertNotIn(
                        category,
                        declared,
                        f"{manifest_rel}: duplicate API category {category!r}",
                    )
                    self.assertIsInstance(reasons, list)
                    self.assertTrue(
                        reasons,
                        f"{manifest_rel}: {category} must list at least one reason",
                    )
                    self.assertEqual(
                        len(reasons),
                        len(set(reasons)),
                        f"{manifest_rel}: duplicate reasons in {category}: {reasons!r}",
                    )
                    for reason in reasons:
                        self.assertIn(
                            reason,
                            APPROVED_REASONS[category],
                            f"{manifest_rel}: unapproved reason {reason!r} for {category}",
                        )
                    declared[category] = set(reasons)

                used, uses_standard, uses_app_group, file_count = scan_directories(
                    ROOT, source_dirs
                )
                self.assertGreater(
                    file_count,
                    0,
                    f"{target}: expected Swift sources under {source_dirs}",
                )

                for category, hits in used.items():
                    self.assertIn(
                        category,
                        declared,
                        f"{manifest_rel} is missing {category} used in {hits[:5]}",
                    )

                if uses_standard:
                    self.assertIn(
                        "CA92.1",
                        declared.get("NSPrivacyAccessedAPICategoryUserDefaults", set()),
                        f"{manifest_rel}: standard UserDefaults usage requires CA92.1",
                    )
                if uses_app_group:
                    self.assertIn(
                        "1C8F.1",
                        declared.get("NSPrivacyAccessedAPICategoryUserDefaults", set()),
                        f"{manifest_rel}: App Group UserDefaults usage requires 1C8F.1",
                    )

    def test_the_scanner_detects_each_required_reason_category_and_ignores_comments(self):
        samples = {
            "NSPrivacyAccessedAPICategoryFileTimestamp": [
                "let d = attrs[.modificationDate]",
                "let c = attrs.fileCreationDate()",
                "let a = URLResourceKey.contentAccessDateKey",
                "let k = NSURLContentAccessDateKey",
            ],
            "NSPrivacyAccessedAPICategorySystemBootTime": [
                "let t = ProcessInfo.processInfo.systemUptime",
            ],
            "NSPrivacyAccessedAPICategoryDiskSpace": [
                "let k = URLResourceKey.volumeAvailableCapacityKey",
                "let n = NSURLVolumeAvailableCapacityForImportantUsageKey",
                "let r = getattrlist(path, &list, &buffer, size, 0)",
            ],
            "NSPrivacyAccessedAPICategoryActiveKeyboards": [
                "let m = UITextInputMode.activeInputModes",
            ],
            "NSPrivacyAccessedAPICategoryUserDefaults": [
                "let u = UserDefaults.standard",
                "let u = UserDefaults()",
            ],
        }
        for category, snippets in samples.items():
            for snippet in snippets:
                self.assertIn(category, scan_swift_text(snippet))
                self.assertNotIn(category, scan_swift_text(f"// {snippet}\n"))
                self.assertNotIn(category, scan_swift_text(f"/* {snippet} */"))
                self.assertNotIn(category, scan_swift_text(f'let s = "{snippet}"'))

        self.assertIsNotNone(STANDARD_USER_DEFAULTS.search("let u = UserDefaults()"))
        self.assertNotIn(
            "0A2A.1",
            APPROVED_REASONS["NSPrivacyAccessedAPICategoryFileTimestamp"],
        )
        self.assertNotIn(
            "C56D.1",
            APPROVED_REASONS["NSPrivacyAccessedAPICategoryUserDefaults"],
        )

    def test_the_scanner_finds_user_defaults_in_screenr_sources(self):
        # Ensures a moved directory cannot make this check pass vacuously.
        used, uses_standard, uses_app_group, _ = scan_directories(
            ROOT, ("ios/Screenr", SCREENR_KIT)
        )
        self.assertIn("NSPrivacyAccessedAPICategoryUserDefaults", used)
        self.assertTrue(uses_standard)
        self.assertTrue(uses_app_group)


if __name__ == "__main__":
    unittest.main()
