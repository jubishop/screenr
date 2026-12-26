import Foundation
import XCTest

// A profile's Watching and Recommends pages against the fixture API: a
// friend's Watching page with its Caught up show, the viewer's own pages from
// the You tab, filtered by My services, with and without free services, and
// every Watching and Recommends fixture.
final class WatchingAndRecommendsTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // A friend's page opens from its link on the current tab. Caught up shows
  // list among the Watching titles, each marked, and the viewer's own
  // services decide.
  @MainActor
  func testOpensAFriendsWatchingPage() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(link: "screenr-dev://people/cam/watching", requestLog: log.file)
    )

    XCTAssertTrue(app.navigationBars["Watching"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.tab("Circle").isSelected)
    wait(for: [log.read("/people/cam/watching")], timeout: 10)
    XCTAssertTrue(
      app.staticTexts["Titles Cam Rivera is watching or caught up on, newest first."]
        .waitForExistence(timeout: 10)
    )
    XCTAssertTrue(app.staticTexts["2 titles"].exists)
    XCTAssertFalse(app.buttons["At home"].exists)
    let harbor = app.buttons(starting: "Harbor Lights")
    let signal = app.buttons(starting: "Signal Fire")
    app.scrollTo(signal)
    // Signal Fire is the list's last row, so every run audits its end.
    app.swipeToEnd(showing: signal)
    XCTAssertTrue(harbor.label.contains("TV show · 2021, Caught up,"), harbor.label)
    XCTAssertFalse(signal.label.contains("Caught up"), signal.label)
    XCTAssertTrue(signal.label.contains("Included in your saved services"), signal.label)
    try app.performShellAudit()

    let myServices = app.switches["My services"]
    app.scrollTo(myServices)
    myServices.switches.firstMatch.tap()
    XCTAssertTrue(
      app.staticTexts["1 title on your services or free"].waitForExistence(timeout: 5)
    )
    app.scrollTo(signal)
    XCTAssertFalse(harbor.exists)

    signal.tap()
    XCTAssertTrue(app.navigationBars["Signal Fire"].waitForExistence(timeout: 10))
    wait(for: [log.read("/titles/tv/204")], timeout: 10)
  }

  // The viewer's own pages open above the You tab's profile, and My
  // services keeps free titles.
  @MainActor
  func testOpensTheViewersOwnPagesFromTheYouTab() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10))
    app.tab("You").tap()
    let watching = app.buttons["watching"]
    XCTAssertTrue(watching.waitForExistence(timeout: 10))
    watching.tap()

    XCTAssertTrue(app.navigationBars["Watching"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.tab("You").isSelected)
    wait(for: [log.read("/people/alice/watching")], timeout: 10)
    XCTAssertTrue(
      app.staticTexts["Titles you’re watching or caught up on, newest first."]
        .waitForExistence(timeout: 10)
    )
    XCTAssertTrue(app.staticTexts["1 title"].exists)
    app.navigationBars["Watching"].buttons.element(boundBy: 0).tap()

    let open = app.buttons["recommends"]
    XCTAssertTrue(open.waitForExistence(timeout: 10))
    open.tap()

    XCTAssertTrue(app.navigationBars["Recommends"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.tab("You").isSelected)
    wait(for: [log.read("/people/alice/recommends")], timeout: 10)
    XCTAssertTrue(
      app.staticTexts["Titles you recommend, newest first."].waitForExistence(timeout: 10)
    )
    XCTAssertTrue(app.staticTexts["3 titles"].exists)
    XCTAssertTrue(app.staticTexts["Showing all titles."].exists)

    app.switches["My services"].switches.firstMatch.tap()
    XCTAssertTrue(
      app.staticTexts["2 titles on your services or free"].waitForExistence(timeout: 5)
    )
    XCTAssertTrue(
      app.staticTexts["Showing only titles that are free or on your saved services."].exists
    )
    let lanterns = app.buttons(starting: "Paper Lanterns")
    app.scrollTo(lanterns)
    XCTAssertTrue(lanterns.label.contains("Free on Pluto TV, Tubi TV"), lanterns.label)
    XCTAssertTrue(app.buttons(starting: "Night Crossing").exists)
    XCTAssertFalse(app.buttons(starting: "Harbor Lights").exists)

    let movies = app.buttons["Movies"]
    app.scrollTo(movies)
    movies.tap()
    XCTAssertTrue(app.buttons["Movies"].isSelected)
    XCTAssertTrue(app.staticTexts["2 titles on your services or free"].exists)
    app.buttons["TV"].tap()
    XCTAssertTrue(
      app.staticTexts["No TV shows on your services or free."].waitForExistence(timeout: 5)
    )
    XCTAssertTrue(app.staticTexts["Turn off My services to see all TV shows."].exists)
  }

  // With Count free services off, My services keeps only the titles on the
  // viewer's saved services, and its wording drops free ones.
  @MainActor
  func testMyServicesWithoutFreeServicesNamesOnlySavedOnes() throws {
    let fixture = try ScreenFixtureFile("screen/recommends/without-free")
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(overrides: [fixture.name]))
    XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10))
    try app.openFixture(fixture)
    XCTAssertTrue(
      app.staticTexts["Titles you recommend, newest first."].waitForExistence(timeout: 10)
    )
    XCTAssertTrue(app.staticTexts["3 titles"].exists)
    XCTAssertTrue(app.staticTexts["Showing all titles."].exists)

    app.switches["My services"].switches.firstMatch.tap()
    XCTAssertTrue(app.staticTexts["1 title on your services"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Showing only titles on your saved services."].exists)
    XCTAssertTrue(app.buttons(starting: "Night Crossing").exists)
    XCTAssertFalse(app.buttons(starting: "Paper Lanterns").exists)
  }

  // At the largest accessibility text size, nothing clips or loses contrast,
  // the Caught up mark and My services' longest note included. The audit
  // scrolls the list to reach each title.
  @MainActor
  func testReadsAtTheLargestTextSize() throws {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        link: "screenr-dev://people/cam/watching",
        textSize: "UICTContentSizeCategoryAccessibilityXXXL"
      )
    )
    XCTAssertTrue(
      app.staticTexts["Titles Cam Rivera is watching or caught up on, newest first."]
        .waitForExistence(timeout: 10)
    )
    try app.performShellAudit()

    let myServices = app.switches["My services"]
    app.scrollTo(myServices)
    myServices.switches.firstMatch.tap()
    // The note can start below the screen, where the list has no row for it
    // yet. Edit services follows the note, so nothing covers the note from the
    // audit. Here the first title's poster stays below the screen: with only
    // its top edge showing, the audit sometimes fails its initial.
    app.place(app.buttons["Edit services"], atY: 495)
    XCTAssertTrue(
      app.staticTexts["Showing only titles that are free or on your saved services."].exists
    )
    try app.performShellAudit()
  }

  // Each fixture shows its titles, why the owner has none, or that the page
  // is not found, with the services prompt for a viewer who has saved none.
  @MainActor
  func testRendersEveryWatchingAndRecommendsFixture() throws {
    let pages = [("watching", "Watching"), ("recommends", "Recommends")]
    let expected = [
      "watching/empty": "No Watching titles yet.",
      "watching/friend": "Titles Cam Rivera is watching or caught up on, newest first.",
      "watching/not-friends": "Watching not found.",
      "watching/own": "Titles you’re watching or caught up on, newest first.",
      "recommends/empty": "No recommended titles yet.",
      "recommends/friend": "Titles Ben Ortiz recommends, newest first.",
      "recommends/not-friends": "Recommends not found.",
      "recommends/own": "Titles you recommend, newest first.",
    ]
    var fixtures: [(ScreenFixtureFile, title: String)] = []
    for (folder, title) in pages {
      let names = try FixtureNames.list("screen/\(folder)")
      let extra = folder == "recommends" ? ["without-free"] : []
      XCTAssertEqual(names, ["empty", "friend", "not-friends", "own"] + extra, folder)
      // `without-free` shares `own`'s link, so it answers only as an
      // override, which testMyServicesWithoutFreeServicesNamesOnlySavedOnes
      // uses.
      fixtures += try names.filter { !extra.contains($0) }
        .map {
          (try ScreenFixtureFile("screen/\(folder)/\($0)"), title)
        }
    }
    // One launch for each viewer opens each of their fixtures' links.
    for viewer in Set(fixtures.map(\.0.viewer)).sorted() {
      let app = XCUIApplication()
      app.launch(with: FixtureLaunch(viewer: viewer))
      XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10), viewer)
      for (fixture, title) in fixtures where fixture.viewer == viewer {
        try app.openFixture(fixture)
        let label = fixture.name
        let text = try XCTUnwrap(expected[String(label.dropFirst("screen/".count))], label)
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 10), label)
        XCTAssertTrue(app.navigationBars[title].exists, label)
        let prompt = app.buttons[
          "Save your streaming services to see what you can watch right now."
        ]
        XCTAssertEqual(
          prompt.exists,
          fixture.body["viewerHasServices"] as? Bool == false,
          label
        )
        // Only the viewer's own page without titles offers Find a title,
        // in the list rather than the tab bar, at its end, beneath the
        // filters.
        app.swipeUp()
        XCTAssertEqual(
          app.collectionViews.buttons["Find a title"].exists,
          label.hasSuffix("empty"),
          label
        )
      }
      app.terminate()
    }
  }
}
