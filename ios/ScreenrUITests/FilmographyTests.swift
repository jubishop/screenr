import UIKit
import XCTest

// The page of someone in a title's cast and crew against the fixture API: how
// a title page or a link opens it, who and what it shows, its filter and bio,
// the titles it opens, whole names and roles at the largest text size, and
// every filmography fixture.
final class FilmographyTests: XCTestCase {
  private static let xxLarge = UIContentSizeCategory.extraExtraLarge
  private static let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge

  // Katarina Wintersteiger's Known for row, in the server's order.
  private static let knownFor = [
    "The Mapmaker’s Daughter", "Understudies", "Extraordinary Weather", "Salt Road", "Quiet Hours",
    "Night Crossing", "Polar Station", "The Long Winter",
  ]
  // Her titles, each one button, without their TMDB user scores. The last has
  // no date, and Quiet Hours no role.
  private static let titles = [
    "Polar Station, TV show · 2026, as Commander Vesna Petrova (voice)",
    "Understudies, Movie · 2025, as Elsa Brandt, Frieda Brandt",
    "Night Crossing, Movie · 2024, as Captain Astrid Lund",
    "The Mapmaker’s Daughter, Movie · 2022, as Marta",
    "The Long Winter, TV show · 2020, as Ingrid Solheim",
    "Extraordinary Weather, Movie · 2018, as Agent Lindqvist",
    "Harbor Patrol, TV show · 2016, as Witness",
    "Ninety Below, Movie · 2015, as Tour Guide",
    "Salt Road, Movie · 2013, as Young Beatrix",
    "Quiet Hours, Movie · 2011", "Untitled Lighthouse Film, Movie, as Anneliese",
  ]

  override func setUp() {
    continueAfterFailure = false
  }

  // A person in a title page's row opens their page on the current tab, where
  // a poster and a row each open a title page.
  @MainActor
  func testOpensAPersonAndTheirTitles() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: ["screen/title/movie"],
        link: "screenr-dev://titles/movie/101",
        requestLog: log.file
      )
    )
    let person = app.buttons["Katarina Wintersteiger, Captain Astrid Lund"]
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
    app.scrollTo(person)
    person.tap()

    let bar = app.navigationBars["Katarina Wintersteiger"]
    XCTAssertTrue(bar.waitForExistence(timeout: 10))
    wait(for: [log.read("/filmography/9002")], timeout: 10)
    XCTAssertTrue(bar.buttons["Share"].isHittable)

    let row = app.scrollViews.scrollViews.firstMatch
    // In some launches iOS labels the back button with the title page's name too.
    let poster = row.buttons["Night Crossing"]
    let edge = app.windows.firstMatch.frame.maxX
    for _ in 0..<5 where poster.frame.maxX > edge { row.swipeLeft() }
    poster.tap()
    let title = app.navigationBars["Night Crossing"]
    XCTAssertTrue(title.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
    title.buttons.element(boundBy: 0).tap()

    XCTAssertTrue(bar.waitForExistence(timeout: 10))
    let listed = app.buttons[Self.titles[2]]
    app.scrollTo(listed)
    listed.tap()
    XCTAssertTrue(title.waitForExistence(timeout: 10))

    // Back twice returns to the page whose row opened the person.
    title.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(bar.waitForExistence(timeout: 10))
    bar.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(title.waitForExistence(timeout: 10))
    XCTAssertTrue(person.waitForExistence(timeout: 10))
  }

  // The photo sits beside the name and department, above the bio, the Known
  // for row, whose last poster in view the screen's edge cuts, and every title
  // beneath a filter as wide as the page, at the default text size and at
  // xxLarge.
  @MainActor
  func testShowsThePersonAndTheirTitles() throws {
    for (textSize, appearance) in [
      (UIContentSizeCategory.large, FixtureLaunch.Appearance.light), (Self.xxLarge, .dark),
    ] {
      let context = textSize.rawValue
      let app = launch(
        "9002",
        FixtureLaunch(textSize: textSize.rawValue, appearance: appearance)
      )
      let page = app.windows.firstMatch.frame.insetBy(dx: 16, dy: 0)
      let name = app.scrollViews.staticTexts["Katarina Wintersteiger"]
      let department = app.staticTexts["Acting"]
      let bio = app.staticTexts["bio"]
      let photo = UIFontMetrics(forTextStyle: .body)
        .scaledValue(
          for: 84,
          compatibleWith: UITraitCollection(preferredContentSizeCategory: textSize)
        )
      XCTAssertEqual(name.frame.minX, page.minX + photo + 16, accuracy: 1, context)
      XCTAssertGreaterThanOrEqual(department.frame.minY, name.frame.maxY, context)
      XCTAssertGreaterThan(bio.frame.minY, department.frame.maxY, context)
      XCTAssertEqual(bio.frame.minX, page.minX, accuracy: 1, context)

      let heading = app.staticTexts["Known for"]
      let posters = app.scrollViews.scrollViews.buttons.allElementsBoundByIndex
      XCTAssertEqual(posters.map(\.label), Self.knownFor, context)
      XCTAssertGreaterThan(heading.frame.minY, bio.frame.maxY, context)
      XCTAssertGreaterThan(posters[0].frame.minY, heading.frame.maxY, context)
      XCTAssertEqual(posters[0].frame.minX, page.minX, accuracy: 1, context)
      let edge = app.windows.firstMatch.frame.maxX
      let cut = try XCTUnwrap(posters.last { $0.frame.minX < edge }, context)
      XCTAssertGreaterThan(edge - cut.frame.minX, photo / 4 - 1, context)
      XCTAssertLessThan(edge - cut.frame.minX, photo * 3 / 4 + 1, context)

      let kinds = ["All", "Movies", "TV"].map { app.buttons[$0] }
      XCTAssertTrue(kinds[0].isSelected, context)
      XCTAssertGreaterThan(app.staticTexts["All titles"].frame.minY, posters[0].frame.maxY, context)
      XCTAssertEqual(kinds[0].frame.minX, page.minX, accuracy: 4, context)
      XCTAssertEqual(kinds[2].frame.maxX, page.maxX, accuracy: 4, context)
      let first = app.buttons[Self.titles[0]]
      XCTAssertGreaterThan(first.frame.minY, kinds[0].frame.maxY, context)
      XCTAssertEqual(first.frame.width, page.width, accuracy: 1, context)
      try app.performShellAudit()

      let last = app.buttons[Self.titles[10]]
      app.scrollTo(last)
      app.swipeToEnd(showing: last)
      let end = titles(in: app)
      XCTAssertGreaterThan(end.count, 3, context)
      XCTAssertEqual(end, Array(Self.titles.suffix(end.count)), context)
      try app.performShellAudit()
      app.terminate()
    }
  }

  // The filter keeps one type, and More opens the bio in place. Both last
  // through a failed read.
  @MainActor
  func testKeepsTheFilterAndTheOpenBioThroughAFailedRead() throws {
    let outage = FixtureOutage()
    let app = launch("9002", FixtureLaunch(outage: outage))
    let bio = app.staticTexts["bio"]
    let more = app.buttons["More"]
    XCTAssertTrue(bio.label.hasSuffix("one very patient mapmaker."), bio.label)
    more.tap()
    XCTAssertTrue(more.waitForNonExistence(timeout: 5))
    bio.expectWhole(.body, at: .large)
    let shows = app.buttons["TV"]
    app.scrollTo(shows)
    shows.tap()
    let filtered = Self.titles.filter { $0.contains("TV show") }
    XCTAssertTrue(waitUntil { self.lists(filtered, in: app) })
    app.scrollTo(app.buttons[filtered[2]])
    XCTAssertTrue(lists(filtered, in: app))

    outage.begin()
    let failure = app.staticTexts["Screenr didn't load"]
    XCTAssertTrue(failure.waitForExistence(timeout: 15))
    outage.end()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
    XCTAssertTrue(shows.isSelected)
    XCTAssertTrue(lists(filtered, in: app))
    XCTAssertFalse(more.exists)
    bio.expectWhole(.body, at: .large)
  }

  // At the largest text size, the name goes beneath the photo, and every name
  // and role shows in full.
  @MainActor
  func testShowsWholeNamesAndRolesAtTheLargestTextSize() throws {
    let app = launch("9002", FixtureLaunch(textSize: Self.largest.rawValue))
    let name = app.scrollViews.staticTexts["Katarina Wintersteiger"]
    XCTAssertEqual(name.frame.minX, 16, accuracy: 1)
    name.expectWhole(.title2, weight: .bold, at: Self.largest)
    try app.performShellAudit()

    app.place(app.buttons[Self.knownFor[0]], atY: app.frame.midY)
    for poster in Self.knownFor {
      app.buttons[poster].staticTexts[poster].expectWhole(.footnote, at: Self.largest)
    }
    try app.performShellAudit()

    for title in Self.titles.prefix(3) {
      let row = app.buttons[title]
      app.scrollTo(row)
      let parts = title.components(separatedBy: ", ")
      row.staticTexts[parts[0]].expectWhole(.headline, weight: .semibold, at: Self.largest)
      let role = row.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'as '")).firstMatch
      XCTAssertTrue(title.contains(role.label), role.label)
      role.expectWhole(.subheadline, at: Self.largest)
    }
  }

  // Each fixture's link opens its page in the running app, or says that there
  // is no such person. A photo, bio, department, or Known for row that a person
  // lacks leaves nothing in its place but the photo's initial.
  @MainActor
  func testRendersEveryFilmographyFixture() throws {
    let names = try FixtureNames.list("screen/filmography")
    XCTAssertEqual(names, ["actor", "director", "few-titles", "no-titles", "not-found"])
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(posters: .solid))
    XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10))
    for name in names {
      let fixture = try ScreenFixtureFile("screen/filmography/\(name)")
      try app.openFixture(fixture)
      guard fixture.status == 200 else {
        XCTAssertTrue(app.staticTexts["Person not found."].waitForExistence(timeout: 10), name)
        XCTAssertTrue(app.navigationBars["Movies and shows"].exists, name)
        continue
      }
      let person = try XCTUnwrap(fixture.body["person"] as? [String: Any], name)
      let full = try XCTUnwrap(person["name"] as? String, name)
      XCTAssertTrue(app.navigationBars[full].waitForExistence(timeout: 10), name)
      XCTAssertTrue(app.staticTexts["All titles"].waitForExistence(timeout: 10), name)
      XCTAssertEqual(app.staticTexts["bio"].exists, person["biography"] is String, name)
      let known = try XCTUnwrap(fixture.body["knownFor"] as? [Any], name)
      XCTAssertEqual(app.staticTexts["Known for"].exists, !known.isEmpty, name)
      let listed = try XCTUnwrap(fixture.body["titles"] as? [Any], name)
      XCTAssertEqual(app.buttons["Movies"].exists, !listed.isEmpty, name)
      let hasPhoto = person["photoPath"] is String
      var text = app.scrollViews.staticTexts[full].frame
      if let department = person["department"] as? String {
        text = text.union(app.staticTexts[department].frame)
      }
      XCTAssertTrue(waitUntil { self.showsInitial(besideTextAt: text.midY) != hasPhoto }, name)

      switch name {
      case "director":
        // A short bio shows whole, so without More.
        XCTAssertFalse(app.buttons["More"].exists)
        XCTAssertTrue(app.buttons["Slack Tide, Movie · 2026, Director"].exists)
        let shows = app.buttons["TV"]
        app.scrollTo(shows)
        shows.tap()
        let none = app.staticTexts["No TV shows on this list. Try All to see the other titles."]
        XCTAssertTrue(none.waitForExistence(timeout: 5))
        XCTAssertTrue(titles(in: app).isEmpty)
      case "few-titles":
        XCTAssertEqual(
          titles(in: app),
          [
            "Night Crossing, Movie · 2024, as Jonas Vale",
            "Glass Meridian, Movie · 2022, as Reporter",
          ]
        )
        try app.performShellAudit()
      case "no-titles":
        XCTAssertTrue(
          app.staticTexts[
            "There are no movies or shows to list that Wren Adeyemi acted in, directed, or created."
          ]
          .exists
        )
        try app.performShellAudit()
      default:
        break
      }
    }
  }

  // Whether the middle of the heading's photo holds a letter, where a loaded
  // photo, which this fixture launch paints one gray, holds nothing. The photo
  // is hidden from accessibility, so only its pixels tell.
  @MainActor
  private func showsInitial(besideTextAt y: CGFloat) -> Bool {
    let middle = CGRect(x: 16 + 42 - 15, y: y - 15, width: 30, height: 30)
    do {
      return try XCUIScreen.main.screenshot().image.markings(in: middle) > 0.02
    } catch {
      XCTFail("Could not read the photo: \(error)")
      return false
    }
  }

  // Whether the rows that the lazy list has loaded are some of `titles`, in
  // their order, and no others.
  @MainActor
  private func lists(_ titles: [String], in app: XCUIApplication) -> Bool {
    let listed = self.titles(in: app)
    return !listed.isEmpty && listed == titles.filter(listed.contains)
  }

  // The labels of the title rows that the lazy list has loaded, from the top.
  @MainActor
  private func titles(in app: XCUIApplication) -> [String] {
    app.scrollViews.buttons
      .matching(NSPredicate(format: "label CONTAINS ', Movie' OR label CONTAINS ', TV show'"))
      .allElementsBoundByIndex.map(\.label)
  }

  @MainActor
  private func launch(_ person: String, _ fixtures: FixtureLaunch) -> XCUIApplication {
    var fixtures = fixtures
    fixtures.link = "screenr-dev://filmography/\(person)"
    let app = XCUIApplication()
    app.launch(with: fixtures)
    XCTAssertTrue(app.staticTexts["bio"].waitForExistence(timeout: 10))
    return app
  }
}
