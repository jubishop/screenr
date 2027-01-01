import XCTest

// A feed keeps the reader's place still as new entries and replies arrive, their
// own included.
final class ReadingPlaceTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // Ben posts while the reader is a little way down the feed, reading the
  // second entry. The post waits behind New activity, and showing it puts the
  // post above that entry without moving the entry, though the text size has
  // changed since the reader scrolled.
  @MainActor
  func testShowsNewActivityWithoutMovingTheReader() throws {
    let update = FixtureUpdate("screen/feed/incoming")
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(update: update))
    let reading = app.entry(FeedFixture.aliceOrchard)
    XCTAssertTrue(reading.waitForExistence(timeout: 10))
    let bar = app.navigationBars["Your circle"].frame.maxY

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    // The entry rests just below the navigation bar.
    app.drag(reading, toY: bar + 40 + reading.frame.height / 2)
    // The audit's Dynamic Type check changes the text size and back, with no
    // scroll of the reader's after it. It can move the feed itself.
    try app.performShellAudit()
    XCTAssertGreaterThanOrEqual(try newActivity.labelContrast(), 4.5)
    let place = reading.frame
    XCTAssertGreaterThan(place.minY, bar)
    newActivity.tapOnceStill()

    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5))
    XCTAssertEqual(reading.frame.minY, place.minY, accuracy: 1)
    let post = app.entry(FeedFixture.benNewPost)
    var swipes = 0
    while !(post.exists && post.isHittable) && swipes < 5 {
      app.swipeDown()
      swipes += 1
    }
    XCTAssertTrue(post.isHittable)
    XCTAssertLessThan(post.frame.maxY, reading.frame.minY)
  }

  // Ben posts while the reader rests at the top of his profile, after reading
  // down it and coming back. His post shows beneath the header, which stays
  // where it is, though his first entry was on screen too.
  @MainActor
  func testShowsNewActivityBeneathAProfilesHeader() throws {
    let update = FixtureUpdate("screen/profile/incoming")
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(link: "screenr-dev://people/ben", update: update))
    let header = app.staticTexts["@ben"]
    XCTAssertTrue(header.waitForExistence(timeout: 10))
    let first = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(first.waitForExistence(timeout: 10))
    let top = header.frame.minY
    app.readDown(from: header) {
      app.swipeDown()
      app.swipeDown()
    }

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    XCTAssertEqual(header.frame.minY, top, accuracy: 1)
    let place = first.frame
    newActivity.tapOnceStill()

    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5))
    XCTAssertEqual(header.frame.minY, top, accuracy: 1)
    XCTAssertEqual(app.entry(FeedFixture.benNewPost).frame.minY, place.minY, accuracy: 1)
  }

  // The reader's own post shows beneath the header at once, without New
  // activity, and leaves the header where it is too, here after a tap on the
  // status bar brought them back to the top.
  @MainActor
  func testShowsTheReadersOwnPostBeneathAProfilesHeader() throws {
    let fixtures = try FixtureLaunch.directoryWithOwnPost()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/profile/incoming")
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(fixtures: fixtures, link: "screenr-dev://people/ben", update: update)
    )
    let header = app.staticTexts["@ben"]
    XCTAssertTrue(header.waitForExistence(timeout: 10))
    let first = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(first.waitForExistence(timeout: 10))
    let top = header.frame.minY
    let place = first.frame
    // Unlike a swipe, this scrolls without a scroll phase.
    app.readDown(from: header) { XCUIApplication.springboard.statusBars.firstMatch.tap() }

    update.send()
    let post = app.entry(FeedFixture.benNewPost)
    XCTAssertTrue(post.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["New activity"].exists)
    XCTAssertEqual(header.frame.minY, top, accuracy: 1)
    XCTAssertEqual(post.frame.minY, place.minY, accuracy: 1)
  }

  // The reader's own post arrives while their finger rests on the feed, which
  // waits as it does for a scroll, though a finger at rest has no scroll phase.
  // The post shows once they lift it.
  @MainActor
  func testShowsTheReadersOwnPostOnceTheirFingerLifts() throws {
    let fixtures = try FixtureLaunch.directoryWithOwnPost(in: "feed/incoming")
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/feed/incoming")
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(fixtures: fixtures, update: update))
    let first = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(first.waitForExistence(timeout: 10))

    // The press outlasts the poll, every three seconds, that brings the post.
    DispatchQueue.global().asyncAfter(deadline: .now() + 1) { update.send() }
    first.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.97)).press(forDuration: 5)
    XCTAssertTrue(app.entry(FeedFixture.benNewPost).waitForExistence(timeout: 2))
  }

  // Ben posts, and replies to his first entry, while the reader has a comment
  // on that entry open. Only the feed itself has scrolled, to show the composer
  // above the keyboard. New activity leaves the composer there, with the post
  // and the reply above it.
  @MainActor
  func testKeepsAComposerStillAtNewActivity() throws {
    let fixtures = try FixtureLaunch.directoryWithShortProfile()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/profile/incoming")
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(fixtures: fixtures, link: "screenr-dev://people/ben", update: update)
    )
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    let comment = entry.buttons["Comment"]
    // A tap scrolls a hidden button into view first.
    XCTAssertTrue(comment.isHittable)
    comment.tap()
    let field = app.composerField("Add your reply")
    app.expectAboveTheKeyboard(field, entry.buttons["Post reply"])

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    let place = field.frame
    newActivity.tapOnceStill()

    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.comment("100").exists)
    XCTAssertEqual(field.frame.minY, place.minY, accuracy: 1)
    XCTAssertTrue(app.keyboards.firstMatch.exists)
  }

  // Ben comments on a movie while the reader writes about it too, with the
  // first entry showing beneath their composer. New activity leaves the
  // composer where it is, and his comment shows between the two.
  @MainActor
  func testKeepsATitlesComposerStillAtNewActivity() throws {
    let fixtures = try FixtureLaunch.directoryWithTitleActivity()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/title/incoming")
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        fixtures: fixtures,
        overrides: ["screen/title/movie"],
        link: "screenr-dev://titles/movie/101",
        update: update
      )
    )
    XCTAssertTrue(app.navigationBars["Night Crossing"].waitForExistence(timeout: 10))
    let start = app.buttons["Start a conversation"]
    app.scrollTo(start)
    start.tap()
    let field = app.composerField("Your comment")
    app.expectAboveTheKeyboard(field, app.buttons["Post comment"])
    app.drag(field, toY: app.navigationBars.firstMatch.frame.maxY + 80)
    let first = app.entry(FeedFixture.benRecommend)
    XCTAssertLessThan(first.frame.minY, app.otherElements["inputView"].frame.minY)

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    let place = field.frame
    let entryPlace = first.frame
    newActivity.tapOnceStill()

    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.frame.minY, place.minY, accuracy: 1)
    XCTAssertEqual(
      app.entry(FeedFixture.benNewPost).frame.minY,
      entryPlace.minY,
      accuracy: 20
    )
  }

  // Ben comments on a movie after a link opened the reader at its first entry,
  // with the page scrolled to its end, too short to bring the entry to the top.
  // New activity leaves the entry where it is.
  @MainActor
  func testKeepsALinkedEntryStillAtNewActivity() throws {
    let fixtures = try FixtureLaunch.directoryWithTitleActivity(linked: FeedFixture.benRecommend)
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/title/incoming")
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        fixtures: fixtures,
        overrides: ["screen/title/movie"],
        link: "screenr-dev://titles/movie/101?item=\(FeedFixture.benRecommend)",
        update: update
      )
    )
    XCTAssertTrue(app.navigationBars["Night Crossing"].waitForExistence(timeout: 10))
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(waitUntil { entry.exists && entry.frame.maxY < app.frame.height * 0.75 })

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    let place = entry.frame
    newActivity.tapOnceStill()

    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5))
    XCTAssertEqual(entry.frame.minY, place.minY, accuracy: 1)
  }

  // Ben answers a comment that the reader has scrolled past, in the entry whose last
  // comment they are at. New activity shows his reply above that comment without
  // moving it.
  @MainActor
  func testKeepsACommentStillAsAReplyArrivesAboveIt() throws {
    let fixtures = try FixtureLaunch.directoryWithNestedReply()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/feed/incoming")
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(fixtures: fixtures, update: update, posters: .solid))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    let entry = app.entry(FeedFixture.aliceComment)
    for replies in ["View 2 replies", "View 1 reply"] {
      let show = entry.buttons[replies]
      app.scrollTo(show)
      show.tap()
    }
    // The replies to comment 3 end near the top of the screen, and what follows
    // the entry is tall enough to scroll them there.
    let last = app.comment("7")
    let top = app.navigationBars["Your circle"].frame.maxY + 140
    app.place(last, atY: top)
    XCTAssertEqual(last.frame.midY, top, accuracy: 1)

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    let place = last.frame.minY
    newActivity.tapOnceStill()

    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5))
    let reply = app.comment("101")
    XCTAssertTrue(reply.exists)
    XCTAssertLessThan(reply.frame.maxY, place)
    XCTAssertEqual(last.frame.minY, place, accuracy: 1)
  }

  // A link opens an entry so far down the feed that the list hasn't loaded it as
  // the scroll there starts. It ends at the top of the screen.
  @MainActor
  func testShowsALinkedEntryFarDownTheFeed() throws {
    let fixtures = try FixtureLaunch.directoryWithFeed(linked: FeedFixture.aliceComment)
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(fixtures: fixtures))
    let bar = app.navigationBars["Your circle"]
    XCTAssertTrue(bar.waitForExistence(timeout: 10))
    let entry = app.entry(FeedFixture.aliceComment)
    XCTAssertTrue(waitUntil { entry.exists && abs(entry.frame.minY - bar.frame.maxY) <= 1 })
  }

  // The reader replies to the second entry after a scroll too short to bring it
  // near the top of the screen, and to one far down the feed. Their reply moves
  // each to the top of the feed. It stays where it was, or as near as the page's
  // top allows, with the reply showing.
  @MainActor
  func testKeepsAnEntryStillAsTheReaderRepliesToIt() throws {
    for id in [FeedFixture.aliceOrchard, FeedFixture.alicePost] {
      let fixtures = try FixtureLaunch.directoryWithOwnReply(
        to: id,
        in: "feed/default",
        as: "feed/incoming"
      )
      defer { try? FileManager.default.removeItem(at: fixtures) }
      let update = FixtureUpdate("screen/feed/incoming")
      let holds = FixtureHolds()
      let app = XCUIApplication()
      app.launch(with: FixtureLaunch(fixtures: fixtures, update: update, holds: holds))
      let entry = app.entry(id)
      let comment = entry.buttons(starting: "Comment")
      XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))
      if id == FeedFixture.aliceOrchard {
        app.drag(entry, toY: entry.frame.midY - 60, within: 5)
      } else {
        app.place(comment, atY: app.frame.midY)
      }
      comment.tap()
      let field = app.composerField("Add your reply")
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.typeText("One")
      let post = entry.buttons["Post reply"]
      app.expectAboveTheKeyboard(field, post)
      let place = min(entry.frame.minY, app.navigationBars["Your circle"].frame.maxY)

      // The read that follows the post brings the reply as its composer closes.
      holds.hold("/api/screenr/comment")
      post.tap()
      XCTAssertTrue(entry.buttons["Posting…"].waitForExistence(timeout: 5))
      update.send()
      holds.release("/api/screenr/comment")
      let reply = app.comment("100")
      XCTAssertTrue(reply.waitForExistence(timeout: 10), id)
      XCTAssertTrue(waitUntil { reply.isHittable }, id)
      XCTAssertEqual(entry.frame.minY, place, accuracy: 1, id)
      app.terminate()
    }
  }

  // At the largest text size, the composer fills the space above the keyboard, so
  // its top is above the screen as the reader taps Post. Its entry still shows
  // once it closes, and so does their reply.
  @MainActor
  func testShowsAReplyFromAComposerThatStartsAboveTheScreen() throws {
    let id = FeedFixture.aliceOrchard
    let fixtures = try FixtureLaunch.directoryWithOwnReply(
      to: id,
      in: "feed/default",
      as: "feed/incoming"
    )
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/feed/incoming")
    let holds = FixtureHolds()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        fixtures: fixtures,
        textSize: "UICTContentSizeCategoryAccessibilityXXXL",
        update: update,
        holds: holds,
        posters: .solid
      )
    )
    let entry = app.entry(id)
    let comment = entry.buttons(starting: "Comment")
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.place(comment, atY: app.frame.midY)
    comment.tap()
    let field = app.composerField("Add your reply")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText("One")
    XCTAssertTrue(app.otherElements["inputView"].waitForExistence(timeout: 10))
    let post = entry.buttons["Post reply"]
    app.scrollTo(post)

    holds.hold("/api/screenr/comment")
    post.tap()
    XCTAssertTrue(entry.buttons["Posting…"].waitForExistence(timeout: 5))
    update.send()
    holds.release("/api/screenr/comment")
    let reply = app.comment("100")
    XCTAssertTrue(reply.waitForExistence(timeout: 10))
    XCTAssertTrue(waitUntil { reply.isHittable })
  }

  // The reader's own post shows above an entry whose composer they opened and
  // closed, which scrolled the feed though they never did.
  @MainActor
  func testKeepsAnEntryStillAtTheReadersOwnPost() throws {
    let fixtures = try FixtureLaunch.directoryWithOwnPost()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/profile/incoming")
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(fixtures: fixtures, link: "screenr-dev://people/ben", update: update)
    )
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    entry.buttons["Comment"].tap()
    app.expectAboveTheKeyboard(app.composerField("Add your reply"), entry.buttons["Post reply"])
    entry.buttons["Cancel"].tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    let place = entry.frame.minY

    update.send()
    let post = app.entry(FeedFixture.benNewPost)
    XCTAssertTrue(post.waitForExistence(timeout: 10))
    XCTAssertEqual(entry.frame.minY, place, accuracy: 1)
    XCTAssertLessThan(post.frame.maxY, entry.frame.minY + 1)
  }

  // The classes in PlaceMeasurementTests.swift measure these three on each page
  // that has them, at each text size.

  // The list hasn't loaded a title page's reply as the link opens the page. Made
  // long, that reply is too tall to fit between the bars, and so is Circle's, which
  // shows at once.
  @MainActor
  func testShowsALinkedReplyAtLargeTextSizes() throws {
    try MeasuredPage.measureTitleLink(at: .accessibilityM)
    try MeasuredPage.measureTitleLink(at: .largest, isLong: true)
    try MeasuredPage.circle.measureLongReply(at: .accessibilityM)
  }

  // The end of the page's details shows above the comment as the reader posts it.
  @MainActor
  func testShowsTheReadersCommentWhereTheyWroteIt() throws {
    try MeasuredPage.measureStartedConversation(at: .accessibilityM)
  }

  @MainActor
  func testKeepsTheReadersCardStillAsAnotherEntryComesToHoldIt() throws {
    try MeasuredPage.circle.measureCard(at: .standard)
  }
}
