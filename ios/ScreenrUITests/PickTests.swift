import Foundation
import XCTest

// Our picks against the fixture API: saving a title to watch with a friend
// from its page and from a feed entry's watch status, the friends to pick
// from, and the friends a title is saved with. `WatchTogetherTests` covers
// the list each two friends share. Writes are checked in the fixture API's
// request log.
final class PickTests: XCTestCase {
  private static let another = "Pick another friend to watch with"
  private static let largest = "UICTContentSizeCategoryAccessibilityXXXL"

  override func setUp() {
    continueAfterFailure = false
  }

  // Before the first pick, the button opens the friends to pick from.
  @MainActor
  func testPicksAFriendForTheFirstTime() throws {
    let log = RequestLog.temporary()
    let app = launch("screen/title/full-top-ten", log: log)
    let pick = app.buttons["pick"]
    XCTAssertEqual(pick.label, "Watch together")
    XCTAssertTrue(pick.images["menu-chevron"].exists)
    XCTAssertFalse(app.buttons[Self.another].exists)

    pick.tap()
    XCTAssertTrue(app.navigationBars["Watch together"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts[starting: "Pick a friend to save this movie"].exists)
    for friend in ["pick-ben", "pick-cam", "pick-hana"] {
      XCTAssertTrue(app.buttons[friend].exists, friend)
    }
    try app.performShellAudit()

    let search = app.searchFields["Search friends"]
    search.tap()
    search.typeText("zz")
    XCTAssertTrue(app.staticTexts["No friend matches."].waitForExistence(timeout: 5))
    search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 2) + "riv")
    XCTAssertTrue(app.buttons["pick-cam"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["pick-ben"].exists)
    app.buttons["pick-cam"].tap()
    wait(for: [log.wrote("pick", Self.change("save", "cam"))], timeout: 10)
    XCTAssertTrue(app.navigationBars["Watch together"].waitForNonExistence(timeout: 5))
  }

  // The last friend picked takes one tap, and the arrow leads to the others.
  // The title page's watch status doesn't repeat the button.
  @MainActor
  func testSavesWithTheOfferedFriendInOneTap() throws {
    let log = RequestLog.temporary()
    let saved = FixtureUpdate("screen/title/pick-saved")
    let holds = FixtureHolds()
    let app = launch("screen/title/pick-offered", log: log, update: saved, holds: holds)
    let pick = app.buttons["pick"]
    XCTAssertEqual(pick.label, "Watch with Ben Ortiz")
    try app.performShellAudit()

    app.buttons["watch-status"].tap()
    XCTAssertTrue(app.buttons["status-watching"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.collectionViews.buttons["pick"].exists)
    app.buttons["Close"].tap()

    app.buttons[Self.another].tap()
    XCTAssertTrue(app.buttons["pick-hana"].waitForExistence(timeout: 5))
    app.buttons["pick-hana"].tap()
    wait(for: [log.wrote("pick", Self.change("save", "hana"))], timeout: 10)
    XCTAssertTrue(app.navigationBars["Watch together"].waitForNonExistence(timeout: 5))

    saveWithOffered("ben", tapping: pick, log: log, holds: holds, update: saved)
    XCTAssertTrue(waitUntil { pick.label == "With Ben Ortiz" })
    XCTAssertTrue(pick.images["checkmark"].exists)
    XCTAssertFalse(app.buttons[Self.another].exists)
  }

  // A saved title's button opens its friends, each with what the member can
  // do with the pick and the list the two share.
  @MainActor
  func testChangesAPickFromTheSavedFriends() throws {
    let log = RequestLog.temporary()
    let app = launch("screen/title/pick-several", log: log)
    let pick = app.buttons["pick"]
    let sheet = app.navigationBars["Watch together"]
    XCTAssertEqual(pick.label, "With 2 friends")

    pick.tap()
    XCTAssertTrue(app.staticTexts["Hana Ito"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Ben Ortiz"].exists)
    XCTAssertTrue(
      app.staticTexts["Each friend sees only the list they share with you."].exists
    )
    try auditSavedFriends(["Hana Ito", "Ben Ortiz"], in: app)
    app.buttons["Remove from our list, Hana Ito"].tap()
    wait(for: [log.wrote("pick", Self.change("remove", "hana"))], timeout: 10)
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))

    pick.tapOnceEnabled()
    let watched = app.buttons["Watched together, Ben Ortiz"]
    XCTAssertTrue(watched.waitForExistence(timeout: 5))
    let today = Date.now.formatted(
      Date.ISO8601FormatStyle(timeZone: .current).year().month().day()
    )
    watched.tap()
    wait(
      for: [
        log.wrote(
          "pick",
          #"{"change":"watched","finishedOn":"\#(today)","target":"user-ben","title":"movie:105"}"#
        )
      ],
      timeout: 10
    )
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))

    // Only Cam is left to pick.
    pick.tapOnceEnabled()
    let another = app.buttons["Save with another friend"]
    XCTAssertTrue(another.waitForExistence(timeout: 5))
    app.scrollTo(another)
    another.tap()
    XCTAssertTrue(app.buttons["pick-cam"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["pick-ben"].exists)
    app.buttons["pick-cam"].tap()
    wait(for: [log.wrote("pick", Self.change("save", "cam"))], timeout: 10)
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))

    pick.tapOnceEnabled()
    let list = app.buttons["See our list, Hana Ito"]
    XCTAssertTrue(list.waitForExistence(timeout: 5))
    list.tap()
    wait(for: [log.read("/watch-together?with=hana")], timeout: 10)
    XCTAssertTrue(app.tab("Friends").isSelected)
    XCTAssertTrue(app.buttons["Hana Ito"].waitForExistence(timeout: 10))
  }

  // The friends a title is saved with keep their contrast in dark mode too.
  @MainActor
  func testKeepsTheSavedFriendsReadableInDarkMode() throws {
    let app = launch("screen/title/pick-several", log: .temporary(), appearance: .dark)
    app.buttons["pick"].tap()
    XCTAssertTrue(app.staticTexts["Hana Ito"].waitForExistence(timeout: 5))
    try auditSavedFriends(["Hana Ito", "Ben Ortiz"], in: app)
  }

  // Two friends share a display name, so the button that names one of them
  // adds the username, before and after saving, and so do both of their rows
  // among the friends the title is saved with. Ben's row stays short.
  @MainActor
  func testTellsFriendsWhoShareANameApart() throws {
    let name = "Alexandria Montgomery-Fitzgerald"
    let log = RequestLog.temporary()
    let saved = FixtureUpdate("screen/title/pick-namesakes-saved")
    let holds = FixtureHolds()
    let app = launch("screen/title/pick-namesakes", log: log, update: saved, holds: holds)
    let pick = app.buttons["pick"]
    XCTAssertEqual(pick.label, "Watch with \(name) @cam")
    saveWithOffered("cam", tapping: pick, log: log, holds: holds, update: saved)
    XCTAssertTrue(waitUntil { pick.label == "With \(name) @cam" })
    app.terminate()

    let both = launch("screen/title/pick-namesakes-both", log: log)
    XCTAssertEqual(both.buttons["pick"].label, "With 3 friends")
    both.buttons["pick"].tap()
    XCTAssertTrue(both.staticTexts["\(name) @cam"].waitForExistence(timeout: 5))
    XCTAssertTrue(both.staticTexts["\(name) @hana"].exists)
    // The page behind the sheet names Ben too.
    both.scrollTo(both.collectionViews.staticTexts["Ben Ortiz"])
    let remove = both.buttons["Remove from our list, \(name) @hana"]
    both.scrollTo(remove)
    remove.tap()
    wait(for: [log.wrote("pick", Self.change("remove", "hana"))], timeout: 10)
  }

  // A feed entry's watch status leads with the same choices for its title.
  @MainActor
  func testPicksAFriendFromAFeedEntrysStatus() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(overrides: ["screen/feed/pick"], requestLog: log.file))

    // Alice saved Night Crossing with Ben.
    let night = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(night.waitForExistence(timeout: 10))
    app.scrollTo(night.buttons["Watch"])
    night.buttons["Watch"].tap()
    let pick = app.buttons["pick"]
    XCTAssertTrue(pick.waitForExistence(timeout: 5))
    XCTAssertEqual(pick.label, "With Ben Ortiz")
    XCTAssertTrue(app.buttons["status-watching"].exists)
    pick.tap()
    let remove = app.buttons["Remove from our list, Ben Ortiz"]
    XCTAssertTrue(remove.waitForExistence(timeout: 5))
    remove.tap()
    wait(
      for: [
        log.wrote("pick", #"{"change":"remove","target":"user-ben","title":"movie:101"}"#)
      ],
      timeout: 10
    )
    XCTAssertTrue(pick.waitForNonExistence(timeout: 5))

    // The Quiet Orchard offers Cam, the last friend she picked.
    let orchard = app.entry(FeedFixture.aliceOrchard)
    let status = orchard.buttons["Want to watch"]
    app.scrollTo(status)
    status.tapOnceEnabled()
    XCTAssertTrue(pick.waitForExistence(timeout: 5))
    XCTAssertEqual(pick.label, "Watch with Cam Rivera")
    try app.performShellAudit()
    pick.tap()
    wait(
      for: [log.wrote("pick", #"{"change":"save","target":"user-cam","title":"movie:103"}"#)],
      timeout: 10
    )
    XCTAssertTrue(pick.waitForNonExistence(timeout: 5))

    status.tapOnceEnabled()
    XCTAssertTrue(app.buttons[Self.another].waitForExistence(timeout: 5))
    app.buttons[Self.another].tap()
    let ben = app.buttons["pick-ben"]
    XCTAssertTrue(ben.waitForExistence(timeout: 5))
    ben.tap()
    wait(
      for: [log.wrote("pick", #"{"change":"save","target":"user-ben","title":"movie:103"}"#)],
      timeout: 10
    )
  }

  // At the largest accessibility text size, the button's words wrap without
  // the friends' photos, and the button, the friends to pick from, and the
  // friends a title is saved with all show their whole text: for one friend,
  // several, and long names.
  @MainActor
  func testReadsAtTheLargestTextSize() throws {
    let names = [
      "pick-saved", "pick-namesakes", "pick-namesakes-saved", "pick-namesakes-both",
    ]
    for name in names {
      let app = launch("screen/title/\(name)", log: .temporary(), textSize: Self.largest)
      let pick = app.buttons["pick"]
      app.place(pick, atY: app.frame.midY)
      try app.performShellAudit()

      let another = app.buttons[Self.another]
      if name == "pick-namesakes" {
        app.scrollTo(another)
        another.tap()
      } else {
        XCTAssertFalse(another.exists)
        pick.tap()
      }
      XCTAssertTrue(app.navigationBars["Watch together"].waitForExistence(timeout: 5))
      try app.performShellAudit()
      app.terminate()
    }
  }

  // The feed's status sheet at the largest text size, with a friend to offer
  // beside the arrow and a friend it's saved with.
  @MainActor
  func testReadsAFeedEntrysPickAtTheLargestTextSize() throws {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(overrides: ["screen/feed/pick"], textSize: Self.largest)
    )
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))
    let status = app.entry(FeedFixture.aliceOrchard)
      .buttons.matching(NSPredicate(format: "label ENDSWITH 'Want to watch'")).firstMatch
    app.scrollTo(status)
    status.tap()
    XCTAssertTrue(app.buttons["pick"].waitForExistence(timeout: 5))
    try app.performShellAudit()
  }

  // Audits the friends the title is saved with.
  @MainActor
  private func auditSavedFriends(_ names: [String], in app: XCUIApplication) throws {
    try app.performShellAudit(measuringNamesIn: names.map { app.collectionViews.staticTexts[$0] })
  }

  // Taps the button that saves the title with the friend it offers, and has
  // the read after the save bring `saved`. A poll would bring it before the
  // tap, and the button would then open the friends the title is saved with,
  // so the update waits for the save, held on its way.
  @MainActor
  private func saveWithOffered(
    _ friend: String,
    tapping pick: XCUIElement,
    log: RequestLog,
    holds: FixtureHolds,
    update saved: FixtureUpdate
  ) {
    let write = "/api/screenr/pick"
    holds.hold(write)
    pick.tapOnceEnabled()
    wait(for: [log.logged("POST \(write) \(Self.change("save", friend))")], timeout: 10)
    saved.send()
    holds.release(write)
  }

  // Opens Winter Garden's page from a fixture, with the pick button on
  // screen.
  @MainActor
  private func launch(
    _ fixture: String,
    log: RequestLog,
    update: FixtureUpdate? = nil,
    holds: FixtureHolds? = nil,
    textSize: String? = nil,
    appearance: FixtureLaunch.Appearance? = nil
  ) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: [fixture],
        link: "screenr-dev://titles/movie/105",
        requestLog: log.file,
        textSize: textSize,
        appearance: appearance,
        update: update,
        holds: holds
      )
    )
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
    app.scrollTo(app.buttons["pick"])
    return app
  }

  // The body that a change to Winter Garden's pick with a friend writes.
  private static func change(_ change: String, _ friend: String) -> String {
    #"{"change":"\#(change)","target":"user-\#(friend)","title":"movie:105"}"#
  }
}

extension XCUIElementQuery {
  // The first element whose label starts with `prefix`, such as a note
  // longer than the 128 characters a subscript takes.
  fileprivate subscript(starting prefix: String) -> XCUIElement {
    matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
  }
}
