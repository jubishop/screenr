import XCTest

// Who reacted, on the one line beneath an entry's or reply's open reactions and
// in the sheet it opens: a few people, one with a very long name, and a crowd in
// Circle, against the fixture feed `screen/feed/posts`, and the emoji look on a
// profile and a title page. The package tests cover the order and which names
// fit.
final class WhoReactedTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // The open reactions are as tall for one person or 24 as for two, so opening
  // them moves the feed by the same amount, once. The line opens everyone, in
  // the same order, without moving the feed.
  @MainActor
  func testNamesFewOrManyInCircle() throws {
    let app = launch()
    let review = app.entry(PostFixture.review)
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    let two = open("React, 2, Love", in: review, of: app)
    XCTAssertEqual(two.line.label, "Erin Walsh, Love. Ben Ortiz, Haha. \(Self.opens)")
    try app.performShellAudit()

    app.launch()
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    let one = open("React, 1, Care", in: app.entry(PostFixture.reviewWithoutPoster), of: app)
    XCTAssertEqual(
      one.line.label,
      "Bartholomew Featherstonehaugh-Winterbottom, Care. \(Self.opens)"
    )
    XCTAssertEqual(one.strip.frame.height, two.height, accuracy: 0.5)
    // Larger text cuts a name this long off, and the sheet shows all of it.
    try app.performShellAudit { issue in
      issue.auditType == .textClipped
        && issue.element?.label == "Bartholomew Featherstonehaugh-Winterbottom"
    }

    app.launch()
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    let crowd = open("React, 24, yours Haha", in: app.entry(PostFixture.rating), of: app)
    XCTAssertTrue(
      crowd.line.label.hasPrefix("You, Haha. Priya, Haha. Kai, Haha. "),
      crowd.line.label
    )
    XCTAssertTrue(crowd.line.label.hasSuffix(" more. \(Self.opens)"), crowd.line.label)
    XCTAssertEqual(crowd.strip.frame.height, two.height, accuracy: 0.5)
    try app.performShellAudit()

    app.scrollTo(crowd.line)
    let place = crowd.strip.frame
    crowd.line.tap()
    let sheet = app.navigationBars["24 reactions"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 5))
    let rows = app.collectionViews.buttons.allElementsBoundByIndex.map(\.label)
    XCTAssertEqual(
      Array(rows.prefix(3)),
      ["You, @alice, Haha", "Priya, @priya, Haha", "Kai, @kai, Haha"]
    )
    close(sheet, of: app)
    XCTAssertEqual(crowd.strip.frame, place)

    crowd.line.tap()
    try auditAtFullHeight(sheet, of: app)
  }

  // A person in the sheet opens their profile, on the tab beneath it.
  @MainActor
  func testOpensAProfileFromTheSheet() throws {
    let app = launch()
    let review = app.entry(PostFixture.review)
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    open("React, 2, Love", in: review, of: app).line.tap()
    let sheet = app.navigationBars["2 reactions"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 5))
    app.buttons["Ben Ortiz, @ben, Haha"].tap()
    XCTAssertTrue(app.navigationBars["Ben Ortiz"].waitForExistence(timeout: 10))
    XCTAssertFalse(sheet.exists)
  }

  // Profiles and title pages name the same people beneath their own reactions,
  // for an entry and for a reply.
  @MainActor
  func testNamesPeopleOnProfilesAndTitlePages() throws {
    for (link, title) in [("people/ben", "Ben Ortiz"), ("titles/movie/101", "Night Crossing")] {
      let app = XCUIApplication()
      app.launch(with: FixtureLaunch(link: "screenr-dev://\(link)"))
      XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 10))
      let entry = app.entry(FeedFixture.benRecommend)
      let post = open("React", in: entry, of: app)
      XCTAssertEqual(post.line.label, "You, Love. Cam Rivera, Like. \(Self.opens)")
      try app.performShellAudit()

      app.scrollTo(post.line)
      post.line.tap()
      let sheet = app.navigationBars["2 reactions"]
      XCTAssertTrue(sheet.waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["Cam Rivera, @cam, Like"].exists)
      try auditAtFullHeight(sheet, of: app)
      close(sheet, of: app)

      entry.buttons["View 1 reply"].tap()
      let reply = open("React", in: app.comment("2"), of: app)
      XCTAssertEqual(reply.line.label, "You, Haha. \(Self.opens)")
      app.terminate()
    }
  }

  // At the largest text size, the line stays one line, with fewer names, or
  // only a count where not even one fits, and the sheet's names wrap.
  @MainActor
  func testNamesFewerPeopleAtTheLargestTextSize() throws {
    let app = launch(textSize: "UICTContentSizeCategoryAccessibilityXXXL")
    XCTAssertTrue(app.entry(PostFixture.review).waitForExistence(timeout: 10))
    let two = open("React, 2, Love", in: app.entry(PostFixture.review), of: app)
    XCTAssertEqual(two.line.label, "2 people reacted. \(Self.opens)")
    try app.performShellAudit()

    app.launch()
    XCTAssertTrue(app.entry(PostFixture.review).waitForExistence(timeout: 10))
    let crowd = open("React, 24, yours Haha", in: app.entry(PostFixture.rating), of: app)
    XCTAssertEqual(crowd.line.label, "You, Haha. 23 more. \(Self.opens)")
    XCTAssertEqual(crowd.lineHeight, two.lineHeight, accuracy: 0.5)

    // `CirclePostTests` audits these reactions at this size.
    crowd.line.tap()
    let sheet = app.navigationBars["24 reactions"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["You, @alice, Haha"].exists)
    try auditAtFullHeight(sheet, of: app)
  }

  private static let opens = "Show everyone who reacted"

  private struct Reactions {
    let strip: XCUIElement
    let line: XCUIElement
    // Their heights as they opened, since the elements can leave the screen.
    let height: CGFloat
    let lineHeight: CGFloat
  }

  // Opens the reactions of an entry or reply with its `icon`, and brings them to
  // the middle of the screen.
  @MainActor
  @discardableResult
  private func open(
    _ icon: String,
    in place: XCUIElement,
    of app: XCUIApplication,
    file: StaticString = #filePath,
    line: UInt = #line
  ) -> Reactions {
    let icon = place.buttons[icon]
    app.place(icon, atY: app.frame.midY)
    icon.tap()
    let strip = place.otherElements["reaction-picker"]
    XCTAssertTrue(strip.waitForExistence(timeout: 5), file: file, line: line)
    let names = strip.buttons["who-reacted"]
    XCTAssertTrue(names.exists, file: file, line: line)
    app.place(strip, atY: app.frame.midY)
    return Reactions(
      strip: strip,
      line: names,
      height: strip.frame.height,
      lineHeight: names.frame.height
    )
  }

  // Below its full height, the sheet cuts off its last row where the audit
  // can't tell.
  @MainActor
  private func auditAtFullHeight(_ sheet: XCUIElement, of app: XCUIApplication) throws {
    XCTAssertTrue(sheet.waitForExistence(timeout: 5))
    drag(sheet, to: 0.05, of: app)
    let isFull = NSPredicate { _, _ in sheet.frame.minY < app.frame.height / 4 }
    wait(for: [XCTNSPredicateExpectation(predicate: isFull, object: nil)], timeout: 5)
    try app.performShellAudit()
  }

  @MainActor
  private func close(_ sheet: XCUIElement, of app: XCUIApplication) {
    drag(sheet, to: 0.98, of: app)
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))
  }

  // Drags the sheet by its grabber, just above its title. At the largest text
  // size, holding the title can show it larger rather than move the sheet.
  @MainActor
  private func drag(_ sheet: XCUIElement, to height: CGFloat, of app: XCUIApplication) {
    sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
      .press(
        forDuration: 0.1,
        thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: height))
      )
  }

  @MainActor
  private func launch(textSize: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: ["screen/feed/posts"],
        textSize: textSize,
        posters: .white
      )
    )
    return app
  }
}
