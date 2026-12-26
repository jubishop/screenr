import UIKit
import XCTest

// The cast and crew row on a title page against the fixture API: where it
// sits, who it shows, how it scrolls, and that names and roles show whole at
// the largest text size.
final class CreditsTests: XCTestCase {
  private static let largest = UIContentSizeCategory.accessibilityExtraExtraExtraLarge

  // Night Crossing's people, by their links' names. Theo Marsh has no photo,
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

  // Everyone the server sends is one link, in its order, in a row between the
  // trailer and Start a conversation that the screen's edge cuts partway
  // through someone's photo, and that scrolls to its last person.
  @MainActor
  func testShowsTheRowAfterTheTrailer() throws {
    for (title, people, appearance) in [
      (Title.movie, Self.movie, FixtureLaunch.Appearance.light), (.show, Self.show, .dark),
    ] {
      let path = title.rawValue
      let app = launch(title, FixtureLaunch(appearance: appearance))
      let heading = app.staticTexts["Cast and crew"]
      app.place(app.links[people[0]], atY: app.frame.midY)
      XCTAssertEqual(credited(in: app).map(\.label), people, path)
      let row = people.map { app.links[$0].frame }
      XCTAssertGreaterThan(heading.frame.minY, app.buttons["Play trailer"].frame.maxY, path)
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
        let name = app.links[people[1]].staticTexts["Katarina Wintersteiger"]
        expectWhole(name, weight: .semibold, at: .large)
        XCTAssertGreaterThan(name.frame.width, photo)
      }
      try app.performShellAudit()

      // The audit can scroll the page.
      app.scrollTo(app.links[people[0]])
      let last = app.links[try XCTUnwrap(people.last)]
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
      app.place(app.links[people[0]], atY: app.frame.midY)
      let window = app.windows.firstMatch.frame
      for person in people {
        let link = app.links[person]
        XCTAssertLessThanOrEqual(link.frame.width, window.width - 32, person)
        let words = person.split(separator: ", ", maxSplits: 1).map(String.init)
        for (text, weight) in zip(words, [UIFont.Weight.semibold, .regular]) {
          expectWhole(link.staticTexts[text], weight: weight, at: Self.largest)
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
    app.place(app.links[Self.movie[0]], atY: app.frame.midY)
    XCTAssertTrue(app.links[Self.movie[0]].staticTexts["I"].waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.links["Theo Marsh, Jonas Vale"].staticTexts["T"].exists)
  }

  // A title that credits nobody, and a page from a server that sends no
  // people, go from the trailer or Where to watch to Start a conversation,
  // with the same space between as between other sections.
  @MainActor
  func testShowsNoSectionWithoutPeople() throws {
    let older = try FixtureLaunch.directoryWithoutCredits()
    addTeardownBlock { try FileManager.default.removeItem(at: older) }
    var app = launch(.movie, FixtureLaunch(fixtures: older))
    let start = app.buttons["Start a conversation"]
    app.scrollTo(start)
    XCTAssertFalse(app.staticTexts["Cast and crew"].exists)
    XCTAssertEqual(start.frame.minY - app.buttons["Play trailer"].frame.maxY, 28, accuracy: 1)
    app.terminate()

    app = launch(.uncredited, FixtureLaunch())
    app.scrollTo(app.buttons["Start a conversation"])
    XCTAssertFalse(app.staticTexts["Cast and crew"].exists)
    XCTAssertTrue(credited(in: app).isEmpty)
  }

  // A photo's width at the default text size.
  private static let photo: CGFloat = 68

  // The links to people's pages, in the row's order.
  @MainActor
  private func credited(in app: XCUIApplication) -> [XCUIElement] {
    app.scrollViews.scrollViews.links.allElementsBoundByIndex
  }

  // A name or role is as wide as its widest word, so none breaks, and as tall
  // as all its words are at its width, so no line limit cuts it.
  @MainActor
  private func expectWhole(
    _ text: XCUIElement,
    weight: UIFont.Weight,
    at textSize: UIContentSizeCategory,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let size =
      UIFont.preferredFont(
        forTextStyle: .footnote,
        compatibleWith: UITraitCollection(preferredContentSizeCategory: textSize)
      )
      .pointSize
    let font = UIFont.systemFont(ofSize: size, weight: weight)
    let label = text.label
    // The accessibility frame rounds, so each check allows it a point.
    for word in label.split(separator: " ") {
      let width = NSAttributedString(string: String(word), attributes: [.font: font]).size().width
      XCTAssertGreaterThan(text.frame.width, width - 1, label, file: file, line: line)
    }
    let words = NSAttributedString(string: label, attributes: [.font: font])
      .boundingRect(
        with: CGSize(width: text.frame.width + 1, height: .greatestFiniteMagnitude),
        options: .usesLineFragmentOrigin,
        context: nil
      )
    XCTAssertGreaterThan(text.frame.height, words.height * 0.95, label, file: file, line: line)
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
