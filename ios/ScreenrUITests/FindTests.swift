import Foundation
import XCTest

// Find a title, the search-role tab: searching, opening a result, Friends
// recommend, the filters its reads send, and each Find fixture. ScreenrKit's
// FindSearchTests and FindListsTests cover the search timing, short
// searches, filters, and wording.
final class FindTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // Alice's lists (screen/search/default) and search results
  // (actions/search/results): searching, opening a result, and Friends
  // recommend.
  @MainActor
  func testSearchesOpensAResultAndSwitchesToFriendsRecommend() throws {
    let log = RequestLog.temporary()
    let app = try openFind(FixtureLaunch(requestLog: log.file))

    // The tab opens on the suggestions, with the whole search field and the
    // bell above them, and the keyboard down.
    let field = app.searchFields["Search movies and TV shows"]
    XCTAssertTrue(row(app, "Winter Garden").waitForExistence(timeout: 10))
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    XCTAssertTrue(field.isHittable)
    XCTAssertGreaterThan(field.frame.height, 43.5)
    XCTAssertTrue(app.buttons["bell"].isHittable)
    XCTAssertTrue(
      row(app, "Winter Garden").label
        .contains(
          "Cam Rivera recommends this., Ben Ortiz wants to watch this."
        )
    )
    // Rows leave the TMDB user score, 81% for Signal Fire, to title pages, and
    // mark a saved service without a line about it.
    let signal = row(app, "Signal Fire").label
    XCTAssertTrue(signal.contains("Season 2 premieres Nov 4, On Hulu saved service,"), signal)
    try app.performFindAudit()

    // Tapping the field brings up the keyboard. Typing searches once it
    // pauses, and the results replace the lists.
    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    field.typeText("night")
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    wait(for: [log.sent("GET /api/screenr/search?q=night")], timeout: 10)
    let crossing = row(app, "Night Crossing").label
    XCTAssertTrue(crossing.hasSuffix("On Netflix saved service"), crossing)
    // TMDB members give it 66%.
    let harbor = row(app, "Night Harbor").label
    XCTAssertTrue(harbor.contains("TV show · 2018, On Harbor Cinema Club"), harbor)
    XCTAssertFalse(app.findList("Friends").exists)
    try app.performFindAudit()

    // A result opens its title, and going back keeps the search.
    row(app, "Night Crossing").tap()
    XCTAssertTrue(app.navigationBars["Night Crossing"].waitForExistence(timeout: 10))
    wait(for: [log.read("/titles/movie/101")], timeout: 10)
    XCTAssertTrue(app.tab("Find a title").isSelected)
    app.navigationBars["Night Crossing"].buttons.firstMatch.tap()
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    XCTAssertEqual(field.value as? String, "night")

    // Closing the search shows the lists again, with the bell.
    app.buttons["Close"].tap()
    XCTAssertTrue(row(app, "Winter Garden").waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["bell"].exists)

    // Friends recommend. Alice recommends two of its titles herself, which
    // Want to watch would replace.
    app.findList("Friends").tap()
    XCTAssertTrue(app.findList("Friends").isOn)
    XCTAssertTrue(app.staticTexts["Recommended by Ben Ortiz (#1)"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Recommended, Night Crossing"].exists)
    XCTAssertFalse(row(app, "Signal Fire").exists)

    // The Movies/TV filter.
    app.buttons["TV"].tap()
    XCTAssertTrue(app.buttons["Recommended, Harbor Lights"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Recommended, Night Crossing"].exists)
    app.buttons["All"].tap()

    // One tap saves a title to Want to watch.
    let save = app.buttons["Want to watch, Winter Garden"]
    XCTAssertTrue(scroll(app, to: save))
    save.tap()
    wait(for: [log.sent("POST /api/screenr/activity")], timeout: 10)
    try app.performFindAudit()
  }

  // A member who leaves during a search, by a tab or by a link while they
  // type, comes back to its text and results with the keyboard down. So does
  // a link, which shows its own search or list.
  @MainActor
  func testKeepsTheKeyboardDownOnReturnsAndLinks() throws {
    let app = try openFind(FixtureLaunch(overrides: ["screen/search/for-you"]))
    let field = app.searchFields["Search movies and TV shows"]
    let keyboard = app.keyboards.firstMatch
    let tab = app.tab("Find a title")
    field.tap()
    field.typeText("night")
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    try open("people")
    XCTAssertTrue(app.navigationBars["Friends"].waitForExistence(timeout: 10))
    tab.tap()
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    XCTAssertFalse(keyboard.waitForExistence(timeout: 2))
    XCTAssertEqual(field.value as? String, "night")

    app.tab("Circle").tap()
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    tab.tap()
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    XCTAssertFalse(keyboard.waitForExistence(timeout: 2))
    XCTAssertEqual(field.value as? String, "night")

    // A link's search replaces the member's.
    field.tap()
    XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
    try open("search?q=Lost")
    XCTAssertTrue(waitUntil { field.value as? String == "Lost" })
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 10))

    // A link to a list closes the search, which brings back the bell.
    field.tap()
    XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
    try open("search?tab=for-you")
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    XCTAssertTrue(app.findList("For you (3)").isOn)
    XCTAssertTrue(app.buttons["bell"].waitForExistence(timeout: 10))
    XCTAssertFalse(keyboard.waitForExistence(timeout: 2))

    // A link's search shows with the bell, and closes as the member's does.
    try open("search?q=night")
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    XCTAssertFalse(keyboard.waitForExistence(timeout: 2))
    XCTAssertEqual(field.value as? String, "night")
    XCTAssertTrue(app.buttons["bell"].isHittable)
    field.tap()
    app.buttons["Close"].tap()
    XCTAssertTrue(app.findList("Suggestions").waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["bell"].waitForExistence(timeout: 10))
  }

  // A failed read's error covers the list, which is where the member left it
  // once reads succeed. A read that fails while the search field has the
  // keyboard leaves it there, and a search still runs.
  @MainActor
  func testKeepsTheListsPlaceAndTheSearchThroughAFailedRead() throws {
    let outage = FixtureOutage()
    let app = try openFind(FixtureLaunch(overrides: ["screen/search/for-you"], outage: outage))
    app.findList("For you (3)").tap()
    let card = row(app, "Winter Garden")
    app.scrollTo(card)
    let place = card.frame
    let retry = app.buttons["Try again"]

    outage.begin()
    XCTAssertTrue(retry.waitForExistence(timeout: 15))
    XCTAssertTrue(retry.isHittable)
    XCTAssertFalse(card.exists && card.isEnabled)
    outage.end()
    XCTAssertTrue(retry.waitForNonExistence(timeout: 15))
    XCTAssertTrue(waitUntil { card.isHittable && card.frame == place })

    let field = app.searchFields["Search movies and TV shows"]
    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    outage.begin()
    XCTAssertTrue(retry.waitForExistence(timeout: 15))
    XCTAssertTrue(app.keyboards.firstMatch.exists)
    // The outage fails the search too, whose own message replaces the error.
    app.typeText("night")
    XCTAssertTrue(retry.waitForNonExistence(timeout: 10))
    let failure = app.staticTexts[
      "Screenr is temporarily unavailable. Please try again in a moment."
    ]
    XCTAssertTrue(failure.waitForExistence(timeout: 10))
    outage.end()
    app.typeText("\n")
    // A list left hidden would still have the row, but not to tap.
    XCTAssertTrue(waitUntil { self.row(app, "Night Harbor").isHittable })
  }

  // A list opens at its top, though the member had scrolled the one before it,
  // after they turn off My services or choose another list above a failed
  // read's error, and from a link to another.
  @MainActor
  func testOpensAChangedListAtItsTop() throws {
    let outage = FixtureOutage()
    let app = try openFind(FixtureLaunch(overrides: ["screen/search/for-you"], outage: outage))
    let retry = app.buttons["Try again"]
    let forYou = app.findList("For you (3)")
    let friends = app.findList("Friends")
    let suggestions = app.findList("Suggestions")
    app.switches["My services"].switches.firstMatch.tap()
    forYou.tap()
    XCTAssertTrue(waitUntil { forYou.isOn })

    // Scrolls the list's tiles away, then changes it above the error with a
    // switch, which the hidden list has too, disabled.
    func change(_ list: XCUIElement, with control: (XCUIElement) -> XCUIElement, _ name: String) {
      for _ in 0..<3 { app.swipeUp() }
      XCTAssertFalse(list.exists && list.isHittable, name)
      outage.begin()
      XCTAssertTrue(retry.waitForExistence(timeout: 15), name)
      let enabled = NSPredicate(format: "label == %@ AND enabled == true", name)
      control(app.switches.matching(enabled).firstMatch).tap()
      outage.end()
      XCTAssertTrue(retry.waitForNonExistence(timeout: 15), name)
    }
    change(forYou, with: { $0.switches.firstMatch }, "My services")
    XCTAssertTrue(waitUntil { forYou.isHittable && forYou.isOn }, "My services turned off")
    change(forYou, with: { $0 }, "Friends")
    XCTAssertTrue(waitUntil { friends.isHittable && friends.isOn }, "chosen above the error")

    for _ in 0..<3 { app.swipeUp() }
    XCTAssertFalse(friends.exists && friends.isHittable)
    try open("search")
    XCTAssertTrue(waitUntil { suggestions.isHittable && suggestions.isOn }, "from a link")
  }

  // The Find fixtures the journeys above leave out: Nora without friends
  // (screen/search/empty); Cam with his own statuses, free options, unknown
  // availability, and no saved services (screen/search/viewer-statuses); and
  // a search with no titles (actions/search/short-query).
  @MainActor
  func testRendersEveryFindFixture() throws {
    var app = try openFind(FixtureLaunch(viewer: "nora"))
    XCTAssertTrue(app.staticTexts["No suggestions yet."].waitForExistence(timeout: 10))
    app.findList("Friends").tap()
    XCTAssertTrue(app.staticTexts["No recommendations yet."].waitForExistence(timeout: 10))
    try app.performFindAudit()

    app = try openFind(FixtureLaunch(viewer: "cam", overrides: ["actions/search/short-query"]))
    XCTAssertTrue(row(app, "Copper Coast").waitForExistence(timeout: 10))
    let myServices = app.switches["My services"].switches.firstMatch
    myServices.tap()
    XCTAssertTrue(
      app.staticTexts["1 title has unknown viewing options. Turn off My services to see it."]
        .waitForExistence(timeout: 10)
    )
    XCTAssertTrue(row(app, "Paper Lanterns").label.contains("Free on Pluto TV, Tubi TV"))
    XCTAssertFalse(row(app, "Copper Coast").exists)
    app.findList("Friends").tap()
    XCTAssertTrue(app.buttons["Want to watch, Paper Lanterns"].waitForExistence(timeout: 10))
    myServices.tap()
    let saved = app.buttons["Want to watch, Night Crossing"]
    XCTAssertTrue(saved.waitForExistence(timeout: 10))
    XCTAssertTrue(scroll(app, to: app.buttons["Caught up, Harbor Lights"]))
    try app.performFindAudit()

    let field = app.searchFields.firstMatch
    field.tap()
    field.typeText("night")
    XCTAssertTrue(
      app.staticTexts["No matches. Try a different title."].waitForExistence(timeout: 10)
    )
  }

  // The screen reads with the filters, so the server applies them before
  // capping each list, and changing one reads it again. After Alice finishes
  // both movies her friends recommend, Movies with finished titles hidden
  // lists none and counts them (screen/search/finished-hidden), and Show
  // finished lists them (screen/search/finished-shown).
  @MainActor
  func testReadsTheListsWithTheirFilters() throws {
    let log = RequestLog.temporary()
    let app = try openFind(FixtureLaunch(requestLog: log.file))
    wait(for: [log.read("/search?finished=hidden")], timeout: 10)
    app.findList("Friends").tap()
    XCTAssertTrue(app.staticTexts["Recommended by Ben Ortiz (#1)"].waitForExistence(timeout: 10))
    // Its two filters are rows of one card, which touch.
    let kinds = app.cells.containing(.button, identifier: "Movies").firstMatch
    let showFinished = app.cells.containing(.switch, identifier: "Show finished").firstMatch
    XCTAssertEqual(kinds.frame.maxY, showFinished.frame.minY, accuracy: 1)

    let myServices = app.switches["My services"].switches.firstMatch
    myServices.tap()
    wait(for: [log.read("/search?services=mine&finished=hidden")], timeout: 10)
    let reads = try log.screenPaths().count
    myServices.tap()
    wait(for: [log.read("/search?finished=hidden", after: reads)], timeout: 10)

    app.buttons["Movies"].tap()
    let finished = app.staticTexts[
      "You finished all 2 movie recommendations. Turn on Show finished to see them."
    ]
    XCTAssertTrue(finished.waitForExistence(timeout: 10))
    wait(for: [log.read("/search?type=movie&finished=hidden")], timeout: 10)
    // Find's first read already had the filters.
    XCTAssertFalse(try log.screenPaths().contains("/search"))
    try app.performFindAudit()

    app.switches["Show finished"].switches.firstMatch.tap()
    XCTAssertTrue(app.buttons["Finished, Night Crossing"].waitForExistence(timeout: 10))
    XCTAssertFalse(finished.exists)
    wait(for: [log.read("/search?type=movie")], timeout: 10)
    XCTAssertTrue(scroll(app, to: app.buttons["Finished, Winter Garden"]))
    try app.performFindAudit()
  }

  // A title's initial shows only until its poster loads, so it never sits
  // beneath the poster, where an audit would measure the poster as its
  // background.
  @MainActor
  func testShowsAPosterInPlaceOfItsInitial() throws {
    var app = try openFind(FixtureLaunch())
    XCTAssertTrue(row(app, "Winter Garden").staticTexts["W"].waitForExistence(timeout: 10))
    app = try openFind(FixtureLaunch(posters: .solid))
    let title = row(app, "Winter Garden")
    XCTAssertTrue(title.waitForExistence(timeout: 10))
    XCTAssertTrue(title.staticTexts["W"].waitForNonExistence(timeout: 10))
  }

  // The audit passes over the search field's own clipped text on Find's
  // results, but still fails a row of theirs whose text falls just short of
  // 4.5:1 or is cut off.
  @MainActor
  func testAuditStillFailsFaintAndClippedTextWhileSearching() throws {
    let app = try openFind(FixtureLaunch(auditProbe: .findResults))
    let field = app.searchFields["Search movies and TV shows"]
    field.tap()
    field.typeText("night")
    XCTAssertTrue(row(app, "Night Harbor").waitForExistence(timeout: 10))
    try expectProbeFailures { try app.performFindAudit() }
  }

  // Launches the app and selects Find a title.
  @MainActor
  private func openFind(_ fixtures: FixtureLaunch) throws -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(with: fixtures)
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.tab("Find a title").tap()
    XCTAssertTrue(app.navigationBars["Find a title"].waitForExistence(timeout: 10))
    return app
  }

  // Opens a screenr-dev:// link in the running app, as a notification's tap
  // does.
  @MainActor
  private func open(_ link: String) throws {
    XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "screenr-dev://" + link)))
  }

  // A title's row, whose label starts with its name.
  @MainActor
  private func row(_ app: XCUIApplication, _ name: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name + ",")).firstMatch
  }

  // Scrolls the list until the element is on screen. Scrolling also puts the
  // keyboard away.
  @MainActor
  private func scroll(_ app: XCUIApplication, to element: XCUIElement) -> Bool {
    for _ in 0..<10 {
      if element.exists, element.isHittable { return true }
      app.swipeUp()
    }
    return element.exists && element.isHittable
  }
}
