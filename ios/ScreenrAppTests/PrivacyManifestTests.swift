import Foundation
import Testing

// Verifies that the built app and each embedded app extension ship their
// `PrivacyInfo.xcprivacy` manifest at the bundle root with the required-reason
// API declarations App Store Connect validates.
struct PrivacyManifestTests {
  struct Target: Sendable, CustomTestStringConvertible {
    let name: String
    let appex: String?
    let userDefaultsReasons: Set<String>

    var testDescription: String { name }
  }

  private struct PrivacyManifest: Decodable {
    struct AccessedAPIType: Decodable {
      let type: String
      let reasons: [String]

      enum CodingKeys: String, CodingKey {
        case type = "NSPrivacyAccessedAPIType"
        case reasons = "NSPrivacyAccessedAPITypeReasons"
      }
    }

    let tracking: Bool
    let trackingDomains: [String]
    let accessedAPITypes: [AccessedAPIType]

    enum CodingKeys: String, CodingKey {
      case tracking = "NSPrivacyTracking"
      case trackingDomains = "NSPrivacyTrackingDomains"
      case accessedAPITypes = "NSPrivacyAccessedAPITypes"
    }
  }

  static let targets = [
    Target(name: "Screenr", appex: nil, userDefaultsReasons: ["CA92.1", "1C8F.1"]),
    Target(name: "ScreenrShare", appex: "ScreenrShare.appex", userDefaultsReasons: ["1C8F.1"]),
    Target(
      name: "ScreenrNotificationService",
      appex: "ScreenrNotificationService.appex",
      userDefaultsReasons: ["1C8F.1"]
    ),
  ]

  @Test(arguments: targets)
  func shipsItsPrivacyManifest(_ target: Target) throws {
    let bundle: Bundle
    if let appex = target.appex {
      let plugIns = try #require(Bundle.main.builtInPlugInsURL)
      bundle = try #require(Bundle(url: plugIns.appending(path: appex)))
    } else {
      bundle = Bundle.main
    }

    let manifestURL = try #require(
      bundle.url(forResource: "PrivacyInfo", withExtension: "xcprivacy")
    )
    #expect(
      manifestURL.deletingLastPathComponent().standardizedFileURL
        == bundle.bundleURL.standardizedFileURL
    )

    let data = try Data(contentsOf: manifestURL)
    let manifest = try PropertyListDecoder().decode(PrivacyManifest.self, from: data)

    #expect(!manifest.tracking)
    #expect(manifest.trackingDomains.isEmpty)

    let userDefaults = try #require(
      manifest.accessedAPITypes.first {
        $0.type == "NSPrivacyAccessedAPICategoryUserDefaults"
      }
    )
    #expect(Set(userDefaults.reasons) == target.userDefaultsReasons)

    // AppTelemetry, which every target links, reads when Sentry stored its files.
    let fileTimestamps = try #require(
      manifest.accessedAPITypes.first {
        $0.type == "NSPrivacyAccessedAPICategoryFileTimestamp"
      }
    )
    #expect(fileTimestamps.reasons == ["C617.1"])
  }
}
