import Foundation
import XCTest

// Find a title's For you tab: what the member's own AI agent recommends to
// them. ScreenrKit's ForYouModelTests and FindListsTests cover its visits,
// count, filters, and failed writes.
final class ForYouTests: XCTestCase {
  private static let link = "screenr-dev://search?tab=for-you"

  override func setUp() {
    continueAfterFailure = false
  }

  // Alice's agent recommends four titles, three of them new
  // (screen/search/for-you). She answers one with a note, saves it to Want to
  // watch, and opens it, and the read after that calls none new
  // (screen/search/for-you-answered).
  @MainActor
  func testAnswersARecommendationWithANote() throws {
    let log = RequestLog.temporary()
    let update = FixtureUpdate("screen/search/for-you-answered")
    let app = launch(
      FixtureLaunch(
        overrides: ["screen/search/for-you"],
        link: Self.link,
        requestLog: log.file,
        update: update
      )
    )
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    XCTAssertTrue(app.findList("For you (3)").isOn)
    XCTAssertFalse(app.findList("Suggestions").isOn)
    wait(for: [log.logged("POST /api/screenr/open-recommendations {}")], timeout: 10)

    // A card reads its title, New, the reason, when it was added, and the
    // member's note, and names its status and actions.
    let winter = app.buttons(starting: "The Long Winter,")
    app.scrollTo(winter)
    expect(
      winter,
      toRead: [
        "TV show · 2020", "You finish slow, snowy mysteries like this one.", "Added Oct 13, 2026",
        "Your note: Two episodes in. So far, so good.",
      ]
    )
    XCTAssertFalse(winter.label.contains("New"), winter.label)
    XCTAssertTrue(app.buttons["Watching, The Long Winter"].exists)
    let garden = app.buttons(starting: "Winter Garden,")
    app.scrollTo(garden)
    expect(garden, toRead: ["New", "Quiet and strange, like Night Crossing."])

    let addNote = app.buttons["Add a note, Winter Garden"]
    app.scrollTo(addNote)
    addNote.tap()
    XCTAssertTrue(app.navigationBars["Your note"].waitForExistence(timeout: 10))
    // The note's field has the keyboard as it opens.
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Save note"].isEnabled)
    app.typeText("Saving this for the holidays.")
    try app.performShellAudit()
    app.buttons["Save note"].tap()
    let note = #"{"id":"5","note":"Saving this for the holidays."}"#
    wait(for: [log.wrote("recommendation-note", note)], timeout: 10)
    XCTAssertTrue(app.navigationBars["Your note"].waitForNonExistence(timeout: 10))

    let status = app.buttons["Want to watch, Winter Garden"]
    app.scrollTo(status)
    status.tap()
    let want = app.buttons["status-want_to_watch"]
    XCTAssertTrue(want.waitForExistence(timeout: 10))
    want.tap()
    let save = #"{"status":"want_to_watch","surface":"for_you","title":"movie:105"}"#
    wait(for: [log.wrote("watch-status", save)], timeout: 10)

    // The count clears, and what the visit found new stays marked.
    update.send()
    XCTAssertTrue(app.buttons["Edit note, Winter Garden"].waitForExistence(timeout: 10))
    app.scrollTo(garden)
    expect(garden, toRead: ["New", "Your note: Saving this for the holidays."])

    // A title page ends the visit, and with it the marks.
    garden.tap()
    XCTAssertTrue(app.navigationBars["Winter Garden"].waitForExistence(timeout: 10))
    app.navigationBars["Winter Garden"].buttons.firstMatch.tap()
    XCTAssertTrue(garden.waitForExistence(timeout: 10))
    XCTAssertFalse(garden.label.contains("New"), garden.label)
    for _ in 0..<5 where !app.findList("For you").exists { app.swipeDown() }
    XCTAssertTrue(app.findList("For you").isOn)
  }

  // A swipe asks before dismissing, as the button does, and past
  // recommendations arrive once they are open (screen/search/for-you-past),
  // with notes that the member can still change.
  @MainActor
  func testDismissesAfterAskingAndOpensPastOnes() throws {
    let log = RequestLog.temporary()
    let app = launch(
      FixtureLaunch(
        overrides: ["screen/search/for-you", "screen/search/for-you-past"],
        link: Self.link,
        requestLog: log.file
      )
    )
    let fire = app.buttons(starting: "Signal Fire,")
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    app.scrollTo(fire)
    fire.swipeLeft()
    let swiped = app.buttons["Dismiss"]
    XCTAssertTrue(swiped.waitForExistence(timeout: 10))
    swiped.tap()
    let form = app.navigationBars["Dismiss"]
    XCTAssertTrue(form.waitForExistence(timeout: 10))
    XCTAssertTrue(
      app.staticTexts["Dismissing moves it to Past recommendations."].waitForExistence(timeout: 10)
    )
    form.buttons["Cancel"].tap()
    XCTAssertTrue(form.waitForNonExistence(timeout: 10))
    XCTAssertTrue(fire.exists)
    XCTAssertFalse(try log.loggedLines().contains { $0.contains("dismiss-recommendation") })

    let dismiss = app.buttons["Dismiss, Signal Fire"]
    app.scrollTo(dismiss)
    dismiss.tap()
    XCTAssertTrue(form.waitForExistence(timeout: 10))
    try app.performShellAudit()
    app.textFields["Add a note for your agent (optional)"].tap()
    app.typeText("Too long.")
    form.buttons["Dismiss"].tap()
    wait(
      for: [
        log.logged(#"POST /api/screenr/recommendation-note {"id":"6","note":"Too long."}"#),
        log.wrote("dismiss-recommendation", #"{"id":"6"}"#),
      ],
      timeout: 10
    )
    XCTAssertTrue(form.waitForNonExistence(timeout: 10))

    let past = app.buttons["Past recommendations (2)"]
    app.scrollTo(past)
    past.tap()
    wait(for: [log.read("/search?finished=hidden&past=20")], timeout: 10)
    let orchard = app.buttons(starting: "The Quiet Orchard,")
    app.scrollTo(orchard)
    expect(orchard, toRead: ["✓ Want to watch", "Dismissed Oct 13, 2026"])
    expect(
      app.buttons(starting: "Glass Meridian,"),
      toRead: ["Withdrawn by your agent Oct 13, 2026"]
    )
    try app.performFindAudit()

    let edit = app.buttons["Edit note, The Quiet Orchard"]
    app.scrollTo(edit)
    edit.tap()
    let remove = app.buttons["Remove note"]
    XCTAssertTrue(remove.waitForExistence(timeout: 10))
    remove.tap()
    XCTAssertTrue(
      app.staticTexts["Remove your note? Its text will be erased."].waitForExistence(timeout: 10)
    )
    app.confirmationButton("Remove").tap()
    wait(for: [log.wrote("recommendation-note", #"{"id":"1","note":null}"#)], timeout: 10)
  }

  // Before any recommendation, the tab says how to set an agent up
  // (screen/search/default).
  @MainActor
  func testSetsUpAnAgent() throws {
    let app = launch(FixtureLaunch(link: Self.link))
    XCTAssertTrue(
      app.staticTexts["Recommendations from your AI agent"].waitForExistence(timeout: 10)
    )
    XCTAssertTrue(app.findList("For you").isOn)
    let copy = app.buttons["Copy prompt"]
    app.scrollTo(copy)
    XCTAssertTrue(app.staticTexts["setup-prompt"].label.contains("/docs/recommendations"))
    copy.tap()
    XCTAssertTrue(app.staticTexts["Prompt copied."].waitForExistence(timeout: 10))
    XCTAssertTrue(app.links["Read the guide"].exists)
    try app.performFindAudit()

    let settings = app.buttons["Open Settings"]
    app.scrollTo(settings)
    settings.tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
  }

  // Every tab stays on screen and whole at the largest text size. At the
  // default size they fit one line, even in a list on the narrowest iPhone,
  // whose rows are 343 points wide.
  @MainActor
  func testShowsEveryTabAtEveryTextSize() throws {
    for size in [nil, "UICTContentSizeCategoryAccessibilityXXXL"] {
      let app = launch(
        FixtureLaunch(overrides: ["screen/search/for-you"], link: Self.link, textSize: size)
      )
      let tabs = ["Suggestions", "Friends recommend", "For you (3)"].map { app.findList($0) }
      XCTAssertTrue(tabs[2].waitForExistence(timeout: 10))
      let screen = app.windows.firstMatch.frame
      for tab in tabs {
        app.scrollTo(tab)
        XCTAssertGreaterThanOrEqual(tab.frame.minX, screen.minX)
        XCTAssertLessThanOrEqual(tab.frame.maxX, screen.maxX)
      }
      if size == nil {
        XCTAssertEqual(Set(tabs.map(\.frame.minY)).count, 1)
        XCTAssertLessThanOrEqual(tabs[2].frame.maxX - tabs[0].frame.minX, 343)
      }
      tabs[1].tap()
      XCTAssertTrue(tabs[1].isOn)
      XCTAssertFalse(tabs[2].isOn)
    }
  }

  @MainActor
  private func launch(_ fixtures: FixtureLaunch) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(with: fixtures)
    XCTAssertTrue(app.navigationBars["Find a title"].waitForExistence(timeout: 10))
    return app
  }

  @MainActor
  private func expect(
    _ row: XCUIElement,
    toRead parts: [String],
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    for part in parts {
      XCTAssertTrue(row.label.contains(part), "\(row.label) lacks \(part)", file: file, line: line)
    }
  }
}
