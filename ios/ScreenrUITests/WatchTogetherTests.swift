import Foundation
import XCTest

// Watch together against the fixture API: opened from a friend's profile,
// filtered by kind, switched to In theaters, and every Watch together
// fixture.
final class WatchTogetherTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  @MainActor
  func testComparesWantToWatchWithAFriend() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(link: "screenr-dev://people/ben", requestLog: log.file))
    let open = app.buttons["Watch together"]
    XCTAssertTrue(open.waitForExistence(timeout: 10))
    open.tap()

    XCTAssertTrue(app.navigationBars["Watch together"].waitForExistence(timeout: 10))
    wait(for: [log.read("/watch-together?with=ben")], timeout: 10)
    XCTAssertTrue(app.staticTexts["Ready to watch"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["2 shared titles"].exists)
    // At home is the default.
    XCTAssertTrue(app.buttons["At home"].isSelected)
    let orchard = app.buttons(starting: "The Quiet Orchard")
    XCTAssertTrue(orchard.exists)
    XCTAssertTrue(orchard.label.contains("In theaters · Digital Nov 20, 73%,"), orchard.label)
    XCTAssertTrue(orchard.label.contains("On Hulu"))
    XCTAssertTrue(orchard.label.contains("Included in either person’s saved services"))
    try app.performShellAudit()

    app.buttons["TV"].tap()
    XCTAssertTrue(app.staticTexts["No shared TV shows yet."].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["0 shared titles"].exists)
    XCTAssertFalse(orchard.exists)
    app.buttons["All"].tap()

    XCTAssertTrue(orchard.waitForExistence(timeout: 5))
    orchard.tap()
    wait(for: [log.read("/titles/movie/103")], timeout: 10)
  }

  // Our picks leads with the titles the two saved for each other, whoever
  // added them, and the other titles both want to watch follow under their own
  // heading. The filter covers both.
  @MainActor
  func testShowsOurPicksAboveTheOtherSharedTitles() throws {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: ["screen/watch-together/picks"],
        link: "screenr-dev://watch-together?with=ben"
      )
    )
    let ours = app.staticTexts["Our picks"]
    XCTAssertTrue(ours.waitForExistence(timeout: 10))
    let harbor = app.buttons(starting: "Harbor Lights")
    XCTAssertTrue(harbor.exists)
    XCTAssertTrue(harbor.label.contains("Added by Ben Ortiz"), harbor.label)
    XCTAssertGreaterThan(harbor.frame.minY, ours.frame.minY)

    let orchard = app.buttons(starting: "The Quiet Orchard")
    app.buttons["TV"].tap()
    XCTAssertTrue(app.staticTexts["No shared TV shows yet."].waitForExistence(timeout: 5))
    XCTAssertTrue(harbor.exists)
    XCTAssertFalse(orchard.exists)
    app.buttons["All"].tap()

    app.scrollTo(orchard)
    XCTAssertTrue(orchard.label.contains("Added by you"), orchard.label)
    XCTAssertTrue(orchard.label.contains("On Hulu"), orchard.label)
    try app.performShellAudit()
    let both = app.staticTexts["Both want to watch"]
    app.scrollTo(both)
    XCTAssertTrue(app.staticTexts["1 shared title"].exists)
    let meridian = app.buttons(starting: "Glass Meridian")
    app.scrollTo(meridian)
    XCTAssertGreaterThan(meridian.frame.minY, both.frame.minY)
    XCTAssertFalse(meridian.label.contains("Added by"), meridian.label)
  }

  // In theaters takes Watch together's place with the shared movies in US
  // theaters now, without the filter, services, or viewing options. Its
  // movies keep Watch together's surface, and Back leaves the comparison.
  @MainActor
  func testSwitchesToInTheaters() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(link: "screenr-dev://watch-together?with=ben", requestLog: log.file)
    )
    XCTAssertTrue(app.staticTexts["2 shared titles"].waitForExistence(timeout: 10))

    app.buttons["In theaters"].tap()
    wait(for: [log.read("/watch-together?with=ben&mode=theaters")], timeout: 10)
    XCTAssertTrue(
      app.staticTexts[
        "Movies in US theaters now that you saved for the two of you or both want to watch, newest first."
      ]
      .waitForExistence(timeout: 10)
    )
    XCTAssertTrue(app.buttons["In theaters"].isSelected)
    XCTAssertTrue(app.navigationBars["Watch together"].exists)
    XCTAssertTrue(app.buttons["Alice Park"].exists)
    XCTAssertTrue(app.buttons["Ben Ortiz"].exists)
    XCTAssertTrue(app.staticTexts["1 shared movie in theaters"].exists)
    XCTAssertTrue(app.staticTexts["Both want to watch"].exists)
    let orchard = app.buttons(starting: "The Quiet Orchard")
    XCTAssertTrue(orchard.exists)
    XCTAssertTrue(orchard.label.contains("In theaters · Digital Nov 20, 73%"), orchard.label)
    XCTAssertFalse(orchard.label.contains("On Hulu"), orchard.label)
    XCTAssertTrue(app.staticTexts["Availability unknown"].exists)
    XCTAssertTrue(app.buttons(starting: "Glass Meridian").exists)
    XCTAssertFalse(app.buttons["TV"].exists)
    XCTAssertFalse(
      app.buttons["Save your streaming services to see what you can watch right now."].exists
    )
    try app.performShellAudit()

    orchard.tap()
    XCTAssertTrue(app.navigationBars["The Quiet Orchard"].waitForExistence(timeout: 10))
    wait(for: [log.read("/titles/movie/103")], timeout: 10)
    app.navigationBars["The Quiet Orchard"].buttons.element(boundBy: 0).tap()
    XCTAssertTrue(app.staticTexts["1 shared movie in theaters"].waitForExistence(timeout: 10))
    app.navigationBars["Watch together"].buttons.element(boundBy: 0).tap()
    XCTAssertTrue(app.navigationBars["Friends"].waitForExistence(timeout: 10))
  }

  // When every shared title is a movie only in theaters, At home says so,
  // and See In theaters takes the page's place with In theaters.
  @MainActor
  func testPointsToInTheatersWhenEverySharedTitleIsOnlyInTheaters() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(link: "screenr-dev://watch-together?with=hana", requestLog: log.file)
    )
    XCTAssertTrue(app.staticTexts["Only in theaters right now."].waitForExistence(timeout: 10))
    XCTAssertTrue(
      app.staticTexts[
        "The movies you both want to watch are in US theaters now, with no way to watch them at "
          + "home yet."
      ]
      .exists
    )
    XCTAssertTrue(app.staticTexts["0 shared titles"].exists)
    XCTAssertTrue(app.buttons["At home"].isSelected)
    XCTAssertFalse(app.collectionViews.buttons["Find a title"].exists)
    try app.performShellAudit()

    app.collectionViews.buttons["See In theaters"].tap()
    wait(for: [log.read("/watch-together?with=hana&mode=theaters")], timeout: 10)
  }

  // At the largest accessibility text size, nothing clips or loses contrast.
  // The audit scrolls the list to reach each title.
  @MainActor
  func testReadsAtTheLargestTextSize() throws {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        link: "screenr-dev://watch-together?with=ben",
        textSize: "UICTContentSizeCategoryAccessibilityXXXL"
      )
    )
    XCTAssertTrue(app.buttons["Alice Park"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Ben Ortiz"].exists)
    try app.performShellAudit()
  }

  @MainActor
  func testReadsInTheatersAtTheLargestTextSize() throws {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        link: "screenr-dev://watch-together?with=ben&mode=theaters",
        textSize: "UICTContentSizeCategoryAccessibilityXXXL"
      )
    )
    XCTAssertTrue(
      app.staticTexts[
        "Movies in US theaters now that you saved for the two of you or both want to watch, newest first."
      ]
      .waitForExistence(timeout: 10)
    )
    try app.performShellAudit()
  }

  // Each fixture shows its sections, that nothing is shared yet or in
  // theaters, or why the comparison needs a friend, and the mode its link
  // names.
  @MainActor
  func testRendersEveryWatchTogetherFixture() throws {
    let names = try FixtureNames.list("screen/watch-together")
    XCTAssertEqual(
      names,
      [
        "all-picked", "default", "missing-friend", "nothing-shared", "picks", "theaters",
        "theaters-all-picked", "theaters-nothing-shared", "theaters-only", "theaters-picks",
        "unmatched", "without-free",
      ]
    )
    let expected = [
      "all-picked": "All in Our picks.",
      "default": "Ready to watch",
      "missing-friend": "Choose one friend from their profile.",
      "nothing-shared": "No shared titles yet.",
      "picks": "Our picks",
      "theaters": "1 shared movie in theaters",
      "theaters-all-picked": "All in Our picks.",
      "theaters-nothing-shared": "No shared movies in theaters.",
      "theaters-only": "Only in theaters right now.",
      "theaters-picks": "Our picks",
      "unmatched": "Not on your services",
      "without-free":
        "Titles you saved for the two of you, then everything you both want to watch. Your services first, then your other shared titles.",
    ]
    // They are all Alice's, so one launch opens each fixture's link. One
    // that shares another's link, as `picks` and `unmatched` share
    // `default`'s, answers only as an override, in a launch of its own.
    let shared = [
      "all-picked", "picks", "theaters-all-picked", "theaters-picks", "unmatched", "without-free",
    ]
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch())
    XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10))
    for name in names where !shared.contains(name) {
      try checkFixture(app, name, shows: try XCTUnwrap(expected[name]))
    }
    app.terminate()
    for name in shared {
      let overridden = XCUIApplication()
      overridden.launch(with: FixtureLaunch(overrides: ["screen/watch-together/\(name)"]))
      XCTAssertTrue(overridden.tabBars.firstMatch.waitForExistence(timeout: 10))
      try checkFixture(overridden, name, shows: try XCTUnwrap(expected[name]))
      overridden.terminate()
    }
  }

  // Opens the fixture's link and checks that it shows `text` in the mode the
  // link names.
  @MainActor
  private func checkFixture(_ app: XCUIApplication, _ name: String, shows text: String) throws {
    let fixture = try ScreenFixtureFile("screen/watch-together/\(name)")
    XCTAssertEqual(fixture.viewer, "alice", fixture.name)
    try app.openFixture(fixture)
    // A subscript refuses a label longer than 128 characters.
    let shown = app.staticTexts.matching(NSPredicate(format: "label == %@", text)).firstMatch
    XCTAssertTrue(app.navigationBars["Watch together"].waitForExistence(timeout: 10), fixture.name)
    if fixture.status == 200 {
      let mode = fixture.body["mode"] == nil ? "At home" : "In theaters"
      XCTAssertTrue(app.buttons[mode].waitForExistence(timeout: 10), fixture.name)
      XCTAssertTrue(app.buttons[mode].isSelected, fixture.name)
    }
    // The list builds a row only once it nears the screen.
    if !shown.waitForExistence(timeout: 5) { app.scrollTo(shown) }
  }
}
