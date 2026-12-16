import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

// Install source resolution for the required-update screen: `.production` and
// any unknown or unreadable environment use the App Store, while `.sandbox`
// (TestFlight) and `.xcode` use TestFlight.
@MainActor
struct InstallSourceTests {
  private struct StubSource: AppTransactionEnvironmentSource {
    enum Result: Sendable {
      case value(AppTransactionEnvironment?)
      case failure
    }

    struct Unavailable: Error {}

    let result: Result

    func environment() async throws -> AppTransactionEnvironment? {
      switch result {
      case .value(let environment): environment
      case .failure: throw Unavailable()
      }
    }
  }

  private final class BlockingSource: AppTransactionEnvironmentSource {
    private struct State {
      var started = false
      var watchers = Waiters<Void>()
    }

    private let state = Mutex(State())

    func environment() async throws -> AppTransactionEnvironment? {
      let watchers = state.withLock { state in
        state.started = true
        return state.watchers.wake()
      }
      for watcher in watchers { watcher.resume() }
      try await Task.sleep(for: TestWaits.hang)
      return .sandbox
    }

    // Waits until a load starts, throwing if the waiting task is cancelled.
    func waitUntilStarted() async throws {
      try await state.wait(in: \.watchers) { $0.started }
    }
  }

  @Test func mapsEachEnvironmentToItsInstallSource() {
    #expect(InstallSource(environment: .production) == .appStore)
    #expect(InstallSource(environment: .sandbox) == .testFlight)
    #expect(InstallSource(environment: .xcode) == .testFlight)
    #expect(InstallSource(environment: .other("staging")) == .appStore)
    #expect(InstallSource(environment: nil) == .appStore)
  }

  @Test func formatsTheAppStoreAndTestFlightDestinations() {
    #expect(InstallSource.appStore.updateButtonTitle == "Open App Store")
    #expect(
      InstallSource.appStore.updateURL.absoluteString == "https://apps.apple.com/app/id6822501070"
    )
    #expect(!InstallSource.appStore.updateButtonTitle.localizedStandardContains("testflight"))
    #expect(!InstallSource.appStore.updateButtonTitle.localizedStandardContains("beta"))

    #expect(InstallSource.testFlight.updateButtonTitle == "Open TestFlight")
    #expect(InstallSource.testFlight.updateURL.absoluteString == "https://testflight.apple.com")
  }

  @Test(
    arguments: [
      (AppTransactionEnvironment?.some(.production), InstallSource.appStore),
      (.some(.sandbox), .testFlight),
      (.some(.xcode), .testFlight),
      (.some(.other("unknown")), .appStore),
      (nil, .appStore),
    ]
  )
  func loadsEachEnvironment(
    environment: AppTransactionEnvironment?,
    expected: InstallSource
  ) async {
    let model = RequiredUpdateModel()
    #expect(model.state == .loading)

    await model.load(using: StubSource(result: .value(environment)))

    #expect(model.state == .ready(expected))
  }

  @Test func fallsBackToTheAppStoreWhenTheTransactionCannotBeRead() async {
    let model = RequiredUpdateModel()

    await model.load(using: StubSource(result: .failure))

    #expect(model.state == .ready(.appStore))
  }

  @Test func keepsTheFirstResolvedSource() async {
    let model = RequiredUpdateModel()

    await model.load(using: StubSource(result: .value(.sandbox)))
    await model.load(using: StubSource(result: .value(.production)))

    #expect(model.state == .ready(.testFlight))
  }

  @Test func staysLoadingWhenCancelledBeforeResolving() async throws {
    let model = RequiredUpdateModel()
    let source = BlockingSource()
    let task = Task { await model.load(using: source) }

    try await source.waitUntilStarted()
    task.cancel()
    await task.value

    #expect(model.state == .loading)
    await model.load(using: StubSource(result: .value(.production)))
    #expect(model.state == .ready(.appStore))
  }

  @Test func parsesTheFixtureInstallArgument() throws {
    let plain = try APISource(arguments: ["Screenr", "-ScreenrFixtures", "/f"], variant: .dev)
    if case .fixtures(_, let scenario) = plain {
      #expect(scenario.install == nil)
    } else {
      Issue.record("Expected fixtures source")
    }

    for (flag, expected) in [
      ("appStore", FixtureScenario.Install.appStore),
      ("testFlight", .testFlight),
    ] {
      let source = try APISource(
        arguments: ["Screenr", "-ScreenrFixtures", "/f", "-ScreenrFixtureInstall", flag],
        variant: .dev
      )
      if case .fixtures(_, let scenario) = source {
        #expect(scenario.install == expected)
      } else {
        Issue.record("Expected fixtures source for \(flag)")
      }
    }

    #expect(throws: APISource.ArgumentError.self) {
      try APISource(
        arguments: ["Screenr", "-ScreenrFixtures", "/f", "-ScreenrFixtureInstall", "enterprise"],
        variant: .dev
      )
    }
  }

  @Test func mapsFixtureInstallToItsEnvironment() async throws {
    let appStore = try await FixtureInstallSource(install: .appStore).environment()
    let testFlight = try await FixtureInstallSource(install: .testFlight).environment()
    #expect(appStore == .production)
    #expect(testFlight == .sandbox)
  }
}
