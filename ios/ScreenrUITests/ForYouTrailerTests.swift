import UIKit
import XCTest

// A waiting For you card's trailer against the fixture API: the poster that
// plays it, the player over the list, and closing that. Of the four waiting
// titles, only Night Crossing has one (screen/search/for-you). TrailerTests
// covers a title page's.
final class ForYouTrailerTests: XCTestCase {
  private static let embed =
    "WEB https://www.youtube.com/embed/nightCross1"
    + "?playsinline=1&enablejsapi=1&origin=https://screenr.club"

  override func setUp() {
    continueAfterFailure = false
  }

  // A tap on the poster plays the trailer over the list, without opening the
  // title. Closing returns to the same card, still marked New. The audits go
  // last, since their Dynamic Type check can scroll the list.
  @MainActor
  func testPlaysOverTheListAndReturnsToTheCard() throws {
    for appearance in [FixtureLaunch.Appearance.light, .dark] {
      let context = appearance.rawValue
      let log = RequestLog.temporary()
      let app = launch(FixtureLaunch(requestLog: log.file, appearance: appearance))
      let play = app.playTrailer
      let card = app.buttons(starting: "Night Crossing,")
      app.scrollTo(play)
      app.place(play, atY: app.frame.midY)
      let place = (play.frame, card.frame)
      XCTAssertEqual(try log.webLoads(), [], context)
      XCTAssertTrue(card.label.contains("New"), context)

      play.tap()

      XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5), context)
      wait(for: [log.webLoads([Self.embed])], timeout: 10)
      XCTAssertTrue(app.staticTexts["Night Crossing · Official Trailer"].exists, context)
      XCTAssertTrue(app.links["Watch on YouTube"].exists, context)
      XCTAssertFalse(card.isHittable, context)

      app.buttons["Close"].tap()

      XCTAssertTrue(app.trailerPlayer.waitForNonExistence(timeout: 5), context)
      XCTAssertTrue(waitUntil { play.isHittable }, context)
      XCTAssertEqual(play.frame, place.0, context)
      XCTAssertEqual(card.frame, place.1, context)
      XCTAssertTrue(card.label.contains("New"), context)
      XCTAssertEqual(try log.webLoads(), [Self.embed], context)
      XCTAssertFalse(try log.screenPaths().contains { $0.hasPrefix("/titles/") }, context)

      // In dark, the contrast check compares the poster with its badge's
      // circle, not with its initial, N, which this measures instead.
      XCTAssertGreaterThanOrEqual(try play.labelContrast(), 4.5, context)
      try app.performShellAudit { issue in
        issue.auditType == .contrast && issue.element?.label == "N"
      }
      app.scrollTo(play)
      play.tap()
      XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5), context)
      try app.performScreenrAudit()
      app.terminate()
    }
  }

  // Turned on its side, the player takes the screen, and closing it there
  // brings back the list, upright and in the same place.
  @MainActor
  func testTurnsToLandscapeUntilClosed() throws {
    addTeardownBlock { @MainActor in XCUIDevice.shared.orientation = .portrait }
    let app = launch(FixtureLaunch())
    let play = app.playTrailer
    app.scrollTo(play)
    let place = play.frame
    let screen = app.frame
    play.tap()
    XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5))
    let upright = app.trailerPlayer.frame
    XCTAssertEqual(upright.width, screen.width, accuracy: 1)

    XCUIDevice.shared.orientation = .landscapeLeft

    XCTAssertTrue(waitUntil { app.trailerPlayer.frame.width > upright.width * 1.5 })
    let turned = CGRect(x: 0, y: 0, width: screen.height, height: screen.width)
    XCTAssertTrue(turned.contains(app.trailerPlayer.frame), "\(app.trailerPlayer.frame)")
    XCTAssertFalse(app.buttons["Close"].frame.intersects(app.trailerPlayer.frame))
    // The other checks change the text size, which can scroll the list beneath.
    try app.performScreenrAudit(for: [.contrast, .hitRegion])

    app.buttons["Close"].tap()

    XCTAssertTrue(app.trailerPlayer.waitForNonExistence(timeout: 5))
    XCTAssertTrue(waitUntil { play.isHittable && play.frame == place }, "\(play.frame)")
    XCTAssertEqual(app.frame, screen)
  }

  // The rest of a card opens the title page, and so does the poster of a
  // title without a trailer.
  @MainActor
  func testOpensTheTitleFromTheRestOfTheCard() throws {
    let app = launch(FixtureLaunch())
    app.scrollTo(app.playTrailer)
    let night = app.buttons(starting: "Night Crossing,")
    let poster = app.playTrailer.frame
    night.tap()
    XCTAssertTrue(app.navigationBars["Night Crossing"].waitForExistence(timeout: 10))
    app.navigationBars["Night Crossing"].buttons.firstMatch.tap()

    let garden = app.buttons(starting: "Winter Garden,")
    app.scrollTo(garden)
    XCTAssertFalse(app.buttons["Play trailer, Winter Garden"].exists)
    XCTAssertEqual(garden.frame.minX, poster.minX)
    garden.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: poster.width / 2, dy: poster.height / 2))
      .tap()
    XCTAssertTrue(app.navigationBars["Winter Garden"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.trailerPlayer.exists)
  }

  // A read that fails beneath the player leaves it playing, and its card in
  // place.
  @MainActor
  func testStaysOpenThroughAFailedRead() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let app = launch(FixtureLaunch(requestLog: log.file, outage: outage))
    let play = app.playTrailer
    app.scrollTo(play)
    let place = play.frame
    play.tap()
    XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5))
    wait(for: [log.webLoads([Self.embed])], timeout: 10)

    outage.begin()
    let reads = try log.screenPaths().count
    wait(for: [log.screenReads(atLeast: reads + 2)], timeout: 15)
    XCTAssertTrue(app.trailerPlayer.exists)
    outage.end()
    wait(for: [log.screenReads(atLeast: reads + 3)], timeout: 15)
    XCTAssertTrue(app.trailerPlayer.exists)
    XCTAssertEqual(try log.webLoads(), [Self.embed])

    app.buttons["Close"].tap()
    XCTAssertTrue(app.trailerPlayer.waitForNonExistence(timeout: 5))
    XCTAssertTrue(waitUntil { play.isHittable && play.frame == place })
  }

  // A link closes the player over the screen it opens, even one to another of
  // Find's own lists.
  @MainActor
  func testClosesForALink() throws {
    let app = launch(FixtureLaunch())
    app.scrollTo(app.playTrailer)
    app.playTrailer.tap()
    XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5))

    let friends = try XCTUnwrap(URL(string: "screenr-dev://search?tab=friends-recommend"))
    XCUIDevice.shared.system.open(friends)

    XCTAssertTrue(app.trailerPlayer.waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Recommended by Ben Ortiz (#1)"].waitForExistence(timeout: 10))

    let list = try XCTUnwrap(URL(string: "screenr-dev://search?tab=for-you"))
    XCUIDevice.shared.system.open(list)
    let forYou = app.findList("For you (3)")
    XCTAssertTrue(waitUntil { forYou.exists && forYou.isOn })
    app.scrollTo(app.playTrailer)
    app.playTrailer.tap()
    XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5))

    let title = try XCTUnwrap(URL(string: "screenr-dev://titles/movie/102"))
    XCUIDevice.shared.system.open(title)

    XCTAssertTrue(app.trailerPlayer.waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
  }

  // So does a tapped notification that opens the Notifications sheet, such as
  // one the member can no longer see.
  @MainActor
  func testClosesForTheNotificationsSheet() throws {
    let relay = try SimulatorRelay()
    let log = RequestLog.temporary()
    let hidden = "actions/notification/hidden"
    let app = launch(FixtureLaunch(overrides: [hidden], requestLog: log.file, push: .system))
    try app.allowNotifications(log: log)
    app.scrollTo(app.playTrailer)
    app.playTrailer.tap()
    XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5))

    try relay.push("comment")
    let banner = XCUIApplication.pushBanner
    XCTAssertTrue(banner.waitForExistence(timeout: 30))
    banner.tap()

    let sheet = app.navigationBars["Notifications"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 10))
    XCTAssertTrue(app.trailerPlayer.waitForNonExistence(timeout: 10))
    app.buttons["Close"].tap()
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 10))
    XCTAssertTrue(waitUntil { app.playTrailer.isHittable })
  }

  // At the largest text size, the poster's button stays clear of the menu
  // beside it, and the player's text shows whole.
  @MainActor
  func testFitsTheLargestTextSize() throws {
    let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge
    let app = launch(FixtureLaunch(textSize: largest.rawValue))
    app.scrollTo(app.playTrailer)
    XCTAssertFalse(
      app.playTrailer.frame.intersects(app.buttons["More actions, Night Crossing"].frame)
    )
    app.playTrailer.tap()
    XCTAssertTrue(app.trailerPlayer.waitForExistence(timeout: 5))
    XCTAssertEqual(app.trailerPlayer.frame.width, app.frame.width, accuracy: 1)
    try app.performScreenrAudit()
    app.buttons["Close"].tap()
    XCTAssertTrue(app.trailerPlayer.waitForNonExistence(timeout: 5))
  }

  // Opens the tab at the list.
  @MainActor
  private func launch(_ fixtures: FixtureLaunch) -> XCUIApplication {
    var fixtures = fixtures
    fixtures.overrides.append("screen/search/for-you")
    fixtures.link = "screenr-dev://search?tab=for-you"
    let app = XCUIApplication()
    app.launch(with: fixtures)
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    return app
  }
}

extension XCUIApplication {
  fileprivate var playTrailer: XCUIElement { buttons["Play trailer, Night Crossing"] }
  fileprivate var trailerPlayer: XCUIElement { otherElements["trailer-player"] }
}
