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

    app.openCardMenu("Winter Garden")
    app.menuItem("Add a note").tap()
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
    let noted = "Your note: Saving this for the holidays."
    XCTAssertTrue(waitUntil { garden.exists && garden.label.contains(noted) })
    app.scrollTo(garden)
    expect(garden, toRead: ["New", noted])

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

    app.openCardMenu("The Quiet Orchard")
    app.menuItem("Edit note").tap()
    let remove = app.buttons["Remove note"]
    XCTAssertTrue(remove.waitForExistence(timeout: 10))
    remove.tap()
    XCTAssertTrue(
      app.staticTexts["Remove your note? Its text will be erased."].waitForExistence(timeout: 10)
    )
    app.confirmationButton("Remove").tap()
    wait(for: [log.wrote("recommendation-note", #"{"id":"1","note":null}"#)], timeout: 10)
  }

  // A waiting card's status and Dismiss share a line, and its menu, level with
  // the title's name, offers the rest, showing the member's choices, without
  // opening the title. A top 10 title's Recommend asks first, beside the menu,
  // and a saved review opens as it is.
  @MainActor
  func testOffersAWaitingTitlesActionsInAMenu() throws {
    let log = RequestLog.temporary()
    let app = launch(
      FixtureLaunch(overrides: ["screen/search/for-you"], link: Self.link, requestLog: log.file)
    )
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    let find = app.navigationBars["Find a title"]
    for (name, status) in [
      ("The Long Winter", "Watching"), ("Night Crossing", "Want to watch"),
      ("Winter Garden", "Want to watch"), ("Signal Fire", "Want to watch"),
    ] {
      let dismiss = app.buttons["Dismiss, \(name)"]
      app.scrollTo(dismiss)
      let answer = app.buttons["\(status), \(name)"].frame
      XCTAssertEqual(answer.midY, dismiss.frame.midY, accuracy: 1, name)
      XCTAssertLessThan(answer.maxX, dismiss.frame.minX, name)
    }

    app.openCardMenu("Winter Garden")
    XCTAssertEqual(app.cardMenuLabels(), ["Recommend", "Rate or review", "Add a note", "Share"])
    XCTAssertFalse(app.menuItem("Recommend").isSelected)
    app.menuItem("Recommend").tap()
    wait(
      for: [
        log.wrote("activity", #"{"field":"recommended","title":"movie:105","value":true}"#)
      ],
      timeout: 10
    )
    XCTAssertTrue(app.buttons(starting: "Winter Garden,").exists)
    XCTAssertTrue(find.exists)

    // Back up from the list's end, where it has dropped this card.
    let last = app.buttons["Dismiss, Signal Fire"]
    app.scrollTo(last)
    app.swipeToEnd(showing: last)
    let asked = app.openCardMenu("Night Crossing")
    XCTAssertTrue(app.menuItem("Recommended").isSelected)
    app.menuItem("Recommended").tap()
    XCTAssertTrue(
      app.staticTexts[
        "Remove your recommendation? Night Crossing also leaves your top 10 at #1."
      ]
      .waitForExistence(timeout: 10)
    )
    app.expectDialog(beside: asked)
    app.buttons["Remove recommendation"].tap()
    wait(
      for: [
        log.wrote("activity", #"{"field":"recommended","title":"movie:101","value":false}"#)
      ],
      timeout: 10
    )

    app.openCardMenu("The Long Winter")
    XCTAssertEqual(app.cardMenuLabels(), ["Recommend", "Edit your review", "Edit note", "Share"])
    app.menuItem("Edit your review").tap()
    expectReview("Ben Ortiz was right: the snow is a character.", spoiler: true, in: app)
    try app.performScreenrAudit()
    app.buttons["5 stars"].tap()
    app.buttons["Save review"].tap()
    // The mention came with the saved review.
    let review =
      #"{"body":"Ben Ortiz was right: the snow is a character.","mentions":[{"length":9,"start":0,"type":"member","userId":"user-ben"}],"rating":5,"spoiler":true,"title":"tv:202"}"#
    wait(for: [log.wrote("review", review)], timeout: 10)
    XCTAssertTrue(app.navigationBars["Edit your review"].waitForNonExistence(timeout: 10))

    // The audit goes last, since it closes the menu.
    app.openCardMenu("The Long Winter")
    try app.performShellAudit()
    XCTAssertFalse(try log.screenPaths().contains { $0.hasPrefix("/titles/") })
  }

  // A past card has the same menu, and no other button.
  @MainActor
  func testOffersAPastTitlesActionsInAMenu() throws {
    let log = RequestLog.temporary()
    let app = launch(
      FixtureLaunch(
        overrides: ["screen/search/for-you-past"],
        link: Self.link,
        requestLog: log.file
      )
    )
    let past = app.buttons["Past recommendations (2)"]
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    app.scrollTo(past)
    past.tap()

    let meridian = app.buttons(starting: "Glass Meridian,")
    app.openCardMenu("Glass Meridian")
    XCTAssertEqual(app.cardMenuLabels(), ["Recommended", "Rate or review", "Add a note", "Share"])
    XCTAssertTrue(app.menuItem("Recommended").isSelected)
    app.menuItem("Recommended").tap()
    wait(
      for: [
        log.wrote("activity", #"{"field":"recommended","title":"movie:104","value":false}"#)
      ],
      timeout: 10
    )
    XCTAssertTrue(meridian.exists)

    app.openCardMenu("The Quiet Orchard")
    XCTAssertEqual(app.cardMenuLabels(), ["Recommend", "Edit your review", "Edit note", "Share"])
    app.menuItem("Edit your review").tap()
    expectReview("One for Ben Ortiz, not for me.", spoiler: false, in: app)
    app.buttons["Close"].firstMatch.tap()
    XCTAssertTrue(app.navigationBars["Edit your review"].waitForNonExistence(timeout: 10))

    let own = NSPredicate(format: "label ENDSWITH ', Glass Meridian'")
    XCTAssertEqual(
      app.buttons.matching(own).allElementsBoundByIndex.map(\.label),
      ["More actions, Glass Meridian"]
    )
    XCTAssertTrue(app.navigationBars["Find a title"].exists)
    app.openCardMenu("Glass Meridian")
    app.menuItem("Share").tap()
    XCTAssertTrue(app.cells["Screenr Dev"].waitForExistence(timeout: 20))
    XCTAssertFalse(try log.screenPaths().contains { $0.hasPrefix("/titles/") })
  }

  // At the largest text size, ⋯ is beside the poster, clear of the name below.
  @MainActor
  func testKeepsTheMenuClearOfTheNameAtTheLargestTextSize() throws {
    let app = launch(
      FixtureLaunch(
        overrides: ["screen/search/for-you"],
        link: Self.link,
        textSize: "UICTContentSizeCategoryAccessibilityXXXL"
      )
    )
    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    app.buttons["Close"].tap()
    let menu = app.buttons["More actions, The Long Winter"]
    app.scrollTo(menu)
    // A 44-point side can read as 43.99999999999994, depending on where the
    // card has scrolled to.
    XCTAssertGreaterThan(menu.frame.width, 43.5)
    XCTAssertGreaterThan(menu.frame.height, 43.5)
    app.openCardMenu("The Long Winter")
    XCTAssertEqual(app.cardMenuLabels(), ["Recommend", "Edit your review", "Edit note", "Share"])
    try app.performShellAudit()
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
        // Friends recommend is wider than the row, so it wraps. At this size
        // the audit passes a name that is cut short instead.
        XCTAssertGreaterThan(tabs[1].frame.height, tabs[0].frame.height * 1.5)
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

  // Expects the review form to open from the saved review.
  @MainActor
  private func expectReview(
    _ text: String,
    spoiler: Bool,
    in app: XCUIApplication,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let field = app.textFields["review-text"]
    XCTAssertTrue(field.waitForExistence(timeout: 10), file: file, line: line)
    XCTAssertTrue(app.navigationBars["Edit your review"].exists, file: file, line: line)
    XCTAssertEqual(field.value as? String, text, file: file, line: line)
    XCTAssertEqual(app.switches["Contains spoilers"].isOn, spoiler, file: file, line: line)
    XCTAssertTrue(app.buttons["Clear rating"].exists, file: file, line: line)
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

extension XCUIApplication {
  // Opens a For you card's ⋯ menu, scrolling its button into view first if
  // needed, and returns the button's frame.
  @MainActor
  @discardableResult
  fileprivate func openCardMenu(
    _ name: String,
    file: StaticString = #filePath,
    line: UInt = #line
  ) -> CGRect {
    let menu = buttons["More actions, \(name)"]
    scrollTo(menu, file: file, line: line)
    let frame = menu.frame
    menu.tap()
    XCTAssertTrue(menuItem("Share").waitForExistence(timeout: 10), file: file, line: line)
    return frame
  }

  // The open menu's items, from the top. The list behind it is a collection
  // view too, but only the menu's has Share.
  @MainActor
  fileprivate func cardMenuLabels() -> [String] {
    collectionViews.containing(.button, identifier: "Share").cells.buttons
      .allElementsBoundByIndex.map(\.label)
  }
}
