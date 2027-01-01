import XCTest

// How Circle's posts look and work around their titles' posters, against the
// fixture feed `screen/feed/posts`, which starts with one of each kind: the
// one reaction icon and its strip, long words and More, a spoiler's cover,
// the largest text size, and the dark screen in light mode. The posters are
// white, over which white words are hardest to read. `FeedTests` covers
// discussions, and `EntryActionTests` the other actions.
final class CirclePostTests: XCTestCase {
  private static let largest = "UICTContentSizeCategoryAccessibilityXXXL"

  override func setUp() {
    continueAfterFailure = false
  }

  // A review's words lie over its poster and above its title, and every other
  // post about a title is a row beside it. A title without a poster keeps the
  // row, and its review starts at the top. Each opens its title from the
  // poster, or its stand-in, too.
  @MainActor
  func testShowsEachKindOfPost() throws {
    let app = launch()
    let review = app.entry(PostFixture.review)
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    let words = review.staticTexts["The snow is a character."]
    let title = review.buttons(starting: "The Long Winter")
    XCTAssertTrue(title.label.contains("★★★★★"))
    XCTAssertTrue(title.label.contains("TV show · 2020"))
    XCTAssertGreaterThan(words.frame.minY - review.frame.minY, app.frame.width * 0.6)
    XCTAssertGreaterThan(title.frame.minY, words.frame.midY)
    XCTAssertTrue(review.buttons(starting: "Cam Rivera reviewed · ").exists)
    try app.performShellAudit()

    let bare = app.entry(PostFixture.reviewWithoutPoster)
    app.place(bare, atY: app.frame.midY)
    let bareWords = bare.staticTexts["Pretty, and a bit cold."]
    XCTAssertLessThan(bareWords.frame.minY - bare.frame.minY, 40)
    XCTAssertTrue(bare.buttons(starting: "Glass Meridian").exists)
    try app.performShellAudit()

    let rating = app.entry(PostFixture.rating)
    app.place(rating, atY: app.frame.midY)
    let row = rating.buttons(starting: "Paper Lanterns")
    XCTAssertTrue(row.label.contains("★★★★☆"))
    XCTAssertGreaterThan(row.frame.minX - rating.frame.minX, app.frame.width * 0.3)
    XCTAssertTrue(
      rating.staticTexts["A festival of lights brings a scattered family home."].exists
    )
    try app.performShellAudit()

    // From below, from above, and from close by, a post stops at the same
    // place, so an audit there always sees the same layout.
    let middle = app.frame.midY
    for start: CGFloat in [150, -150, 8] {
      app.place(rating, atY: middle + start)
      app.place(rating, atY: middle)
      XCTAssertEqual(rating.frame.midY, middle, accuracy: 1.0 / 3, "from \(start) points away")
    }

    // The poster fills the row's leading edge.
    rating.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5)).tap()
    XCTAssertTrue(app.navigationBars["Paper Lanterns"].waitForExistence(timeout: 10))
  }

  // The one icon stands for everyone's reactions. It opens the seven beneath
  // the post, each with its count, and closes them again, and tapping one
  // reacts and closes them.
  @MainActor
  func testReactsFromTheStrip() throws {
    let log = RequestLog.temporary()
    let app = launch(requestLog: log.file)
    let review = app.entry(PostFixture.review)
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    // Love and Haha tie, and Love comes first in the strip.
    let icon = review.buttons["React, 2, Love"]
    app.scrollTo(icon)
    let strip = review.otherElements["reaction-picker"]
    XCTAssertFalse(strip.exists)
    icon.tap()
    XCTAssertTrue(strip.waitForExistence(timeout: 5))
    // Beneath the seven, `WhoReactedTests` covers who reacted.
    let reactions = strip.buttons.allElementsBoundByIndex
      .filter { $0.identifier != "who-reacted" }
    XCTAssertEqual(
      reactions.map(\.label),
      ["Like", "Love, 1", "Care", "Haha, 1", "Wow", "Sad", "Angry"]
    )
    for reaction in reactions {
      XCTAssertEqual(reaction.frame.midY, reactions[0].frame.midY, accuracy: 1, reaction.label)
      XCTAssertGreaterThanOrEqual(reaction.frame.width.rounded(), 44, reaction.label)
    }
    try app.performShellAudit()
    app.scrollTo(icon)
    icon.tap()
    XCTAssertTrue(strip.waitForNonExistence(timeout: 5))

    icon.tap()
    app.scrollTo(strip.buttons["Sad"])
    strip.buttons["Sad"].tap()
    wait(
      for: [log.wrote("reaction", #"{"item":"\#(PostFixture.review)","kind":"sad"}"#)],
      timeout: 10
    )
    XCTAssertTrue(strip.waitForNonExistence(timeout: 5))
  }

  // Long words stop after a few lines, beside a poster, over one, or alone,
  // and More shows the rest in place. Over a poster, they start no higher.
  @MainActor
  func testShowsAllOfLongWords() throws {
    let app = launch()
    XCTAssertTrue(app.entry(PostFixture.review).waitForExistence(timeout: 10))
    let posts = [
      (PostFixture.longReview, "Three radio operators"),
      (PostFixture.longPost, "I have been keeping a list"),
      (PostFixture.longComment, "The scene on the breakwater"),
    ]
    for (id, start) in posts {
      let post = app.entry(id)
      let more = post.buttons["More"]
      app.place(more, atY: app.frame.midY)
      let words = post.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", start))
        .firstMatch
      let (cut, top) = (words.frame.height, words.frame.minY - post.frame.minY)
      more.tap()
      XCTAssertTrue(more.waitForNonExistence(timeout: 5), start)
      XCTAssertGreaterThan(words.frame.height, cut * 1.1, start)
      XCTAssertEqual(words.frame.minY - post.frame.minY, top, accuracy: 1, start)
      // Only a review's words lie over a poster. The contrast check never
      // finishes at the layouts the others stop at.
      if id == PostFixture.longReview { try app.performShellAudit() }
    }
    XCTAssertFalse(app.entry(PostFixture.rating).buttons["More"].exists)
  }

  // A spoiler's cover hides a review's words, reactions, and discussion, but
  // not its title, stars, or author.
  @MainActor
  func testRevealsASpoilerReview() throws {
    let app = launch()
    XCTAssertTrue(app.entry(PostFixture.review).waitForExistence(timeout: 10))
    let review = app.entry(FeedFixture.benCard)
    let cover = review.buttons["Contains spoilers · Reveal"]
    app.place(cover, atY: app.frame.midY)
    let finale = "The finale reveals that the lighthouse keeper narrated every episode."
    XCTAssertFalse(review.staticTexts[finale].exists)
    XCTAssertFalse(review.buttons["React"].exists)
    XCTAssertFalse(review.buttons["Comment"].exists)
    let title = review.buttons(starting: "Harbor Lights")
    XCTAssertTrue(title.label.contains("★★★★★"))
    XCTAssertTrue(title.label.contains("No. 2 in their top 10"))
    XCTAssertTrue(review.buttons(starting: "Ben Ortiz recommends · ").exists)
    try app.performShellAudit()

    app.scrollTo(cover)
    cover.tap()
    XCTAssertTrue(review.staticTexts[finale].waitForExistence(timeout: 5))
    XCTAssertTrue(review.buttons["React"].exists)
    XCTAssertTrue(review.buttons["Comment"].exists)
    XCTAssertFalse(cover.exists)
  }

  // At the largest text size, every kind of post reads whole, its actions
  // share a line beneath it that ⋯ ends, and the open reactions wrap.
  @MainActor
  func testReadsAtTheLargestTextSize() throws {
    let app = launch(textSize: Self.largest)
    XCTAssertTrue(app.entry(PostFixture.review).waitForExistence(timeout: 10))
    let posts = [
      PostFixture.review, PostFixture.reviewWithoutPoster, PostFixture.longPost,
      PostFixture.longComment, PostFixture.rating,
    ]
    for id in posts {
      let post = app.entry(id)
      let icon = post.buttons(starting: "React")
      app.place(icon, atY: app.frame.midY)
      let menu = post.buttons["More actions"].frame
      let comment = post.buttons["Comment"].frame
      XCTAssertEqual(comment.midY, icon.frame.midY, accuracy: 1, id)
      XCTAssertEqual(menu.midY, icon.frame.midY, accuracy: 4, id)
      XCTAssertGreaterThan(menu.minX, comment.maxX, id)
      if id == PostFixture.rating {
        icon.tap()
        let strip = post.otherElements["reaction-picker"]
        XCTAssertTrue(strip.waitForExistence(timeout: 5))
        XCTAssertEqual(icon.frame.midY, app.frame.midY, accuracy: 1)
        XCTAssertEqual(strip.frame.minY, icon.frame.maxY, accuracy: 40)
        app.place(strip, atY: app.frame.midY)
        XCTAssertGreaterThan(
          strip.buttons["Angry"].frame.minY,
          strip.buttons(starting: "Like").frame.maxY - 1
        )
      }
      // The audit's Dynamic Type check can scroll the post away.
      try app.performShellAudit(ignoring: Self.isCappedInitial)
    }
  }

  // Whether an audit reports the initial of a photo in the line of who reacted,
  // where photos stop growing at 44 points to leave the names room, and their
  // initials with them. The Dynamic Type check reports that in some runs only.
  @MainActor
  private static func isCappedInitial(_ issue: XCUIAccessibilityAuditIssue) -> Bool {
    guard issue.auditType == .dynamicType, let photo = issue.element else { return false }
    return photo.label.count == 1 && photo.frame.size == CGSize(width: 44, height: 44)
  }

  // Circle is dark in light mode, without entries too, while the sheets and
  // screens it opens follow the system's setting.
  @MainActor
  func testStaysDarkInLightMode() throws {
    let empty = XCUIApplication()
    empty.launch(with: FixtureLaunch(overrides: ["screen/feed/empty"], appearance: .light))
    XCTAssertTrue(empty.buttons["Start a conversation"].waitForExistence(timeout: 10))
    XCTAssertLessThan(try empty.brightness(), 0.35)
    try empty.performShellAudit()
    empty.terminate()

    let app = launch(appearance: .light, posters: .placeholders)
    let post = app.entry(PostFixture.reviewWithoutPoster)
    XCTAssertTrue(app.entry(PostFixture.review).waitForExistence(timeout: 10))
    app.place(post, atY: app.frame.midY)
    XCTAssertLessThan(try app.brightness(), 0.35)
    try app.performShellAudit()

    post.buttons["Want to watch"].tap()
    let sheet = app.navigationBars["Watch status"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 5))
    XCTAssertGreaterThan(try sheet.brightness(), 0.8)
    app.buttons["Close"].tap()
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))

    post.buttons(starting: "Glass Meridian").tap()
    XCTAssertTrue(app.navigationBars["Glass Meridian"].waitForExistence(timeout: 10))
    XCTAssertGreaterThan(try app.brightness(), 0.6)
  }

  @MainActor
  private func launch(
    requestLog: URL? = nil,
    textSize: String? = nil,
    appearance: FixtureLaunch.Appearance? = nil,
    posters: FixtureLaunch.Posters = .white
  ) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: ["screen/feed/posts"],
        requestLog: requestLog,
        textSize: textSize,
        appearance: appearance,
        posters: posters
      )
    )
    return app
  }
}

// The posts that `screen/feed/posts` starts with, in order.
enum PostFixture {
  // Cam's review of The Long Winter, with one Love and one Haha.
  static let review = "00000000-0000-4000-8000-000000000001"
  // Ben's review of Signal Fire, too long to show whole.
  static let longReview = "00000000-0000-4000-8000-000000000002"
  // Cam's review of Glass Meridian, which has no poster.
  static let reviewWithoutPoster = "00000000-0000-4000-8000-000000000003"
  // Ben's post without a title, too long to show whole.
  static let longPost = "00000000-0000-4000-8000-000000000004"
  // Cam's comment on Harbor Lights, Season 1, Episode 2, too long to show whole.
  static let longComment = "00000000-0000-4000-8000-000000000005"
  // Cam's four stars for Paper Lanterns, without words.
  static let rating = "00000000-0000-4000-8000-000000000006"
}

extension XCUIElement {
  // How bright a screenshot of the element is on average, from 0 for black to
  // 1 for white.
  @MainActor
  func brightness() throws -> Double {
    let image = screenshot().image
    return try image.brightness(in: CGRect(origin: .zero, size: image.size))
  }
}
