import XCTest

// A feed entry's own actions against the fixture API: the row's watch status,
// React, and Comment, and the ⋯ menu's Recommend, Rate or review, Share, and
// Delete. `ReportTests` covers its Report. Writes are checked in the fixture
// API's request log, which records each write's body.
final class EntryActionTests: XCTestCase {
  // Beneath an entry, the watch status, React, and Comment share one line, at
  // the largest text size too, where the status leaves out its name if it
  // doesn't fit beside them. The entry's other actions wait in its menu.
  @MainActor
  func testKeepsThreeActionsOnOneLine() throws {
    for textSize in [nil, "UICTContentSizeCategoryAccessibilityXXXL"] {
      let app = XCUIApplication()
      app.launch(with: FixtureLaunch(textSize: textSize))
      // Alice wants to watch The Quiet Orchard, whose entry has no reactions
      // to count.
      let entry = app.entry(FeedFixture.aliceOrchard)
      let comment = entry.buttons["Comment"]
      XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))
      app.place(comment, atY: app.frame.midY)
      let named = entry.buttons["Want to watch"]
      // A window wider than an iPhone's can fit the name at every size.
      if textSize == nil {
        XCTAssertTrue(named.exists)
      } else if !app.isWiderThanAnIPhone {
        XCTAssertFalse(named.exists)
      }
      let status = named.exists ? named : entry.buttons["Watch status: Want to watch"]
      XCTAssertTrue(status.images["bookmark.fill"].exists)
      XCTAssertTrue(status.images["menu-chevron"].exists)
      for button in [status, entry.buttons["React"]] {
        XCTAssertEqual(button.frame.midY, comment.frame.midY, accuracy: 1, button.label)
      }
      for moved in ["Recommend", "Rate or review", "Share"] {
        XCTAssertFalse(entry.buttons[moved].exists, moved)
      }
      try app.performShellAudit()
      app.terminate()
    }
  }

  // A full entry, the reader's own included, offers its title's watch status
  // beneath it, and Recommend and Rate or review in its menu, each showing the
  // reader's choice, and no top 10. The status opens the title page's choices,
  // which ask before a top 10 title switches to Want to watch, and Rate or
  // review opens the review form from the reader's saved review.
  @MainActor
  func testChangesAnEntrysTitle() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    // Alice recommends Night Crossing at #1, with no status or review.
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    let status = entry.buttons["Watch"]
    XCTAssertTrue(status.images["bookmark"].exists)
    XCTAssertTrue(status.images["menu-chevron"].exists)
    XCTAssertTrue(entry.buttons["React"].exists)
    XCTAssertTrue(entry.buttons["Comment"].exists)
    try app.performShellAudit()
    app.openMenu(of: entry)
    XCTAssertEqual(app.menuLabels(), ["Recommended", "Rate or review", "Share"])
    XCTAssertTrue(app.menuItem("Recommended").isSelected)
    try app.performShellAudit()
    app.closeMenu()

    status.tap()
    let watching = app.buttons["status-watching"]
    XCTAssertTrue(watching.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["status-caught_up"].exists)
    try app.performSettingsAudit()
    watching.tap()
    wait(
      for: [log.wrote("watch-status", #"{"status":"watching","title":"movie:101"}"#)],
      timeout: 10
    )

    // Want to watch withdraws the Recommend, so a top 10 title asks first.
    // Ben's entry is a Recommend, which the save reports.
    status.tap()
    app.buttons["status-want_to_watch"].tap()
    XCTAssertTrue(
      app.staticTexts[
        "Switch to Want to watch? This removes your recommendation, and Night Crossing leaves your top 10 at #1."
      ]
      .waitForExistence(timeout: 5)
    )
    app.buttons["Switch to Want to watch"].tap()
    wait(
      for: [
        log.wrote(
          "watch-status",
          #"{"status":"want_to_watch","surface":"friend_recommendation","title":"movie:101"}"#
        )
      ],
      timeout: 10
    )

    // Not interested asks the same way and reports no surface.
    status.tap()
    app.buttons["status-not_interested"].tap()
    XCTAssertTrue(
      app.staticTexts[
        "Switch to Not interested? This removes your recommendation, and Night Crossing leaves your top 10 at #1."
      ]
      .waitForExistence(timeout: 5)
    )
    app.buttons["Switch to Not interested"].tap()
    wait(
      for: [log.wrote("watch-status", #"{"status":"not_interested","title":"movie:101"}"#)],
      timeout: 10
    )

    app.openMenu(of: entry)
    app.menuItem("Rate or review").tap()
    let four = app.buttons["4 stars"]
    XCTAssertTrue(four.waitForExistence(timeout: 5))
    XCTAssertTrue(app.navigationBars["Rate or review"].exists)
    four.tap()
    try app.performScreenrAudit()
    app.buttons["Save review"].tap()
    wait(
      for: [
        log.wrote("review", #"{"body":"","rating":4,"spoiler":false,"title":"movie:101"}"#)
      ],
      timeout: 10
    )

    // Alice's own card shows her Finished status, last-finished date, and
    // review.
    let own = app.entry(FeedFixture.aliceCard)
    app.scrollTo(own)
    let finished = own.buttons["Finished"]
    XCTAssertTrue(finished.images["checkmark.circle"].exists)
    finished.tap()
    let clear = app.buttons["Clear date"]
    XCTAssertTrue(clear.waitForExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any)["Last finished"].firstMatch.exists)
    clear.tap()
    wait(for: [log.wrote("finished-date", #"{"date":null,"title":"movie:102"}"#)], timeout: 10)

    app.openMenu(of: own)
    XCTAssertEqual(app.menuLabels(), ["Recommended", "Edit your review", "Share"])
    app.menuItem("Edit your review").tap()
    let field = app.textFields["review-text"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Lovely score, slow middle.")
    let removeReview = app.buttons["Remove review"]
    let asked = removeReview.frame
    removeReview.tap()
    // The feed beneath has Remove buttons of its own, for others' comments on
    // Alice's entries.
    XCTAssertTrue(
      app.staticTexts["Remove your review? Its rating and text will be erased."]
        .waitForExistence(timeout: 5)
    )
    app.expectDialog(beside: asked)
    app.confirmationButton("Remove").tap()
    wait(for: [log.wrote("remove-review", #"{"title":"movie:102"}"#)], timeout: 10)
  }

  // A Recommend that fails says why beneath the author line, by the menu that
  // started it, so the reader sees it however long the entry's text is.
  @MainActor
  func testShowsAFailedRecommendByTheMenu() throws {
    let outage = FixtureOutage()
    let holds = FixtureHolds()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(outage: outage, holds: holds))
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))
    // Alice doesn't recommend The Quiet Orchard.
    let entry = app.entry(FeedFixture.aliceOrchard)
    // The write waits for the outage, so no failed read can hide the feed
    // while the menu is open.
    let write = "/api/screenr/activity"
    holds.hold(write)
    app.openMenu(of: entry)
    app.menuItem("Recommend").tap()
    outage.begin()
    holds.release(write)
    let failedRead = app.staticTexts["Screenr didn't load"]
    XCTAssertTrue(failedRead.waitForExistence(timeout: 15))
    outage.end()
    XCTAssertTrue(failedRead.waitForNonExistence(timeout: 10))

    let failure = entry.staticTexts[
      "Screenr is temporarily unavailable. Please try again in a moment."
    ]
    XCTAssertTrue(failure.waitForExistence(timeout: 5))
    let menu = entry.buttons["More actions"].frame
    let title = entry.buttons(starting: "The Quiet Orchard").frame
    XCTAssertGreaterThanOrEqual(failure.frame.minY, menu.midY)
    XCTAssertLessThanOrEqual(failure.frame.maxY, title.minY)
    try app.performShellAudit()
  }

  // A failed read beneath a confirmation, as during a deploy, leaves it open
  // to confirm once reads succeed again.
  @MainActor
  func testKeepsAConfirmationThroughAFailedRead() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file, outage: outage))
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    // Night Crossing is #1 in Alice's top 10, so withdrawing asks first.
    let asked = entry.buttons["More actions"].frame
    app.openMenu(of: entry)
    app.menuItem("Recommended").tap()
    let question = app.staticTexts[
      "Remove your recommendation? Night Crossing also leaves your top 10 at #1."
    ]
    XCTAssertTrue(question.waitForExistence(timeout: 5))
    app.expectDialog(beside: asked)

    // The first failed read has hidden the feed beneath behind the error by
    // the time the app polls again.
    outage.begin()
    let reads = try log.screenPaths().count
    wait(for: [log.screenReads(atLeast: reads + 2)], timeout: 15)
    let failure = app.staticTexts["Screenr didn't load"]
    XCTAssertTrue(failure.exists)
    XCTAssertTrue(question.exists)
    app.expectDialog(beside: asked)

    outage.end()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
    XCTAssertTrue(question.exists)
    app.expectDialog(beside: asked)
    app.buttons["Remove recommendation"].tap()
    wait(
      for: [
        log.wrote("activity", #"{"field":"recommended","title":"movie:101","value":false}"#)
      ],
      timeout: 10
    )
  }

  // Delete in the menu of the reader's own post asks first, beside the menu's
  // button.
  @MainActor
  func testDeletesOnesOwnPostOnceConfirmed() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    let post = app.entry(FeedFixture.alicePost)
    app.scrollTo(post)
    app.openMenu(of: post)
    XCTAssertEqual(app.menuLabels(), ["Share", "Delete"])
    let asked = post.buttons["More actions"].frame
    app.menuItem("Delete").tap()
    XCTAssertTrue(
      app.staticTexts["Delete this post? Its text will be erased."].waitForExistence(timeout: 5)
    )
    app.expectDialog(beside: asked)
    app.confirmationButton("Delete").tap()

    wait(for: [log.wrote("remove-comment", #"{"id":"\#(FeedFixture.alicePost)"}"#)], timeout: 10)
  }

  // Share in an entry's menu opens the share sheet.
  @MainActor
  func testSharesAnEntry() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch())
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    app.openMenu(of: entry)
    app.menuItem("Share").tap()
    XCTAssertTrue(app.cells["Screenr Dev"].waitForExistence(timeout: 20))
  }
}
