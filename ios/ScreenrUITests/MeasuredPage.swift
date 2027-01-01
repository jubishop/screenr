import Foundation
import XCTest

// The text sizes at which the reader's place is measured.
enum MeasuredSize: String, CaseIterable {
  case standard = "UICTContentSizeCategoryL"
  case accessibilityM = "UICTContentSizeCategoryAccessibilityM"
  case largest = "UICTContentSizeCategoryAccessibilityXXXL"
}

// A page with a feed, and how far each kind of change moves what its reader looks
// at. Each measurement launches the app, checks what the reader should see, and
// prints a line that begins PLACE, with where things start down the screen, in
// points.
struct MeasuredPage {
  let name: String
  // The page's fixture beneath `screen/`, read as Alice.
  let fixture: String
  let link: String?
  // An entry with enough beneath it to scroll to the top of the screen, and
  // without replies.
  let reading: String
  // A card of Alice's, and whether its menu has the title's actions.
  let card: String
  let hasTitleActions: Bool
  // The first entry, and what identifies a control above the entries, if any
  // shows at the page's top.
  let first: String
  let header: String?

  static let circle = MeasuredPage(
    name: "Circle",
    fixture: "feed/default",
    link: nil,
    reading: FeedFixture.camSignalFire,
    card: FeedFixture.aliceLongWinter,
    hasTitleActions: true,
    first: FeedFixture.benRecommend,
    header: nil
  )
  static let profile = MeasuredPage(
    name: "Profile",
    fixture: "profile/own",
    link: "screenr-dev://people/alice",
    reading: FeedFixture.aliceGlassMeridian,
    card: FeedFixture.aliceLongWinter,
    hasTitleActions: true,
    first: FeedFixture.aliceOrchard,
    header: "@alice"
  )
  static let title = MeasuredPage(
    name: "Title page",
    fixture: "title/tv",
    link: "screenr-dev://titles/tv/201",
    reading: FeedFixture.camHarborLights,
    card: FeedFixture.aliceHarborLights,
    hasTitleActions: false,
    first: FeedFixture.aliceHarborLights,
    header: "watch-status"
  )

  // The page's next read, which a measurement writes in its copy of the fixtures.
  private var next: String { fixture.split(separator: "/")[0] + "/measured" }

  // Where the reader is as a read comes.
  enum Place: String {
    // The page hasn't scrolled.
    case top
    // `reading` starts just beneath the navigation bar.
    case entry
    // A comment does, in an entry that starts above it.
    case comment
    // They are writing a reply to `reading`, whose Post reply shows.
    case composer
  }

  // A read brings a post of the reader's own and Ben's reply, both above where
  // they are, and they tap New activity to see the reply.
  @MainActor
  func measureReads(at size: MeasuredSize, from place: Place) throws {
    let fixtures = try FixtureLaunch.copyOfFixtures()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    try addActivity(in: fixtures)
    let update = FixtureUpdate("screen/\(next)")
    let app = launch(FixtureLaunch(fixtures: fixtures, textSize: size.rawValue, update: update))
    // What stays still.
    let element =
      switch place {
      case .top: header.map { app.descendants(matching: .any)[$0].firstMatch } ?? app.entry(first)
      case .entry: app.entry(reading)
      case .comment: app.comment("3")
      case .composer: app.buttons["Post reply"]
      }
    switch place {
    case .top: XCTAssertTrue(element.waitForExistence(timeout: 10), "\(name), \(size)")
    case .entry: app.read(element, by: element.buttons["More actions"], below: 20)
    case .comment: app.read(element, by: element.buttons["Reply"], below: 20)
    case .composer: app.openComposer(in: app.entry(reading))
    }
    let start = element.frame.minY

    update.send()
    let newActivity = app.buttons["New activity"]
    guard newActivity.waitForExistence(timeout: 10) else {
      return XCTFail("\(name), \(size), no New activity at the \(place)")
    }
    let afterPost = element.frame.minY
    report("own post, at \(place)", size, [start, afterPost])
    if place == .top, header == nil {
      let post = app.entry(FeedFixture.benNewPost).frame.minY
      XCTAssertEqual(post, start, accuracy: 1, "\(name), \(size), own post at the top")
    } else {
      XCTAssertEqual(afterPost, start, accuracy: 1, "\(name), \(size), own post at \(place)")
    }

    newActivity.tapOnceStill()
    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5), "\(name), \(size)")
    // Showing Ben's reply moves the top entry itself.
    guard place != .top || header != nil else { return }
    let afterReply = element.frame.minY
    report("New activity, at \(place)", size, [afterPost, afterReply])
    XCTAssertEqual(
      afterReply,
      afterPost,
      accuracy: 1,
      "\(name), \(size), New activity at \(place)"
    )
  }

  // The reader replies to an entry, which moves it to the top of the feed. At the
  // larger sizes the composer can start above the screen, so that only the reply
  // needs to show.
  @MainActor
  func measureReply(at size: MeasuredSize) throws {
    let fixtures = try FixtureLaunch.directoryWithOwnReply(to: reading, in: fixture, as: next)
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/\(next)")
    let holds = FixtureHolds()
    let app = launch(
      FixtureLaunch(
        fixtures: fixtures,
        textSize: size.rawValue,
        update: update,
        holds: holds
      )
    )
    let entry = app.entry(reading)
    app.openComposer(in: entry)
    holds.hold("/api/screenr/comment")
    entry.buttons["Post reply"].tap()
    XCTAssertTrue(entry.buttons["Posting…"].waitForExistence(timeout: 5), "\(name), \(size)")
    let start = entry.frame.minY
    update.send()
    holds.release("/api/screenr/comment")

    let reply = app.comment("100")
    guard reply.waitForExistence(timeout: 10) else {
      return XCTFail("\(name), \(size), no own reply")
    }
    let place = reply.settledFrame()
    let end = entry.frame.minY
    report("own reply", size, [start, end], "the reply at \(rounded(place))")
    XCTAssertTrue(reply.isHittable, "\(name), \(size), own reply at \(place)")
    if size == .standard {
      // Circle's first entry has nothing above it to scroll into view.
      let highest = name == Self.circle.name ? app.barBottom : .infinity
      XCTAssertEqual(end, min(start, highest), accuracy: 1, "\(name), \(size), own reply")
    }
  }

  // The reader recommends a title from their own card, and a new entry comes to
  // hold it. A title page's entries have no such action, so there the card changes
  // after one elsewhere.
  @MainActor
  func measureCard(at size: MeasuredSize) throws {
    let holder = "00000000-0000-4000-8000-000000000002"
    let fixtures = try FixtureLaunch.copyOfFixtures()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    try replaceHolder(with: holder, in: fixtures)
    let update = FixtureUpdate("screen/\(next)")
    let holds = FixtureHolds()
    let app = launch(
      FixtureLaunch(
        fixtures: fixtures,
        textSize: size.rawValue,
        update: update,
        holds: holds
      )
    )
    let old = app.entry(card)
    app.read(old, by: old.buttons["More actions"], below: 200)
    if hasTitleActions {
      app.openMenu(of: old)
      holds.hold("/api/screenr/activity")
      app.menuItem("Recommend").tap()
      XCTAssertTrue(app.menuItem("Recommend").waitForNonExistence(timeout: 5), "\(name), \(size)")
    }
    let start = old.frame.minY
    update.send()
    if hasTitleActions { holds.release("/api/screenr/activity") }

    let new = app.entry(holder)
    guard new.waitForExistence(timeout: 10) else {
      return XCTFail("\(name), \(size), own card not loaded, from \(start)")
    }
    let place = new.settledFrame()
    report("own card", size, [start, place.minY])
    XCTAssertTrue(new.isHittable, "\(name), \(size), own card at \(place)")
    let highest = name == Self.circle.name ? app.barBottom : .infinity
    XCTAssertEqual(place.minY, min(start, highest), accuracy: 1, "\(name), \(size), own card")
  }

  // Another entry comes to hold the reader's own card, such as one from their other
  // device, as they write a reply there.
  @MainActor
  func measureCardComposer(at size: MeasuredSize) throws {
    let holder = "00000000-0000-4000-8000-000000000002"
    let fixtures = try FixtureLaunch.copyOfFixtures()
    defer { try? FileManager.default.removeItem(at: fixtures) }
    try replaceHolder(with: holder, in: fixtures)
    let update = FixtureUpdate("screen/\(next)")
    let app = launch(FixtureLaunch(fixtures: fixtures, textSize: size.rawValue, update: update))
    let old = app.entry(card)
    app.openComposer(in: old)
    let start = app.buttons["Post reply"].frame.minY
    let highest = name == Self.circle.name ? app.barBottom + start - old.frame.minY : .infinity
    update.send()

    let new = app.entry(holder)
    let post = new.buttons["Post reply"]
    guard new.waitForExistence(timeout: 10), post.exists else {
      return XCTFail("\(name), \(size), own card's composer closed, from \(start)")
    }
    let end = post.settledFrame().minY
    report("own card's composer", size, [start, end])
    XCTAssertTrue(post.isHittable, "\(name), \(size), card's composer at \(end)")
    XCTAssertEqual(end, min(start, highest), accuracy: 1, "\(name), \(size), card's composer")
    XCTAssertEqual(
      app.composerField("Add your reply").value as? String,
      "One",
      "\(name), \(size), card's composer"
    )
    XCTAssertTrue(app.keyboards.firstMatch.exists, "\(name), \(size), card's composer")
  }

  // The text grows to the largest size and returns to the one it had while the
  // reader is at an entry.
  @MainActor
  func measureTextSizes(in test: XCTestCase) throws {
    let relay = try SimulatorRelay()
    let app = launch(FixtureLaunch())
    let entry = app.entry(reading)
    app.read(entry, by: entry.buttons["More actions"], below: 20)
    let (start, height) = (entry.frame.minY, entry.frame.height)

    let size = try relay.setTextSize("accessibility-extra-extra-extra-large")
    test.addTeardownBlock { try relay.setTextSize(size) }
    XCTAssertTrue(waitUntil { entry.exists && entry.frame.height > height + 20 }, name)
    let large = entry.settledFrame().minY
    try relay.setTextSize(size)
    XCTAssertTrue(waitUntil { entry.exists && abs(entry.frame.height - height) < 1 }, name)
    let end = entry.settledFrame().minY
    report("text size", nil, [start, large, end])
    XCTAssertEqual(large, start, accuracy: 1, "\(name), larger text")
    XCTAssertEqual(end, start, accuracy: 1, "\(name), the text at its old size")
  }

  // A link opens the page at a reply, which shows between the bars, or starts
  // there when it is taller than the room between them.
  @MainActor
  static func measureLink(
    _ name: String,
    to link: String,
    showing reply: String,
    at size: MeasuredSize
  ) {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        viewer: "hana",
        link: link,
        textSize: size.rawValue,
        animations: .on,
        posters: .solid
      )
    )
    let comment = app.comment(reply)
    guard comment.waitForExistence(timeout: 10) else {
      return XCTFail("\(name), \(size), no linked reply")
    }
    let place = comment.settledFrame()
    let room = app.barBottom...app.bottomCover
    print("PLACE | \(name) | linked reply | \(size) | \(rounded(place)) in \(rounded(room))")
    XCTAssertTrue(comment.isHittable, "\(name), \(size), linked reply at \(place)")
    XCTAssertGreaterThanOrEqual(place.minY, room.lowerBound - 1, "\(name), \(size), linked reply")
    if place.height < room.upperBound - room.lowerBound {
      XCTAssertLessThanOrEqual(place.maxY, room.upperBound + 1, "\(name), \(size), linked reply")
    }
  }

  @MainActor
  static func measureTitleLink(at size: MeasuredSize) {
    let link = "screenr-dev://titles/tv/201?item=\(FeedFixture.aliceComment)&reply=5"
    measureLink(title.name, to: link, showing: "5", at: size)
  }

  // The reader comments from a title page's Start a conversation. The comment shows
  // right beneath it, in its composer's place.
  @MainActor
  static func measureStartedConversation(at size: MeasuredSize) throws {
    let fixtures = try FixtureLaunch.directoryWithTitleActivity(by: "user-alice")
    defer { try? FileManager.default.removeItem(at: fixtures) }
    let update = FixtureUpdate("screen/title/incoming")
    let holds = FixtureHolds()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        fixtures: fixtures,
        overrides: ["screen/title/movie"],
        link: "screenr-dev://titles/movie/101",
        textSize: size.rawValue,
        update: update,
        holds: holds,
        posters: .solid
      )
    )
    let start = app.buttons["Start a conversation"]
    XCTAssertTrue(app.navigationBars["Night Crossing"].waitForExistence(timeout: 10), "\(size)")
    app.scrollTo(start)
    start.tap()
    app.type("One", in: "Your comment", posting: app.buttons["Post comment"])
    holds.hold("/api/screenr/title-comment")
    app.buttons["Post comment"].tap()
    XCTAssertTrue(app.buttons["Posting…"].waitForExistence(timeout: 5), "\(size)")
    update.send()
    holds.release("/api/screenr/title-comment")

    let comment = app.entry(FeedFixture.benNewPost)
    guard comment.waitForExistence(timeout: 10) else {
      return XCTFail("\(size), the reader's comment isn't loaded")
    }
    let place = comment.settledFrame()
    print("PLACE | \(title.name) | started conversation | \(size) | \(rounded(place))")
    XCTAssertTrue(comment.isHittable, "\(size), the reader's comment at \(place)")
    XCTAssertGreaterThanOrEqual(place.minY, app.barBottom - 1, "\(size), the reader's comment")
    XCTAssertLessThan(place.minY, app.bottomCover, "\(size), the reader's comment")
  }

  @MainActor
  private func launch(_ launch: FixtureLaunch) -> XCUIApplication {
    var launch = launch
    launch.overrides = ["screen/\(fixture)"]
    launch.link = link
    launch.posters = .solid
    let app = XCUIApplication()
    app.launch(with: launch)
    XCTAssertTrue(app.navigationBars.firstMatch.waitForExistence(timeout: 10), name)
    return app
  }

  @MainActor
  private func report(
    _ change: String,
    _ size: MeasuredSize?,
    _ starts: [CGFloat],
    _ more: String = ""
  ) {
    let places = starts.map { "\(Int($0.rounded()))" }.joined(separator: " -> ")
    let text = size.map { "\($0)" } ?? "largest and back"
    print("PLACE | \(name) | \(change) | \(text) | \(places)\(more.isEmpty ? "" : ", \(more)")")
  }

  private func addActivity(in fixtures: URL) throws {
    var post: [String: Any]?
    try FixtureLaunch.edit("profile/incoming", in: fixtures) { body in
      post = (body["conversations"] as? [[String: Any]])?.first
    }
    var reply: [String: Any]?
    try FixtureLaunch.edit("feed/default", in: fixtures) { body in
      let entries = body["conversations"] as? [[String: Any]]
      reply = entries?.flatMap { $0["comments"] as? [[String: Any]] ?? [] }
        .first { $0["id"] as? String == "3" }
    }
    try FixtureLaunch.edit(fixture, as: next, in: fixtures) { body in
      guard var entries = body["conversations"] as? [[String: Any]], var post, var reply,
        // Entries of the same time go by their IDs.
        let first = entries.indices.min(by: {
          (entries[$0]["id"] as? String ?? "") < (entries[$1]["id"] as? String ?? "")
        })
      else { throw CocoaError(.fileReadCorruptFile) }
      let time = "2026-10-13T12:30:00.000Z"
      reply["id"] = "100"
      reply["created_at"] = time
      entries[first]["comments"] = (entries[first]["comments"] as? [Any] ?? []) + [reply]
      entries[first]["visible_activity"] = time
      post["owner_id"] = "user-alice"
      post["activity_at"] = time
      post["visible_activity"] = time
      body["conversations"] = [post] + entries
    }
  }

  private func replaceHolder(with holder: String, in fixtures: URL) throws {
    try FixtureLaunch.edit(fixture, as: next, in: fixtures) { body in
      guard var entries = body["conversations"] as? [[String: Any]],
        let index = entries.firstIndex(where: { $0["id"] as? String == card })
      else { throw CocoaError(.fileReadCorruptFile) }
      let old: [String: Any] = [
        "id": card, "item_type": entries[index]["item_type"] ?? "", "status": NSNull(),
        "rating": NSNull(), "body": NSNull(), "mentions": [Any](), "spoiler": false,
        "edited": false, "top_ten_rank": NSNull(), "top_ten_added": false,
      ]
      entries[index]["id"] = holder
      entries[index]["combined"] = (entries[index]["combined"] as? [Any] ?? []) + [old]
      entries[index]["activity_at"] = "2026-10-13T12:30:00.000Z"
      entries[index]["visible_activity"] = "2026-10-13T12:30:00.000Z"
      body["conversations"] = entries
    }
  }
}

private func rounded(_ frame: CGRect) -> String {
  "\(Int(frame.minY.rounded())) to \(Int(frame.maxY.rounded()))"
}

private func rounded(_ range: ClosedRange<CGFloat>) -> String {
  "\(Int(range.lowerBound.rounded())) to \(Int(range.upperBound.rounded()))"
}

extension XCUIApplication {
  @MainActor
  fileprivate var barBottom: CGFloat { navigationBars.firstMatch.frame.maxY }

  // Scrolls an entry or comment, found by a button in it, to start about
  // `distance` beneath the navigation bar.
  @MainActor
  fileprivate func read(
    _ element: XCUIElement,
    by button: XCUIElement,
    below distance: CGFloat
  ) {
    scrollTo(button)
    drag(element, toY: barBottom + distance + element.frame.height / 2, within: 15)
  }

  // Writes a reply to an entry, and leaves it unposted.
  @MainActor
  fileprivate func openComposer(in entry: XCUIElement) {
    let comment = entry.buttons(starting: "Comment")
    scrollTo(comment)
    comment.tap()
    let post = entry.buttons["Post reply"]
    type("One", in: "Add your reply", posting: post)
    XCTAssertTrue(post.isHittable)
  }

  // Types in an open composer, and waits until the button that posts it shows
  // above the keyboard.
  @MainActor
  fileprivate func type(_ text: String, in field: String, posting button: XCUIElement) {
    let field = composerField(field)
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText(text)
    XCTAssertTrue(otherElements["inputView"].waitForExistence(timeout: 10))
    scrollTo(button)
  }
}
