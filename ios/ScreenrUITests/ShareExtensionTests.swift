import Foundation
import XCTest

// The share extension, from the app's own share sheet: iOS lists Screenr Dev
// there for a title's link. The extension answers from the fixtures the app
// launched with, which it keeps in the app group for the extension, and
// writes to the same request log.
final class ShareExtensionTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // The extension finds the shared title, shows it with the friends who
  // recommend it or want to watch it, and switches Alice's Recommend of it,
  // which is in her top 10, to Want to watch once she confirms, as the
  // title page does, each question beside the button that asked. Then Close
  // completes the share. A later share, which iOS may run in the same
  // process with the first share's services, finds it again, and a swipe
  // down cancels it, which returns Alice to the app's share sheet.
  @MainActor
  func testSavesASharedTitleToWantToWatch() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(link: "screenr-dev://titles/movie/101", requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Night Crossing"].waitForExistence(timeout: 10))

    try SimulatorRelay().restartSharing()
    app.buttons["Share"].firstMatch.tap()
    let screenr = app.cells["Screenr Dev"]
    XCTAssertTrue(screenr.waitForExistence(timeout: 20))
    screenr.tap()

    // The extension's view, which the app's hierarchy holds while it shows.
    let sheet = app.navigationBars["Screenr"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 30))
    let friends = app.collectionViews.staticTexts[
      "Recommended by Ben Ortiz (#1) · Cam Rivera wants to watch"
    ]
    XCTAssertTrue(friends.waitForExistence(timeout: 20))
    wait(
      for: [
        log.logged(where: {
          $0.hasPrefix("GET /api/screenr/resolve-title?")
            && $0.contains("screenr.club%2Ftitles%2Fmovie%2F101")
        })
      ],
      timeout: 10
    )
    try app.performScreenrAudit()

    // Taking the Recommend away asks first too, beside Recommended.
    let recommended = app.collectionViews.buttons["Recommended"]
    let recommendAsked = recommended.labelFrame
    let title = sheet.frame
    recommended.tap()
    let withdrawal = app.staticTexts[
      "Remove your recommendation? Night Crossing also leaves your top 10 at #1."
    ]
    XCTAssertTrue(withdrawal.waitForExistence(timeout: 10))
    app.expectDialog(beside: recommendAsked)
    // A tap where the extension's title shows, away from the question,
    // closes it. The share sheet beneath has a dismiss region of its own, so
    // `cancelConfirmation()` can't tell them apart, and the question hides
    // the title from queries.
    app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: title.midX, dy: title.midY))
      .tap()
    XCTAssertTrue(withdrawal.waitForNonExistence(timeout: 10))

    let wantToWatch = app.collectionViews.buttons["Want to watch"]
    let asked = wantToWatch.labelFrame
    wantToWatch.tap()
    let confirm = app.buttons["Switch to Want to watch"]
    XCTAssertTrue(confirm.waitForExistence(timeout: 10))
    app.expectDialog(beside: asked)
    confirm.tap()
    wait(
      for: [
        log.logged(
          #"POST /api/screenr/watch-status {"status":"want_to_watch","surface":"title","title":"movie:101"}"#
        )
      ],
      timeout: 10
    )
    sheet.buttons["Close"].tapOnceEnabled()
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.navigationBars["Night Crossing"].exists)
    wait(for: [log.logged("SHARE completed")], timeout: 10)

    app.buttons["Share"].firstMatch.tap()
    XCTAssertTrue(screenr.waitForExistence(timeout: 20))
    screenr.tap()
    XCTAssertTrue(sheet.waitForExistence(timeout: 30))
    XCTAssertTrue(friends.waitForExistence(timeout: 20))
    sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
      .press(
        forDuration: 0.05,
        thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98)),
        withVelocity: .fast,
        thenHoldForDuration: 0
      )
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 10))
    wait(for: [log.logged("SHARE cancelled")], timeout: 10)
    XCTAssertTrue(screenr.exists)
  }
}
