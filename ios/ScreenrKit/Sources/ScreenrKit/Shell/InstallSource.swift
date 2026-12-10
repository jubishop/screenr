import Foundation
import Observation

// The App Store environment values from StoreKit's `AppTransaction`, mapped
// so ScreenrKit stays free of StoreKit and package tests can inject each case.
public enum AppTransactionEnvironment: Hashable, Sendable {
  case production
  case sandbox
  case xcode
  case other(String)
}

// Reads the build's StoreKit `AppTransaction` environment, or nil when the
// transaction can't be verified or read.
public protocol AppTransactionEnvironmentSource: Sendable {
  func environment() async throws -> AppTransactionEnvironment?
}

// Where this install of Screenr came from, which decides where the
// required-update screen sends the member for a newer build.
public enum InstallSource: Hashable, Sendable {
  case appStore
  case testFlight

  public static let appStoreURL: URL = {
    guard let url = URL(string: "https://apps.apple.com/app/id6822501070") else {
      preconditionFailure("The App Store URL is invalid")
    }
    return url
  }()

  public static let testFlightURL: URL = {
    guard let url = URL(string: "https://testflight.apple.com") else {
      preconditionFailure("The TestFlight URL is invalid")
    }
    return url
  }()

  // `.sandbox` (TestFlight) and `.xcode` mean TestFlight. `.production` and
  // any unknown or unreadable environment use the App Store, so an App Store
  // install never mentions TestFlight.
  public init(environment: AppTransactionEnvironment?) {
    switch environment {
    case .sandbox, .xcode:
      self = .testFlight
    case .production, .other, nil:
      self = .appStore
    }
  }

  public var updateButtonTitle: String {
    switch self {
    case .appStore: "Open App Store"
    case .testFlight: "Open TestFlight"
    }
  }

  public var updateURL: URL {
    switch self {
    case .appStore: Self.appStoreURL
    case .testFlight: Self.testFlightURL
    }
  }
}

// Resolves the install source once for the required-update screen. Until
// StoreKit answers, no button shows, so an App Store install never flashes
// TestFlight.
@MainActor
@Observable
public final class RequiredUpdateModel {
  public enum State: Hashable, Sendable {
    case loading
    case ready(InstallSource)
  }

  public private(set) var state = State.loading

  public init() {}

  public func load(using source: any AppTransactionEnvironmentSource) async {
    guard state == .loading else { return }
    do {
      let environment = try await source.environment()
      guard !Task.isCancelled else { return }
      state = .ready(InstallSource(environment: environment))
    } catch {
      guard !Task.isCancelled else { return }
      Log.app.notice("Could not read the app transaction environment", .error(error))
      state = .ready(.appStore)
    }
  }
}

// Stand-in install source for UI tests and fixture launches.
struct FixtureInstallSource: AppTransactionEnvironmentSource {
  let install: FixtureScenario.Install

  func environment() async throws -> AppTransactionEnvironment? {
    switch install {
    case .appStore: .production
    case .testFlight: .sandbox
    }
  }
}
