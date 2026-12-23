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
    wait(for: [log.wrote("open-recommendations", #"{"through":"6"}"#)], timeout: 10)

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

  // The swipe and the button each dismiss at once. The first dismissal fails,
  // which keeps its card with the reason, and the read after the second brings
  // it among the past ones (screen/search/for-you-answered), with notes that
  // the member can still change.
  @MainActor
  func testDismissesAtOnceAndOpensPastOnes() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let holds = FixtureHolds()
    let update = FixtureUpdate("screen/search/for-you-answered")
    let app = launch(
      FixtureLaunch(
        overrides: ["screen/search/for-you"],
        link: Self.link,
        requestLog: log.file,
        update: update,
        outage: outage,
        holds: holds
      )
    )
    let dismissal = #"POST /api/screenr/dismiss-recommendation {"id":"6"}"#
    let fire = app.buttons(starting: "Signal Fire,")
    let dismiss = app.buttons["Dismiss, Signal Fire"]
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    app.scrollTo(fire)
    holds.hold("/api/screenr/dismiss-recommendation")
    fire.swipeLeft()
    let swiped = app.buttons["Dismiss"]
    XCTAssertTrue(swiped.waitForExistence(timeout: 10))
    swiped.tap()
    wait(for: [log.logged(dismissal)], timeout: 10)
    app.scrollTo(dismiss)
    XCTAssertFalse(dismiss.isEnabled)

    // The outage fails the dismissal and hides the list. By the second read
    // after it, the dismissal has failed too.
    outage.begin()
    holds.release("/api/screenr/dismiss-recommendation")
    let reads = try log.screenPaths().count
    wait(for: [log.screenReads(atLeast: reads + 2)], timeout: 15)
    let retry = app.buttons["Try again"]
    XCTAssertTrue(retry.waitForExistence(timeout: 10))
    outage.end()
    XCTAssertTrue(retry.waitForNonExistence(timeout: 10))
    let failure = app.staticTexts[
      "Screenr is temporarily unavailable. Please try again in a moment."
    ]
    app.scrollTo(failure)
    XCTAssertTrue(fire.exists)

    app.scrollTo(dismiss)
    dismiss.tap()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
    update.send()
    XCTAssertTrue(fire.waitForNonExistence(timeout: 10))
    XCTAssertEqual(try log.loggedLines().count { $0 == dismissal }, 2)

    let past = app.buttons["Past recommendations (3)"]
    app.scrollTo(past)
    past.tap()
    wait(for: [log.read("/search?finished=hidden&past=20")], timeout: 10)
    app.scrollTo(fire)
    expect(fire, toRead: ["Dismissed Oct 13, 2026"])
    let orchard = app.buttons(starting: "The Quiet Orchard,")
    app.scrollTo(orchard)
    expect(
      orchard,
      toRead: [
        "✓ Want to watch", "Dismissed Oct 13, 2026", "Your note: Not in the mood for spooky.",
      ]
    )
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

  // The tabs share one row at every text size. At the default size they all
  // fit, even in a list on the narrowest iPhone, whose rows are 343 points
  // wide. At larger ones the row scrolls sideways, and shows the chosen tab
  // whole after a link opens it and after a tap.
  @MainActor
  func testKeepsTheTabsOnOneRowAtEveryTextSize() throws {
    for size in [nil, "UICTContentSizeCategoryXXL", "UICTContentSizeCategoryAccessibilityXXXL"] {
      let app = launch(
        FixtureLaunch(overrides: ["screen/search/for-you"], link: Self.link, textSize: size)
      )
      let context = size ?? "the default text size"
      let tabs = ["Suggestions", "Friends recommend", "For you (3)"].map { app.findList($0) }
      XCTAssertTrue(tabs[2].waitForExistence(timeout: 10), context)
      XCTAssertTrue(tabs[2].isOn, context)
      expectWhole(tabs[2], in: app, context)

      for (tab, next) in zip(tabs, tabs.dropFirst()) {
        XCTAssertEqual(tab.frame.midY, next.frame.midY, accuracy: 1, context)
        XCTAssertLessThan(tab.frame.maxX, next.frame.minX, context)
      }
      if size == nil {
        for tab in tabs { expectWhole(tab, in: app, context) }
        XCTAssertLessThanOrEqual(tabs[2].frame.maxX - tabs[0].frame.minX, 343)
      }
      if size == "UICTContentSizeCategoryAccessibilityXXXL" {
        // Friends recommend is wider than an iPhone's row, so it wraps there,
        // and fits an iPad's wider one on one line. At this size the audit
        // passes a name that is cut short instead.
        if XCUIApplication.isIPadSimulator {
          XCTAssertEqual(tabs[1].frame.height, tabs[0].frame.height, accuracy: 1)
        } else {
          XCTAssertGreaterThan(tabs[1].frame.height, tabs[0].frame.height * 1.5)
        }
      }

      // The search field's keyboard covers the row at the largest size.
      app.buttons["Close"].tap()
      app.scrollTo(tabs[2])
      let row = app.scrollViews.containing(.switch, identifier: "Suggestions").firstMatch
      let screen = app.windows.firstMatch.frame
      for tab in [tabs[0], tabs[2], tabs[1]] {
        for _ in 0..<5 where !(screen.minX..<screen.maxX).contains(tab.frame.midX) {
          if tab.frame.midX < screen.minX {
            row.swipeRight(velocity: .slow)
          } else {
            row.swipeLeft(velocity: .slow)
          }
        }
        tab.tap()
        XCTAssertTrue(waitUntil { tab.isOn }, context)
        XCTAssertEqual(tabs.filter(\.isOn).count, 1, context)
        expectWhole(tab, in: app, context)
      }
      // The audit can scroll the list, so it goes last.
      try app.performShellAudit()
    }
  }

  @MainActor
  private func launch(_ fixtures: FixtureLaunch) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(with: fixtures)
    XCTAssertTrue(app.navigationBars["Find a title"].waitForExistence(timeout: 10))
    return app
  }

  // Expects a tab to come to rest between the screen's edges.
  @MainActor
  private func expectWhole(
    _ tab: XCUIElement,
    in app: XCUIApplication,
    _ context: String,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let screen = app.windows.firstMatch.frame
    XCTAssertTrue(
      waitUntil { tab.frame.minX >= screen.minX && tab.frame.maxX <= screen.maxX },
      "\(tab) is at \(tab.frame) at \(context)",
      file: file,
      line: line
    )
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
