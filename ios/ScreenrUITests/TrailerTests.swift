import UIKit
import XCTest

// A title page's trailer against the fixture API: the poster that opens and
// closes it, where its player goes, what it asks YouTube for and when, and a
// title without one. The fixture API records what the player asks for as
// `WEB <url>` and loads none of it.
final class TrailerTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // A tap on the poster opens the player beneath the heading and above the
  // actions, as wide as the page, and turns the badge to stop. Another closes
  // it.
  @MainActor
  func testOpensAndClosesFromThePoster() throws {
    for appearance in [FixtureLaunch.Appearance.light, .dark] {
      let context = appearance.rawValue
      let app = launch(at: "titles/movie/101", FixtureLaunch(appearance: appearance))
      let player = app.otherElements["trailer-player"]
      let watch = app.links["Watch on YouTube"]
      let play = app.buttons["Play trailer"]
      let recommend = app.buttons["Recommended"]
      let actions = recommend.frame
      XCTAssertFalse(player.exists, context)
      XCTAssertFalse(watch.exists, context)
      let poster = play.frame
      let closed = app.screenshot().image

      play.tap()

      let close = app.buttons["Close trailer"]
      XCTAssertTrue(player.waitForExistence(timeout: 5), context)
      XCTAssertFalse(play.exists, context)
      XCTAssertEqual(close.frame, poster, context)
      XCTAssertGreaterThan(player.frame.minY, poster.maxY, context)
      XCTAssertGreaterThan(player.frame.minY, app.buttons["watch-status"].frame.maxY, context)
      XCTAssertEqual(player.frame.minX, actions.minX, accuracy: 1, context)
      XCTAssertEqual(player.frame.maxX, app.buttons["pick"].frame.maxX, accuracy: 1, context)
      XCTAssertGreaterThanOrEqual(watch.frame.minY, player.frame.maxY, context)
      XCTAssertGreaterThan(recommend.frame.minY, watch.frame.maxY, context)
      let opened = app.screenshot().image
      XCTAssertGreaterThan(try opened.difference(from: closed, in: Self.badge(poster)), 0, context)
      try app.performShellAudit()

      app.scrollTo(close)
      close.tap()
      XCTAssertTrue(player.waitForNonExistence(timeout: 5), context)
      XCTAssertFalse(watch.exists, context)
      XCTAssertTrue(play.exists, context)
      XCTAssertEqual(recommend.frame.minY - play.frame.minY, actions.minY - poster.minY, context)
      try app.performShellAudit()
      app.terminate()
    }
  }

  // At the largest text size, where the poster, name, and status fill the
  // screen, the page scrolls to the player as it opens.
  @MainActor
  func testShowsThePlayerAtTheLargestTextSize() throws {
    let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge
    let app = launch(at: "titles/movie/101", FixtureLaunch(textSize: largest.rawValue))
    app.buttons["Play trailer"].tap()
    let player = app.otherElements["trailer-player"]
    XCTAssertTrue(player.waitForExistence(timeout: 5))
    let top = app.navigationBars.firstMatch.frame.maxY
    let bottom = try XCTUnwrap(app.tabBarTop)
    XCTAssertTrue(
      waitUntil { player.frame.minY >= top - 1 && player.frame.maxY <= bottom + 1 },
      "\(player.frame) isn't between \(top) and \(bottom)"
    )
    XCTAssertGreaterThan(player.frame.minY, app.buttons["watch-status"].frame.maxY)
    XCTAssertGreaterThan(app.buttons["Recommended"].frame.minY, player.frame.maxY)
    try app.performShellAudit()

    let close = app.buttons["Close trailer"]
    app.scrollTo(close)
    close.tap()
    XCTAssertTrue(player.waitForNonExistence(timeout: 5))
  }

  // The player asks for the embed only once the poster is tapped, and once
  // alone, though the page scrolls and reads again. A failed read, which hides
  // the page, closes it, and it stays closed until the next tap, which asks
  // anew.
  @MainActor
  func testAsksYouTubeOnlyAfterATapAndStaysOpenThroughReads() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let app = launch(
      at: "titles/movie/101",
      FixtureLaunch(requestLog: log.file, outage: outage)
    )
    try waitForARead(in: log)
    XCTAssertEqual(try log.webLoads(), [])

    let embed =
      "WEB https://www.youtube.com/embed/nightCross1"
      + "?playsinline=1&enablejsapi=1&origin=https://screenr.club"
    app.buttons["Play trailer"].tap()
    let player = app.otherElements["trailer-player"]
    XCTAssertTrue(player.waitForExistence(timeout: 5))
    XCTAssertTrue(player.webViews.firstMatch.exists)
    wait(for: [log.webLoads([embed])], timeout: 10)

    app.scrollTo(app.buttons["Start a conversation"])
    XCTAssertFalse(player.isHittable)
    try waitForARead(in: log)
    app.scrollTo(app.buttons["Close trailer"])
    XCTAssertTrue(player.exists)
    XCTAssertEqual(try log.webLoads(), [embed])

    outage.begin()
    let failure = app.staticTexts["Screenr didn't load"]
    XCTAssertTrue(failure.waitForExistence(timeout: 15))
    outage.end()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
    try waitForARead(in: log)
    XCTAssertFalse(player.exists)
    XCTAssertEqual(try log.webLoads(), [embed])

    app.buttons["Play trailer"].tap()
    XCTAssertTrue(player.waitForExistence(timeout: 5))
    wait(for: [log.webLoads([embed, embed])], timeout: 10)
  }

  // The badge marks a poster that plays a trailer, on its artwork or on the
  // initial in place of missing artwork. A title without a trailer has none,
  // and its poster is no button.
  @MainActor
  func testOnlyATitleWithATrailerHasTheBadge() throws {
    var poster = CGRect.null
    for posters in [FixtureLaunch.Posters.placeholders, .solid] {
      let context = posters.rawValue
      var app = launch(at: "titles/movie/101", FixtureLaunch(posters: posters))
      poster = app.buttons["Play trailer"].frame
      // At least the white symbol, since the artwork is nearly as dark as the
      // circle behind it.
      XCTAssertGreaterThan(try markings(on: poster, in: app), 0.05, context)
      app.terminate()

      // Winter Garden's poster is in the same place.
      app = launch(at: "titles/movie/105", FixtureLaunch(posters: posters))
      XCTAssertFalse(app.buttons["Play trailer"].exists, context)
      XCTAssertEqual(try markings(on: poster, in: app), 0, context)
      app.terminate()
    }
  }

  // The badge's place in the poster's lower corner.
  private static func badge(_ poster: CGRect) -> CGRect {
    CGRect(x: poster.maxX - 38, y: poster.maxY - 38, width: 32, height: 32).integral
  }

  // How much of the badge's place on the poster differs from the poster.
  @MainActor
  private func markings(on poster: CGRect, in app: XCUIApplication) throws -> Double {
    try app.screenshot().image.markings(in: Self.badge(poster))
  }

  @MainActor
  private func waitForARead(in log: RequestLog) throws {
    let reads = try log.screenPaths().count
    wait(for: [log.screenReads(atLeast: reads + 1)], timeout: 15)
  }

  @MainActor
  private func launch(at path: String, _ fixtures: FixtureLaunch) -> XCUIApplication {
    var fixtures = fixtures
    fixtures.link = "screenr-dev://\(path)"
    let app = XCUIApplication()
    app.launch(with: fixtures)
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
    return app
  }
}

extension RequestLog {
  // What trailers' players asked for so far, such as
  // `WEB https://www.youtube.com/embed/nightCross1`.
  func webLoads() throws -> [String] {
    try loggedLines().filter { $0.hasPrefix("WEB ") }
  }

  // Fulfilled once those are `expected`.
  func webLoads(_ expected: [String]) -> XCTestExpectation {
    XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          return try webLoads() == expected
        } catch {
          return false
        }
      },
      object: nil
    )
  }
}
