import XCTest

// An existing member who hasn't agreed to the current terms of use meets the
// agreement before anything else, as on the web: Continue waits for the
// checkbox, and signing out is the only other way on. Agreeing opens Circle.
final class TermsAgreementTests: XCTestCase {
  private static let agreement = "I’m 18 or older, and I agree to the Terms of Use."

  override func setUp() {
    continueAfterFailure = false
  }

  @MainActor
  func testAsksAnExistingMemberToAgreeBeforeCircle() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(terms: .pending, requestLog: log.file))

    XCTAssertTrue(app.staticTexts["Screenr is for adults"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.tabBars.firstMatch.exists)
    XCTAssertTrue(app.links["Terms of Use"].exists)
    XCTAssertTrue(app.links["Privacy policy"].exists)
    XCTAssertTrue(app.buttons["Sign out"].exists)
    let continueButton = app.buttons["Continue"]
    XCTAssertFalse(continueButton.isEnabled)
    try app.performScreenrAudit()

    app.switches[Self.agreement].switches.firstMatch.tap()
    XCTAssertTrue(continueButton.isEnabled)
    continueButton.tap()

    wait(for: [log.logged("POST /api/screenr/agree-terms {}")], timeout: 10)
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts["Screenr is for adults"].exists)
  }

  @MainActor
  func testSignsOutFromTheAgreement() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(terms: .pending))

    let signOut = app.buttons["Sign out"]
    XCTAssertTrue(signOut.waitForExistence(timeout: 10))
    app.scrollTo(signOut)
    signOut.tap()

    XCTAssertTrue(app.textFields["Email address"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts["Screenr is for adults"].exists)
  }
}
