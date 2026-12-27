import UIKit
import XCTest

// The cast and crew row on a title page against the fixture API: where it
// sits, who it shows, how it scrolls, and that names and roles show whole at
// the largest text size. `FilmographyTests` opens the page behind a person.
final class CreditsTests: XCTestCase {
  private static let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge

  // Night Crossing's people, by their buttons' names. Theo Marsh has no photo,
  // and Priya Raman no role.
  private static let movie = [
    "Ines Calloway, Director, Ferry Pilot", "Katarina Wintersteiger, Captain Astrid Lund",
    "Theo Marsh, Jonas Vale", "Priya Raman", "Owen Blackwood, Harbormaster",
    "Mei Tanaka, Radio Operator", "Lucas Ferreira, The Stowaway",
  ]
  // Harbor Lights' people. Samuel Oyelaran has no photo, and Lena Voss no
  // role.
  private static let show = [
    "Dara Finch, Creator", "Samuel Oyelaran, Creator", "Greta Holloway, Nell Harrow",
    "Idris Kane, Keeper Tom Abbot", "Lena Voss", "Rafael Quint, Sheriff Pike",
    "June Abara, Marguerite",
  ]

  // A title page, by its fixture, since others show the same titles.
  private enum Title: String {
    case movie = "titles/movie/101"
    case show = "titles/tv/201"
    // Its people are an empty list.
    case uncredited = "titles/movie/102"

    var fixture: String {
      switch self {
      case .movie: "screen/title/movie"
      case .show: "screen/title/tv"
      case .uncredited: "screen/title/finished-review"
      }
    }
  }

  override func setUp() {
    continueAfterFailure = false
  }

  // Everyone the server sends is one button, in its order, in a row between
  // Where to watch and Start a conversation that the screen's edge cuts partway
  // through someone's photo, and that scrolls to its last person.
  @MainActor
  func testShowsTheRowAfterWhereToWatch() throws {
    for (title, people, appearance) in [
      (Title.movie, Self.movie, FixtureLaunch.Appearance.light), (.show, Self.show, .dark),
    ] {
      let path = title.rawValue
      let app = launch(title, FixtureLaunch(appearance: appearance))
      let heading = app.staticTexts["Cast and crew"]
      app.place(app.buttons[people[0]], atY: app.frame.midY)
      XCTAssertEqual(credited(in: app).map(\.label), people, path)
      let row = people.map { app.buttons[$0].frame }
      XCTAssertGreaterThan(heading.frame.minY, app.staticTexts["Where to watch"].frame.maxY, path)
      XCTAssertGreaterThan(row[0].minY, heading.frame.maxY, path)
      XCTAssertEqual(row[0].minX, heading.frame.minX, accuracy: 1, path)
      let start = app.buttons["Start a conversation"]
      XCTAssertGreaterThan(start.frame.minY, row.map(\.maxY).max() ?? .infinity, path)

      // Photos are round and in the middle of each person's column. A quarter
      // to three quarters of one shows at the edge.
      let edge = app.windows.firstMatch.frame.maxX
      let photo = Self.photo
      let cut = try XCTUnwrap(row.last { $0.midX - photo / 2 < edge }, path)
      XCTAssertGreaterThan(edge - (cut.midX - photo / 2), photo / 4 - 1, path)
      XCTAssertLessThan(edge - (cut.midX - photo / 2), photo * 3 / 4 + 1, path)
      // The longest word widens its person's column rather than break.
      if title == .movie {
        let name = app.buttons[people[1]].staticTexts["Katarina Wintersteiger"]
        name.expectWhole(.footnote, weight: .semibold, at: .large)
        XCTAssertGreaterThan(name.frame.width, photo)
      }
      try app.performShellAudit()

      // The audit can scroll the page.
      app.scrollTo(app.buttons[people[0]])
      let last = app.buttons[try XCTUnwrap(people.last)]
      XCTAssertGreaterThan(last.frame.maxX, edge, path)
      let scroller = app.scrollViews.scrollViews.firstMatch
      for _ in 0..<5 where last.frame.maxX > edge { scroller.swipeLeft() }
      XCTAssertLessThanOrEqual(last.frame.maxX, edge, path)
      XCTAssertTrue(last.isHittable, path)
      app.terminate()
    }
  }

  // At the largest text size, every name and role shows in full, and no column
  // is wider than the row shows.
  @MainActor
  func testShowsWholeNamesAndRolesAtTheLargestTextSize() throws {
    for (title, people) in [(Title.movie, Self.movie), (.show, Self.show)] {
      let app = launch(title, FixtureLaunch(textSize: Self.largest.rawValue))
      app.place(app.buttons[people[0]], atY: app.frame.midY)
      let window = app.windows.firstMatch.frame
      for person in people {
        let link = app.buttons[person]
        XCTAssertLessThanOrEqual(link.frame.width, window.width - 32, person)
        let words = person.split(separator: ", ", maxSplits: 1).map(String.init)
        for (text, weight) in zip(words, [UIFont.Weight.semibold, .regular]) {
          link.staticTexts[text].expectWhole(.footnote, weight: weight, at: Self.largest)
        }
      }
      try app.performShellAudit()
      app.terminate()
    }
  }

  // Someone without a photo keeps their initial, which everyone else's loaded
  // photo replaces.
  @MainActor
  func testShowsAnInitialOnlyWithoutAPhoto() throws {
    let app = launch(.movie, FixtureLaunch(posters: .solid))
    app.place(app.buttons[Self.movie[0]], atY: app.frame.midY)
    XCTAssertTrue(app.buttons[Self.movie[0]].staticTexts["I"].waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Theo Marsh, Jonas Vale"].staticTexts["T"].exists)
  }

  // A title that credits nobody, and a page from a server that sends no
  // people, go from Where to watch to Start a conversation, with the same
  // space between as between other sections.
  @MainActor
  func testShowsNoSectionWithoutPeople() throws {
    let older = try FixtureLaunch.directoryWithoutCredits()
    addTeardownBlock { try FileManager.default.removeItem(at: older) }
    var app = launch(.movie, FixtureLaunch(fixtures: older))
    let start = app.buttons["Start a conversation"]
    app.scrollTo(start)
    XCTAssertFalse(app.staticTexts["Cast and crew"].exists)
    // The last service ends Where to watch, in the middle of its 32-point logo.
    let service = app.staticTexts["Netflix"].frame
    XCTAssertEqual(start.frame.minY - (service.midY + 16), 28, accuracy: 1)
    app.terminate()

    app = launch(.uncredited, FixtureLaunch())
    app.scrollTo(app.buttons["Start a conversation"])
    XCTAssertFalse(app.staticTexts["Cast and crew"].exists)
    XCTAssertTrue(credited(in: app).isEmpty)
  }

  // A photo's width at the default text size.
  private static let photo: CGFloat = 68

  // The buttons that open people's pages, in the row's order.
  @MainActor
  private func credited(in app: XCUIApplication) -> [XCUIElement] {
    app.scrollViews.scrollViews.buttons.allElementsBoundByIndex
  }

  @MainActor
  private func launch(_ title: Title, _ fixtures: FixtureLaunch) -> XCUIApplication {
    var fixtures = fixtures
    fixtures.overrides = [title.fixture]
    fixtures.link = "screenr-dev://\(title.rawValue)"
    let app = XCUIApplication()
    app.launch(with: fixtures)
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
    return app
  }
}
