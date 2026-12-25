import Testing

@testable import Screenr
@testable import ScreenrKit

// Sentry reports nothing from a launch whose app delegate never started it. These tests run inside
// Screenr Dev, which has launched by now, and whose start leaves Sentry off.
@MainActor
struct TelemetryStartTests {
  @Test func launchingTheAppStartsTelemetry() throws {
    let telemetry = try #require(AppDelegate.telemetry)

    #expect(telemetry.hasStarted)
    #expect(telemetry.state == .off)
  }
}
