import XCTest

final class LaunchTests: XCTestCase {
  @MainActor
  func testLaunchShowsTheWordmark() throws {
    let app = XCUIApplication()
    app.launchArguments += FixtureLaunch.Animations.off.arguments
    XCUIApplication.answerLatePrompt()
    app.launch()

    XCTAssertTrue(app.staticTexts["screenr"].waitForExistence(timeout: 10))
    try app.performScreenrAudit()
  }

  // The app starts its client against the fixture API, which reads every
  // fixture at launch and stops the app if it cannot. The fixtures' activity
  // shows its date without a year, whatever the Mac's date.
  @MainActor
  func testLaunchesAgainstTheFixtures() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch())

    XCTAssertTrue(app.staticTexts["screenr"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.state, .runningForeground)
    let recommend = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(recommend.waitForExistence(timeout: 10))
    XCTAssertEqual(
      recommend.buttons(starting: "Ben Ortiz recommends").label,
      "Ben Ortiz recommends · Oct 13"
    )
  }

  // An audit check that cannot finish names itself and the test line that
  // asked for the audit. A handler that throws at the first contrast issue,
  // which the probe's faint text guarantees, stands in for a check that runs
  // out of time.
  @MainActor
  func testAuditNamesACheckThatCannotFinish() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(auditProbe: .everyScreen))
    XCTAssertTrue(app.staticTexts["screenr"].waitForExistence(timeout: 10))
    XCTAssertThrowsError(
      try app.performScreenrAudit(for: .contrast, file: "Probe.swift", line: 7) { _ in
        throw Stop()
      }
    ) { error in
      XCTAssertEqual(
        "\(error)",
        "The audit at Probe.swift:7 failed in its contrast check: The handler stopped the audit."
      )
    }
  }

  private struct Stop: LocalizedError {
    var errorDescription: String? { "The handler stopped the audit" }
  }
}
