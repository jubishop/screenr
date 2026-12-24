import UIKit
import XCTest

// The layout of a title page's header against the fixture API: the watch
// status beside the poster, the tiles and their stacked form, the friend to
// watch with, a failed change's message, the TMDB user score and Rotten
// Tomatoes link, and the synopsis with its More. `TitleTests` and `PickTests`
// cover what the controls do.
final class TitleHeaderTests: XCTestCase {
  private static let largest = "UICTContentSizeCategoryAccessibilityXXXL"

  override func setUp() {
    continueAfterFailure = false
  }

  // The three tiles share one row with every label whole at the default text
  // size, and at xxLarge where the window is wide enough, for a title with
  // nothing chosen and one with everything chosen.
  @MainActor
  func testGroupsTheActionsByUse() throws {
    let large = "UICTContentSizeCategoryXXL"
    let nothing = (
      path: "titles/movie/105", status: "Watch",
      tiles: [
        ("Recommend to friends", "Recommend"), ("Rate or review", "Rate or review"),
        ("Add to top 10", "Top 10"),
      ],
      synopsis: "A botanist tends a greenhouse through the polar night."
    )
    // Alice finished, reviewed, and recommends Paper Lanterns, at #2.
    let everything = (
      path: "titles/movie/102", status: "Finished",
      tiles: [
        ("Recommended", "Recommended"), ("Edit review", "Edit review"),
        ("#2 in top 10", "#2 in top 10"),
      ],
      synopsis: "A festival of lights brings a scattered family home."
    )
    for (title, textSize, appearance) in [
      (nothing, nil, FixtureLaunch.Appearance.light), (nothing, large, .dark),
      (everything, nil, .dark), (everything, large, .light),
    ] {
      let context = "\(title.path) at \(textSize ?? "the default text size")"
      let app = launch(at: title.path, textSize: textSize, appearance: appearance)
      let tiles = title.tiles.map { app.buttons[$0.0] }
      for (tile, (_, label)) in zip(tiles, title.tiles) {
        XCTAssertTrue(tile.exists, context)
        XCTAssertEqual(tile.staticTexts.firstMatch.label, label, context)
      }
      let misreports = expectTiles(tiles, textSize: textSize, context)

      // The status sits beside the poster, which grows with the text, apart
      // from the tiles, which leave the friend to watch with a row as wide as
      // theirs.
      let status = app.buttons["watch-status"]
      XCTAssertEqual(status.label, title.status, context)
      expectPoster(from: tiles[0].frame.minX, to: status, textSize: textSize, context)
      XCTAssertLessThan(status.frame.maxY, tiles[0].frame.minY, context)
      let pick = app.buttons["pick"]
      XCTAssertGreaterThan(pick.frame.minY, tiles[0].frame.maxY, context)
      XCTAssertEqual(pick.frame.minX, tiles[0].frame.minX, accuracy: 1, context)
      XCTAssertEqual(pick.frame.maxX, tiles[2].frame.maxX, accuracy: 1, context)

      // The synopsis follows, whole, so without More.
      let synopsis = app.staticTexts["synopsis"]
      XCTAssertEqual(synopsis.label, title.synopsis, context)
      XCTAssertGreaterThan(synopsis.frame.minY, pick.frame.maxY, context)
      // Neither title has a score or a Rotten Tomatoes page, which leaves no
      // gap where they would be.
      XCTAssertLessThan(synopsis.frame.minY, pick.frame.maxY + 16, context)
      XCTAssertLessThan(
        synopsis.frame.maxY,
        app.staticTexts["Where to watch"].frame.minY,
        context
      )
      XCTAssertFalse(app.buttons["More"].exists, context)
      try app.performShellAudit(unplacedClips: misreports)
      app.terminate()
    }
  }

  // Where a label doesn't fit a third of the line, the tiles stack: from
  // xxxLarge, where withdrawing a top 10 title's Recommend still asks at its
  // tile, to the largest text size.
  @MainActor
  func testStacksTheTilesWhereALabelDoesNotFit() throws {
    let names = ["Recommended", "Edit review", "#2 in top 10"]
    var app = launch(at: "titles/movie/102", textSize: Self.largest)
    var tiles = names.map { app.buttons[$0] }
    app.place(tiles[1], atY: app.frame.midY)
    let misreports = expectTiles(tiles, textSize: Self.largest, "the largest text size")
    XCTAssertGreaterThan(tiles[0].frame.minY, app.buttons["watch-status"].frame.maxY)
    try app.performShellAudit(unplacedClips: misreports)
    app.terminate()

    let xxxLarge = UIContentSizeCategory.extraExtraExtraLarge
    app = launch(at: "titles/movie/102", textSize: xxxLarge.rawValue)
    tiles = names.map { app.buttons[$0] }
    expectTiles(tiles, textSize: xxxLarge.rawValue, "xxxLarge")
    // The poster leaves the status room for its one word on one line.
    let status = app.buttons["watch-status"]
    XCTAssertEqual(status.label, "Finished")
    let line = UIFont.preferredFont(
      forTextStyle: .subheadline,
      compatibleWith: UITraitCollection(preferredContentSizeCategory: xxxLarge)
    )
    XCTAssertLessThan(status.labelFrame.height, line.lineHeight * 1.5)
    expectPoster(from: tiles[0].frame.minX, to: status, textSize: xxxLarge.rawValue, "xxxLarge")
    let asked = tiles[0].frame
    tiles[0].tap()
    XCTAssertTrue(
      app.staticTexts["Remove your recommendation? Paper Lanterns also leaves your top 10 at #2."]
        .waitForExistence(timeout: 5)
    )
    app.expectDialog(beside: asked)
  }

  // A failed change's message shows beneath the actions. At the largest text
  // size, that is past the screen's end from the status button above them, so
  // the page scrolls to it, each time a change fails. Where the message
  // already shows, the page stays where it is.
  @MainActor
  func testScrollsToAFailedChangesMessage() throws {
    for (textSize, attempts) in [(nil, 1), (Self.largest, 2)] {
      let context = textSize ?? "the default text size"
      let write = "/api/screenr/watch-status"
      let outage = FixtureOutage()
      let holds = FixtureHolds()
      let app = launch(at: "titles/movie/105", textSize: textSize, outage: outage, holds: holds)
      let status = app.buttons["watch-status"]
      let failure = app.staticTexts[
        "Screenr is temporarily unavailable. Please try again in a moment."
      ]
      let failedRead = app.staticTexts["Screenr didn't load"]
      let choice = app.buttons["status-want_to_watch"]
      for attempt in 1...attempts {
        if textSize != nil {
          // Mid-screen, clear of the bars: below it at first, and above it
          // once the page has scrolled to the message.
          app.scrollTo(status)
          app.drag(status, toY: app.frame.midY)
        }
        let place = status.frame
        // The write waits for the outage, so no failed read hides the page
        // while the sheet is open.
        holds.hold(write)
        status.tap()
        XCTAssertTrue(choice.waitForExistence(timeout: 5), context)
        choice.tap()
        XCTAssertTrue(choice.waitForNonExistence(timeout: 5), context)
        outage.begin()
        holds.release(write)
        XCTAssertTrue(failedRead.waitForExistence(timeout: 15), context)
        outage.end()
        XCTAssertTrue(failedRead.waitForNonExistence(timeout: 10), context)

        XCTAssertTrue(failure.waitForExistence(timeout: 5), context)
        XCTAssertGreaterThan(failure.frame.minY, app.buttons["pick"].frame.maxY, context)
        // Whole between the bars, though it can end right where the lower starts.
        let top = app.navigationBars.firstMatch.frame.maxY
        let bottom = try XCTUnwrap(app.tabBarTop)
        XCTAssertGreaterThanOrEqual(failure.frame.minY, top - 1, "try \(attempt) at \(context)")
        XCTAssertLessThanOrEqual(failure.frame.maxY, bottom + 1, "try \(attempt) at \(context)")
        if textSize == nil {
          XCTAssertEqual(status.frame.minY, place.minY, accuracy: 1, context)
        }
      }
      app.terminate()
    }
  }

  // The score and the link share a line between the actions and the synopsis,
  // as near to both as the text alone would be, at the default text size and
  // at xxLarge. At the largest, the link goes beneath the score.
  @MainActor
  func testShowsTheScoreAndLinkAboveTheSynopsis() throws {
    for (textSize, appearance) in [
      (nil, FixtureLaunch.Appearance.dark), ("UICTContentSizeCategoryXXL", .light),
      (Self.largest, .light),
    ] {
      let context = textSize ?? "the default text size"
      let app = launch(
        at: "titles/movie/103",
        override: "screen/title/long-synopsis",
        textSize: textSize,
        appearance: appearance
      )
      let score = app.staticTexts["73%"]
      let link = app.links["Rotten Tomatoes"]
      XCTAssertTrue(app.images["TMDB"].exists, context)
      if textSize == Self.largest {
        app.place(link, atY: app.frame.midY)
        // A window wider than an iPhone's can fit both on one line.
        if !app.isWiderThanAnIPhone {
          XCTAssertGreaterThan(link.frame.midY, score.frame.maxY, context)
        }
      } else {
        XCTAssertGreaterThan(link.frame.minX, score.frame.maxX, context)
        XCTAssertEqual(link.frame.midY, score.frame.midY, accuracy: 1, context)
        XCTAssertLessThan(score.frame.minY, app.buttons["pick"].frame.maxY + 16, context)
        XCTAssertLessThan(
          app.staticTexts["synopsis"].frame.minY,
          score.frame.maxY + 16,
          context
        )
      }
      XCTAssertGreaterThan(score.frame.minY, app.buttons["pick"].frame.maxY, context)
      XCTAssertGreaterThan(app.staticTexts["synopsis"].frame.minY, link.frame.midY, context)
      XCTAssertGreaterThan(link.frame.height, 43.5, context)
      XCTAssertLessThanOrEqual(link.frame.maxX, app.windows.firstMatch.frame.maxX, context)
      try app.performShellAudit()
      app.terminate()
    }
  }

  // A long synopsis stops after three lines. More shows the rest in place,
  // which stays through later reads, a failed one included. VoiceOver has the
  // whole text either way.
  @MainActor
  func testShowsTheRestOfALongSynopsisWithMore() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let app = launch(
      at: "titles/movie/103",
      override: "screen/title/long-synopsis",
      log: log,
      outage: outage
    )
    let synopsis = app.staticTexts["synopsis"]
    XCTAssertTrue(synopsis.label.hasSuffix("the winter the river froze."), synopsis.label)
    let more = app.buttons["More"]
    XCTAssertTrue(more.exists)
    XCTAssertGreaterThan(more.frame.minX, synopsis.frame.midX)
    try app.performShellAudit()

    let cut = synopsis.frame
    more.tap()
    XCTAssertTrue(more.waitForNonExistence(timeout: 5))
    XCTAssertEqual(synopsis.frame.minY, cut.minY, accuracy: 1)
    expectWhole(synopsis, at: .large)

    outage.begin()
    var reads = try log.screenPaths().count
    wait(for: [log.screenReads(atLeast: reads + 2)], timeout: 15)
    let failure = app.staticTexts["Screenr didn't load"]
    XCTAssertTrue(failure.exists)
    outage.end()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
    reads = try log.screenPaths().count
    wait(for: [log.screenReads(atLeast: reads + 1)], timeout: 15)
    XCTAssertFalse(more.exists)
    expectWhole(synopsis, at: .large)
  }

  // At the largest text size, More goes beneath the words, and still shows
  // them all. The audit scrolls the page, so it comes last, in a launch of its
  // own.
  @MainActor
  func testShowsMoreBeneathTheSynopsisAtTheLargestTextSize() throws {
    var app = launch(
      at: "titles/movie/103",
      override: "screen/title/long-synopsis",
      textSize: Self.largest
    )
    var more = app.buttons["More"]
    app.place(more, atY: app.frame.midY)
    let synopsis = app.staticTexts["synopsis"]
    XCTAssertGreaterThan(more.frame.midY, synopsis.frame.maxY)
    more.tap()
    XCTAssertTrue(more.waitForNonExistence(timeout: 5))
    expectWhole(synopsis, at: .accessibilityExtraExtraExtraLarge)
    app.terminate()

    app = launch(
      at: "titles/movie/103",
      override: "screen/title/long-synopsis",
      textSize: Self.largest
    )
    more = app.buttons["More"]
    app.place(more, atY: app.frame.midY)
    try app.performShellAudit()
  }

  // The poster fills the space from the page's leading edge to the 16 points
  // before the status, and grows by the text size's own factor.
  @MainActor
  private func expectPoster(
    from edge: CGFloat,
    to status: XCUIElement,
    textSize: String?,
    _ context: String,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let category = textSize.map { UIContentSizeCategory(rawValue: $0) } ?? .large
    let width = UIFontMetrics(forTextStyle: .body)
      .scaledValue(
        for: 110,
        compatibleWith: UITraitCollection(preferredContentSizeCategory: category)
      )
    XCTAssertEqual(
      status.frame.minX - 16 - edge,
      width,
      accuracy: 1,
      context,
      file: file,
      line: line
    )
  }

  // An opened synopsis is as tall as all its words are at its width, so no
  // line limit cuts it. The audit, which passes over the synopsis, wouldn't
  // notice one.
  @MainActor
  private func expectWhole(
    _ synopsis: XCUIElement,
    at textSize: UIContentSizeCategory,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let font = UIFont.preferredFont(
      forTextStyle: .body,
      compatibleWith: UITraitCollection(preferredContentSizeCategory: textSize)
    )
    let words = NSAttributedString(string: synopsis.label, attributes: [.font: font])
      .boundingRect(
        with: CGSize(width: synopsis.frame.width, height: .greatestFiniteMagnitude),
        options: .usesLineFragmentOrigin,
        context: nil
      )
    XCTAssertEqual(synopsis.frame.height, words.height, accuracy: 2, file: file, line: line)
  }

  @MainActor
  private func launch(
    at path: String,
    override: String? = nil,
    textSize: String? = nil,
    appearance: FixtureLaunch.Appearance? = nil,
    log: RequestLog? = nil,
    outage: FixtureOutage? = nil,
    holds: FixtureHolds? = nil
  ) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: override.map { [$0] } ?? [],
        link: "screenr-dev://\(path)",
        requestLog: log?.file,
        textSize: textSize,
        appearance: appearance,
        outage: outage,
        holds: holds
      )
    )
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
    return app
  }
}
