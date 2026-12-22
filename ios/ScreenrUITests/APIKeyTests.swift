import Foundation
import XCTest

// The API key in Settings: generating a key, which shows once with Copy
// key, signing in again first when the server asks, rotating and revoking a
// key, and the links to the API documentation and the recommendations guide
// beside either. The fixture API answers api-key with the new key, or with
// the override that asks for a new sign-in, and the account screen without a
// key, or with the override that has one.
final class APIKeyTests: XCTestCase {
  private static let keyRequest = "POST /api/screenr/api-key {}"
  private static let key = "screenr_ZzsUGyZKe6ltnpUGC_U8L1JzyGj3hxopL_jbbJStMHw"

  override func setUp() {
    continueAfterFailure = false
  }

  @MainActor
  func testGeneratesAKeyThatShowsOnceWithCopy() throws {
    let log = RequestLog.temporary()
    let app = openSettings(log: log)
    let generate = app.buttons["Generate API key"]
    placeKeyButton(generate, in: app)
    XCTAssertTrue(app.links["API documentation"].exists)
    XCTAssertTrue(app.links["Recommendations guide"].exists)
    try app.performSettingsAudit()
    generate.tap()

    expectNewKey(in: app)
    app.buttons["Copy key"].tap()
    XCTAssertTrue(app.staticTexts["Key copied."].waitForExistence(timeout: 10))
    try app.performSettingsAudit()
    XCTAssertEqual(try log.loggedLines().filter { $0.hasPrefix("POST") }, [Self.keyRequest])

    app.navigationBars["New API key"].buttons["Done"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts[Self.key].exists)
  }

  // The server asks for a sign-in from the last ten minutes, so the sheet
  // offers the sign-in methods, and the key's request follows the sign-in
  // without another tap. This override asks again each time.
  @MainActor
  func testSignsInAgainWhenTheServerAsks() throws {
    let log = RequestLog.temporary()
    let app = openSettings(log: log, overrides: ["actions/api-key/sign-in-again"])
    let generate = app.buttons["Generate API key"]
    app.scrollTo(generate)
    generate.tap()

    let verify = app.staticTexts["First, confirm it’s you by signing in again."]
    XCTAssertTrue(verify.waitForExistence(timeout: 10))
    XCTAssertTrue(
      app.staticTexts["We’ll email a sign-in code to alice@example.test."].exists
    )
    app.buttons["Continue with Google"].tap()

    let keyRequests = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          return try log.loggedLines().filter { $0 == Self.keyRequest }.count == 2
        } catch {
          return false
        }
      },
      object: nil
    )
    wait(for: [keyRequests], timeout: 10)
    XCTAssertTrue(
      app.staticTexts["To make an API key, confirm it’s you again with a new sign-in."]
        .waitForExistence(timeout: 10)
    )
    XCTAssertTrue(verify.exists)
    XCTAssertTrue(app.buttons["Continue with Google"].exists)
    // Google's sign-in carries a new nonce each time, so only its route is
    // compared.
    XCTAssertEqual(
      try log.loggedLines().filter { $0.hasPrefix("POST") }
        .map { $0.split(separator: " ").prefix(2).joined(separator: " ") },
      [
        "POST /api/screenr/api-key", "POST /api/auth/sign-in/social",
        "POST /api/screenr/api-key",
      ]
    )
  }

  @MainActor
  func testRotatesAndRevokesTheKey() throws {
    let log = RequestLog.temporary()
    let app = openSettings(log: log, overrides: ["screen/account/api-key"])
    let revoke = app.buttons["Revoke key"]
    placeKeyButton(revoke, in: app)
    // Each row joins its name and value in one element.
    let start = NSPredicate(
      format: "label CONTAINS %@ OR value CONTAINS %@",
      "screenr_Fx2kQa…",
      "screenr_Fx2kQa…"
    )
    XCTAssertTrue(app.descendants(matching: .any).matching(start).firstMatch.exists)
    XCTAssertFalse(app.buttons["Generate API key"].exists)
    XCTAssertTrue(app.links["API documentation"].exists)
    try app.performSettingsAudit()

    app.buttons["Rotate key"].tap()
    XCTAssertTrue(app.staticTexts["Rotate your API key?"].waitForExistence(timeout: 10))
    app.confirmationButton("Rotate key").tap()
    expectNewKey(in: app)
    app.navigationBars["New API key"].buttons["Done"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))

    app.scrollTo(revoke)
    revoke.tap()
    XCTAssertTrue(app.staticTexts["Revoke your API key?"].waitForExistence(timeout: 10))
    app.confirmationButton("Revoke key").tap()
    wait(for: [log.logged("POST /api/screenr/revoke-api-key {}")], timeout: 10)
    XCTAssertEqual(
      try log.loggedLines().filter { $0.hasPrefix("POST") },
      [Self.keyRequest, "POST /api/screenr/revoke-api-key {}"]
    )
  }

  // Drags the section's last button, Generate API key or Revoke key, to the
  // screen's middle without a fling. A swipe can stop with it at the
  // screen's bottom edge, before the list makes API documentation, the row
  // below it. In the middle, the section shows from its header to that link,
  // in the same layout for every run's audit.
  @MainActor
  private func placeKeyButton(_ button: XCUIElement, in app: XCUIApplication) {
    app.place(button, atY: app.frame.midY)
  }

  // The new key's sheet, once the key shows.
  @MainActor
  private func expectNewKey(in app: XCUIApplication) {
    XCTAssertTrue(app.navigationBars["New API key"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts[Self.key].waitForExistence(timeout: 10))
    XCTAssertTrue(
      app.staticTexts["Copy your new API key now. You won’t be able to see it again."].exists
    )
  }

  @MainActor
  private func openSettings(log: RequestLog, overrides: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(overrides: overrides, requestLog: log.file))
    XCTAssertTrue(app.tab("You").waitForExistence(timeout: 10))
    app.tab("You").tap()
    app.buttons["Settings"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Edit profile"].waitForExistence(timeout: 10))
    return app
  }
}
