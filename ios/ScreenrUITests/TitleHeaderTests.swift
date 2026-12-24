import Foundation
import XCTest

// The layout of a title page's header against the fixture API: the watch
// status beside the poster, the tiles and their stacked form, the friend to
// watch with, the TMDB user score and Rotten Tomatoes link, and the synopsis
// with its More. `TitleTests` and `PickTests` cover what the controls do.
final class TitleHeaderTests: XCTestCase {
  private static let largest = "UICTContentSizeCategoryAccessibilityXXXL"

  override func setUp() {
    continueAfterFailure = false
  }

  // The three tiles share one row with every label whole at the default text
  // size and at xxLarge, for a title with nothing chosen and one with
  // everything chosen.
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
      expectTileRow(tiles, context)

      // The status sits beside the poster, apart from the tiles, which leave
      // the friend to watch with a row as wide as theirs.
      let status = app.buttons["watch-status"]
      XCTAssertEqual(status.label, title.status, context)
      XCTAssertGreaterThan(status.frame.minX, tiles[0].frame.minX + 110, context)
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
      try app.performShellAudit()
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
    expectTileStack(tiles, "the largest text size")
    XCTAssertGreaterThan(tiles[0].frame.minY, app.buttons["watch-status"].frame.maxY)
    try app.performShellAudit()
    app.terminate()

    app = launch(at: "titles/movie/102", textSize: "UICTContentSizeCategoryXXXL")
    tiles = names.map { app.buttons[$0] }
    expectTileStack(tiles, "xxxLarge")
    let asked = tiles[0].frame
    tiles[0].tap()
    XCTAssertTrue(
      app.staticTexts["Remove your recommendation? Paper Lanterns also leaves your top 10 at #2."]
        .waitForExistence(timeout: 5)
    )
    app.expectDialog(beside: asked)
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
        // An iPad's wider window fits both on one line.
        if !XCUIApplication.isIPadSimulator {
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
    XCTAssertGreaterThan(synopsis.frame.height, cut.height * 1.2)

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
    XCTAssertGreaterThan(synopsis.frame.height, cut.height * 1.2)
  }

  // At the largest text size, More goes beneath the words. The audit scrolls
  // the page, so it comes last, in a launch of its own.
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
    let height = synopsis.frame.height
    more.tap()
    XCTAssertTrue(more.waitForNonExistence(timeout: 5))
    XCTAssertGreaterThan(synopsis.frame.height, height * 1.2)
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

  @MainActor
  private func launch(
    at path: String,
    override: String? = nil,
    textSize: String? = nil,
    appearance: FixtureLaunch.Appearance? = nil,
    log: RequestLog? = nil,
    outage: FixtureOutage? = nil
  ) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: override.map { [$0] } ?? [],
        link: "screenr-dev://\(path)",
        requestLog: log?.file,
        textSize: textSize,
        appearance: appearance,
        outage: outage
      )
    )
    XCTAssertTrue(app.buttons["watch-status"].waitForExistence(timeout: 10))
    return app
  }
}
