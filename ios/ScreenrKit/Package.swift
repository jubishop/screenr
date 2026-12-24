// swift-tools-version: 6.4

import PackageDescription

let swiftSettings: [SwiftSetting] = [
  .defaultIsolation(nil),
  .strictMemorySafety(),
  .treatAllWarnings(as: .error),
  .enableUpcomingFeature("ExistentialAny"),
  .enableUpcomingFeature("MemberImportVisibility"),
  .enableUpcomingFeature("NonisolatedNonsendingByDefault"),
  .enableUpcomingFeature("InferIsolatedConformances"),
]

let package = Package(
  name: "ScreenrKit",
  platforms: [.iOS(.v27), .macOS(.v27)],
  products: [
    .library(name: "ScreenrKit", targets: ["ScreenrKit"])
  ],
  dependencies: [
    .package(path: "../../Packages/AppTelemetry"),
    // The SDK AppTelemetry starts, whose exact pin there picks the version.
    .package(url: "https://github.com/getsentry/sentry-cocoa.git", from: "9.37.0"),
  ],
  targets: [
    .target(
      name: "ScreenrKit",
      dependencies: [
        .product(name: "AppTelemetry", package: "AppTelemetry"),
        .product(name: "Sentry", package: "sentry-cocoa"),
      ],
      swiftSettings: swiftSettings
    ),
    .testTarget(
      name: "ScreenrKitTests",
      dependencies: [
        "ScreenrKit",
        .product(name: "AppTelemetry", package: "AppTelemetry"),
        .product(name: "Sentry", package: "sentry-cocoa"),
      ],
      swiftSettings: swiftSettings
    ),
  ],
  swiftLanguageModes: [.v6]
)
