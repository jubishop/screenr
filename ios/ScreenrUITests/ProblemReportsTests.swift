import XCTest

// Settings' switch for the reports the app sends by itself. Screenr Dev sends
// none, so this shows only that the iPhone keeps the choice; ScreenrKit's
// tests read what a Release build sends.
final class ProblemReportsTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  @MainActor
  func testKeepsTheChoiceThroughARelaunch() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch())
    var toggle = problemReports(in: app)
    XCTAssertEqual(toggle.value as? String, "1", "Reports start on")
    app.scrollTo(
      app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Screenr sends reports"))
        .firstMatch
    )
    try app.performSettingsAudit()
    // The audit can scroll the list.
    app.scrollTo(toggle)
    toggle.switches.firstMatch.tap()
    XCTAssertEqual(toggle.value as? String, "0")
    try app.performSettingsAudit()

    app.terminate()
    app.launch()
    toggle = problemReports(in: app)
    XCTAssertEqual(toggle.value as? String, "0", "A relaunch turned reports back on")
    toggle.switches.firstMatch.tap()
    XCTAssertEqual(toggle.value as? String, "1")

    app.terminate()
    app.launch()
    toggle = problemReports(in: app)
    XCTAssertEqual(toggle.value as? String, "1", "A relaunch turned reports back off")
  }

  // Opens Settings and brings the switch on screen.
  @MainActor
  private func problemReports(in app: XCUIApplication) -> XCUIElement {
    app.openSettings()
    XCTAssertTrue(app.buttons["Edit profile"].waitForExistence(timeout: 10))
    let toggle = app.switches["Send problem reports"]
    app.scrollTo(toggle)
    return toggle
  }
}
