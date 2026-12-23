import Foundation
import XCTest

// The Circle feed and its conversations against the fixture API: reading
// entries and discussions, combined cards, an entry's title actions,
// posting, reacting, revealing spoilers, removing a comment, permalinks, and
// every feed fixture. Writes
// are checked in the fixture API's request log, which records each write's
// body. Entries with the same time sort by ID, so tests that reach Alice's
// later entries start from Hana's permalink to Alice's post, part way down,
// to scroll less.
final class FeedTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  @MainActor
  func testReadsEntriesAndTheirDiscussions() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch())

    let recommend = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(recommend.waitForExistence(timeout: 10))
    // The author's link names what they did and when.
    XCTAssertTrue(
      recommend.buttons(starting: "Ben Ortiz, recommends and added it to their top 10 at #1 · ")
        .exists
    )
    XCTAssertTrue(recommend.buttons(starting: "Night Crossing").exists)
    XCTAssertTrue(recommend.buttons(starting: "Night Crossing").label.contains("Movie · 2024"))
    XCTAssertTrue(recommend.buttons["Like"].exists)
    XCTAssertTrue(recommend.buttons["Love"].exists)
    XCTAssertTrue(recommend.staticTexts["1 reply"].exists)
    XCTAssertTrue(recommend.staticTexts["Comment unavailable"].exists)
    XCTAssertFalse(app.comment("2").exists)
    recommend.buttons["View 1 reply"].tap()
    XCTAssertTrue(app.comment("2").staticTexts["That last scene stayed with me."].exists)
    XCTAssertTrue(recommend.buttons["Hide 1 reply"].exists)
    try app.performShellAudit()

    let deleted = app.entry(FeedFixture.camPost)
    app.scrollTo(deleted)
    XCTAssertTrue(deleted.staticTexts["Post removed"].exists)
    XCTAssertTrue(deleted.staticTexts["Which book?"].exists)
    // Only Ben's reply has reactions; the removed post has none.
    XCTAssertEqual(deleted.buttons.matching(NSPredicate(format: "label == 'React'")).count, 1)
  }

  // At the largest accessibility text size, nothing clips or loses contrast,
  // and an entry's byline starts at its edge, beneath its poster, so it
  // wraps between words rather than a few letters per line beside the
  // poster, even when it is long, as a card's is.
  @MainActor
  func testReadsAtTheLargestTextSize() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(textSize: "UICTContentSizeCategoryAccessibilityXXXL"))
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))
    try app.performShellAudit()
    let card = "Alice Park, finished, reviewed, recommends, and added it to their top 10 at #2 · "
    let bylines = [
      (FeedFixture.benWantToWatch, "Ben Ortiz, wants to watch · "),
      (FeedFixture.aliceCard, card),
    ]
    // Dragging from the feed's top, where it opens, brings each byline to the
    // same layout in every run, the audits between them included.
    for (id, byline) in bylines {
      let entry = app.entry(id)
      let line = entry.buttons(starting: byline)
      app.place(line, atY: app.frame.midY)
      XCTAssertLessThan(line.frame.minX - entry.frame.minX, entry.frame.width / 4, byline)
      try app.performShellAudit()
    }

    // A title page's compact entries have no poster.
    XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "screenr-dev://titles/movie/102")))
    XCTAssertTrue(app.navigationBars["Paper Lanterns"].waitForExistence(timeout: 10))
    let compact = app.entry(FeedFixture.aliceCard).buttons(starting: card)
    app.place(compact, atY: app.frame.midY)
    try app.performShellAudit()
  }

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
      // An iPad's wider window can fit the name at every size.
      if textSize == nil {
        XCTAssertTrue(named.exists)
      } else if !XCUIApplication.isIPadSimulator {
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

  // A paged feed reads its newest page, and Show older reads the page before
  // it, whose entries show at once, as later polls keep that longer window.
  @MainActor
  func testShowsOlderEntries() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        viewer: "nora",
        overrides: ["screen/feed/newest-page", "screen/feed/older-page"],
        requestLog: log.file
      )
    )
    XCTAssertTrue(app.staticTexts["Post 51"].waitForExistence(timeout: 10))
    let older = app.buttons["Show older"]
    app.scrollTo(older)
    // Show older ends the feed, where every run audits the same layout.
    app.swipeToEnd(showing: older)
    XCTAssertFalse(app.staticTexts["Post 1"].exists)
    try app.performShellAudit()
    older.tap()

    let first = app.staticTexts["Post 1"]
    app.scrollTo(first)
    XCTAssertFalse(app.buttons["Show older"].exists)
    XCTAssertFalse(
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'New activity'")).firstMatch.exists
    )
    let window = "2026-10-13T12%3A00%3A00.000Z"
    wait(
      for: [
        log.expectation { _ in
          do {
            let sent = try log.sentScreenPaths()
            return sent.first == "/?before=now" && sent.contains("/?before=\(window)")
              && sent.last == "/?since=\(window)"
          } catch {
            return false
          }
        }
      ],
      timeout: 15
    )
    XCTAssertTrue(first.exists)
  }

  @MainActor
  func testPostsRepliesAndComments() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))

    // A reply beneath Ben's reply.
    entry.buttons["View 1 reply"].tap()
    app.comment("2").buttons["Reply"].tap()
    XCTAssertTrue(entry.staticTexts["Replying to @ben"].waitForExistence(timeout: 5))
    let reply = app.composerField("Your nested reply")
    XCTAssertTrue(reply.waitForExistence(timeout: 5))
    reply.typeText("Adding it to my list.")
    try app.performShellAudit()
    app.buttons["Post reply"].tap()
    wait(
      for: [
        log.wrote(
          "comment",
          #"{"body":"Adding it to my list.","conversation":"\#(FeedFixture.benRecommend)","replyTo":"2","spoiler":false}"#
        )
      ],
      timeout: 10
    )
    // A post closes its composer, and the keyboard goes with it.
    XCTAssertTrue(reply.waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))

    // A spoiler comment on the entry itself. Keeping the reply's composer
    // above the keyboard can scroll the entry's Comment beneath the bars.
    app.scrollTo(entry.buttons["Comment"])
    entry.buttons["Comment"].tap()
    let comment = app.composerField("Add your reply")
    XCTAssertTrue(comment.waitForExistence(timeout: 5))
    comment.typeText("Saw it twice.")
    // The row holds the switch itself, which takes the tap.
    let spoiler = entry.switches["Contains spoilers"]
    spoiler.switches.firstMatch.tap()
    XCTAssertEqual(spoiler.value as? String, "1")
    app.buttons["Post reply"].tap()
    wait(
      for: [
        log.wrote(
          "comment",
          #"{"body":"Saw it twice.","conversation":"\#(FeedFixture.benRecommend)","spoiler":true}"#
        )
      ],
      timeout: 10
    )
    XCTAssertTrue(comment.waitForNonExistence(timeout: 10))
  }

  @MainActor
  func testStartsAConversation() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))

    app.buttons["Start a conversation"].tap()
    let field = app.composerField("Your post")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertTrue(
      app.staticTexts[
        "Post without choosing a movie or show. Only you and your friends can see it."
      ]
      .exists
    )
    field.typeText("Movie night at my place on Friday?")
    app.buttons["Post"].tap()

    wait(
      for: [
        log.wrote(
          "discussion-post",
          #"{"body":"Movie night at my place on Friday?","spoiler":false}"#
        )
      ],
      timeout: 10
    )
    XCTAssertTrue(field.waitForNonExistence(timeout: 10))
  }

  // @ lists the friends to mention beneath a composer, and picking one puts
  // their name in the text and the mention in the write. A reply lists only
  // the friends who can read its conversation, and a mention in a comment
  // opens the friend's profile.
  @MainActor
  func testMentionsFriends() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))

    app.buttons["Start a conversation"].tap()
    let field = app.composerField("Your post")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText("Movie night with @")
    let cam = app.buttons["mention-cam"]
    XCTAssertTrue(cam.waitForExistence(timeout: 10))
    XCTAssertTrue(cam.label.hasPrefix("Cam Rivera"))
    XCTAssertTrue(app.buttons["mention-ben"].exists)
    XCTAssertTrue(app.buttons["mention-hana"].exists)
    // The feed's text can rest beneath the keyboard's suggestion bar, which
    // lies above the Keyboard element's frame. The audit passes over it there,
    // as beneath the keys, and still checks the composer above the bar. On an
    // iPad, the bar reaches past the app's window.
    let suggestions = app.otherElements["SystemInputAssistantView"]
    XCTAssertTrue(suggestions.exists)
    let bar = suggestions.frame.intersection(app.windows.firstMatch.frame)
    let covers = app.glassCovers()
    XCTAssertTrue(covers.contains { $0.contains(bar) })
    XCTAssertFalse(covers.contains { $0.intersects(field.frame) })
    // The audit's Dynamic Type check leaves the field's height, and the list
    // beneath it, where they were, so the tap after it picks Cam.
    let row = cam.frame
    try app.performShellAudit()
    XCTAssertEqual(cam.frame, row)
    cam.tap()
    XCTAssertTrue(cam.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Movie night with Cam Rivera ")
    field.typeText("on Friday?")
    app.buttons["Post"].tap()
    wait(
      for: [
        log.wrote(
          "discussion-post",
          #"{"body":"Movie night with Cam Rivera on Friday?","mentions":[{"length":10,"start":17,"type":"member","userId":"user-cam"}],"spoiler":false}"#
        )
      ],
      timeout: 10
    )
    XCTAssertTrue(field.waitForNonExistence(timeout: 10))

    // Hana can't read Ben's entry, so a reply there doesn't list her.
    entry.buttons["Comment"].tap()
    let reply = app.composerField("Add your reply")
    XCTAssertTrue(reply.waitForExistence(timeout: 5))
    reply.typeText("@")
    XCTAssertTrue(app.buttons["mention-cam"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["mention-ben"].exists)
    XCTAssertFalse(app.buttons["mention-hana"].exists)
    // A space ends the query, which closes the list.
    reply.typeText(" ")
    XCTAssertTrue(app.buttons["mention-cam"].waitForNonExistence(timeout: 5))
  }

  // # lists the titles Alice has interacted with beneath a composer, with
  // each one's kind and year, and picking one puts its name in the text and
  // the mention in the write.
  @MainActor
  func testMentionsTitles() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))

    app.buttons["Start a conversation"].tap()
    let field = app.composerField("Your post")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText("Watching #ha")
    let harbor = app.buttons["mention-title-tv:201"]
    XCTAssertTrue(harbor.waitForExistence(timeout: 10))
    XCTAssertTrue(harbor.label.hasPrefix("Harbor Lights"))
    XCTAssertTrue(harbor.label.contains("TV show · 2021"))
    XCTAssertFalse(app.buttons["mention-title-movie:101"].exists)
    try app.performShellAudit()
    harbor.tap()
    XCTAssertTrue(harbor.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Watching Harbor Lights ")
    field.typeText("tonight")
    app.buttons["Post"].tap()
    wait(
      for: [
        log.wrote(
          "discussion-post",
          #"{"body":"Watching Harbor Lights tonight","mentions":[{"length":13,"start":9,"titleId":"tv:201","type":"title"}],"spoiler":false}"#
        )
      ],
      timeout: 10
    )
  }

  @MainActor
  func testOpensAMentionedFriendsProfile() throws {
    let app = launchAtHanasLink()
    let comment = app.entry(FeedFixture.aliceComment)
    app.scrollTo(comment)
    comment.buttons["View 2 replies"].tap()
    let answer = app.comment("4")
    app.scrollTo(answer)
    let link = answer.links["Ben Ortiz"]
    XCTAssertTrue(link.waitForExistence(timeout: 5))
    link.tap()
    XCTAssertTrue(app.navigationBars["Ben Ortiz"].waitForExistence(timeout: 10))
  }

  // The server refuses a post with a blocked word. Its message shows beneath
  // the composer, which keeps the text. Comments and replies share the form.
  @MainActor
  func testShowsABlockedWordRefusalAndKeepsThePost() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))

    app.buttons["Start a conversation"].tap()
    let field = app.composerField("Your post")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    let text = "Skip the hand job scene in episode two."
    field.typeText(text)
    app.buttons["Post"].tap()

    wait(
      for: [log.logged(#"POST /api/screenr/discussion-post {"body":"\#(text)","spoiler":false}"#)],
      timeout: 10
    )
    XCTAssertTrue(
      app.staticTexts["Post contains a word Screenr doesn’t allow."]
        .waitForExistence(timeout: 10)
    )
    XCTAssertEqual(field.value as? String, text)
    XCTAssertTrue(app.buttons["Post"].isEnabled)
    try app.performShellAudit()
  }

  // A permalink opens the feed at its reply, which shows highlighted, and
  // the reader reacts to it.
  @MainActor
  func testOpensALinkToAReplyAndReacts() throws {
    let log = RequestLog.temporary()
    let app = launchAtHanasLink(requestLog: log.file)
    let reply = app.comment("8")
    XCTAssertTrue(reply.isHittable)
    XCTAssertTrue(reply.staticTexts["Try Paper Lanterns."].exists)
    XCTAssertTrue(app.navigationBars.buttons["Your circle"].exists)

    reply.buttons["React"].tap()
    let picker = reply.otherElements["reaction-picker"]
    XCTAssertTrue(picker.waitForExistence(timeout: 5))
    try app.performShellAudit()
    picker.buttons["Care"].tap()

    wait(
      for: [
        log.wrote("reaction", #"{"item":"\#(FeedFixture.alicePost)","kind":"care","reply":"8"}"#)
      ],
      timeout: 10
    )
  }

  @MainActor
  func testRevealsSpoilers() throws {
    let app = launchAtHanasLink()

    // A spoiler entry hides its text and discussion, but not its label.
    let spoiler = app.entry(FeedFixture.aliceSpoiler)
    app.scrollTo(spoiler)
    XCTAssertTrue(spoiler.staticTexts["Season 2"].exists)
    XCTAssertFalse(spoiler.staticTexts["The season 2 opener had me shouting."].exists)
    XCTAssertFalse(spoiler.buttons["Comment"].exists)
    spoiler.buttons["Contains spoilers · Reveal discussion"].tap()
    XCTAssertTrue(spoiler.staticTexts["The season 2 opener had me shouting."].exists)
    XCTAssertTrue(spoiler.buttons["Comment"].exists)

    // A reply's own flag hides its text and reactions.
    let comment = app.entry(FeedFixture.aliceComment)
    app.scrollTo(comment)
    comment.buttons["View 2 replies"].tap()
    let reply = app.comment("5")
    app.scrollTo(reply)
    XCTAssertFalse(reply.staticTexts["The fog is a person."].exists)
    XCTAssertFalse(reply.buttons["React"].exists)
    reply.buttons["Contains spoilers · Reveal comment"].tap()
    XCTAssertTrue(reply.staticTexts["The fog is a person."].exists)
    XCTAssertTrue(reply.buttons["React"].exists)
  }

  // One person's close-together actions for a title read as one card in the
  // friends feed, on the title page, and on their profile: one author line,
  // the card's one time, Edited from its review, and the review's stars and
  // text, which a spoiler review covers.
  @MainActor
  func testShowsCloseTogetherActionsAsOneCard() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch())
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))
    let alice = app.entry(FeedFixture.aliceCard)
    // The feed opens at its top, so dragging from there brings the card to
    // the same layout in every run for the audit.
    app.place(alice, atY: app.frame.midY)
    let line = alice.buttons(
      starting: "Alice Park, finished, reviewed, recommends, and added it to their top 10 at #2 · "
    )
    XCTAssertTrue(line.exists)
    XCTAssertFalse(line.label.contains("Edited"))
    XCTAssertTrue(alice.staticTexts["★★★☆☆"].exists)
    XCTAssertTrue(alice.staticTexts["Lovely score, slow middle."].exists)
    try app.performShellAudit()

    XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "screenr-dev://titles/movie/102")))
    XCTAssertTrue(app.navigationBars["Paper Lanterns"].waitForExistence(timeout: 10))
    let compact = app.entry(FeedFixture.aliceCard)
    app.scrollTo(compact)
    XCTAssertTrue(
      compact.buttons(
        starting:
          "Alice Park, finished, reviewed, recommends, and added it to their top 10 at #2 · "
      )
      .exists
    )
    XCTAssertTrue(compact.staticTexts["Lovely score, slow middle."].exists)
    // A compact entry leaves the title actions to the page's header.
    XCTAssertFalse(compact.buttons["Finished"].exists)
    XCTAssertTrue(compact.buttons["Comment"].exists)
    app.openMenu(of: compact)
    XCTAssertEqual(app.menuLabels(), ["Share"])
    app.closeMenu()

    XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "screenr-dev://people/ben")))
    XCTAssertTrue(app.navigationBars["Ben Ortiz"].waitForExistence(timeout: 10))
    let ben = app.entry(FeedFixture.benCard)
    app.scrollTo(ben)
    let edited = ben.buttons(
      starting: "Ben Ortiz, reviewed, recommends, and added it to their top 10 at #2 · "
    )
    XCTAssertTrue(edited.exists)
    XCTAssertTrue(edited.label.hasSuffix(" · Edited"))
    XCTAssertTrue(ben.staticTexts["★★★★★"].exists)
    let finale = "The finale reveals that the lighthouse keeper narrated every episode."
    XCTAssertFalse(ben.staticTexts[finale].exists)
    ben.buttons["Contains spoilers · Reveal discussion"].tap()
    XCTAssertTrue(ben.staticTexts[finale].exists)
    // Ben's card is the profile's last entry, so the audit sees it at the
    // page's end, in the same layout in every run.
    app.swipeToEnd(showing: ben)
    try app.performShellAudit()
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

  @MainActor
  func testRemovesOnesOwnComment() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    let comment = app.entry(FeedFixture.aliceComment)
    app.scrollTo(comment)
    XCTAssertTrue(comment.staticTexts["Season 1, Episode 3"].exists)
    XCTAssertTrue(comment.staticTexts["4 replies"].exists)
    // Cam's removed comment stays as the placeholder for Alice's reply.
    XCTAssertTrue(app.comment("6").staticTexts["Comment removed"].exists)
    comment.buttons["View 2 replies"].tap()
    let own = app.comment("4")
    app.scrollTo(own)
    // Alice hosts the discussion, so she can also remove Ben's comment.
    XCTAssertTrue(app.comment("3").buttons["Remove"].exists)

    let delete = own.buttons["Delete"]
    app.scrollTo(delete)
    let asked = delete.frame
    delete.tap()
    XCTAssertTrue(
      app.staticTexts["Delete this comment? Its text will be erased."].waitForExistence(timeout: 5)
    )
    app.expectDialog(beside: asked)
    app.confirmationButton("Delete").tap()

    wait(for: [log.wrote("remove-comment", #"{"id":"4"}"#)], timeout: 10)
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

  // A failed read hides the feed, which stays beneath the error: its
  // composer gives up the keyboard and keeps its draft, and Start a
  // conversation waits until reads succeed again.
  @MainActor
  func testHidesTheFeedAndItsComposerBeneathAFailedRead() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file, outage: outage))
    let start = app.buttons["Start a conversation"]
    XCTAssertTrue(start.waitForExistence(timeout: 10))
    start.tap()
    let field = app.composerField("Your post")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText("Movie night?")
    XCTAssertTrue(app.keyboards.firstMatch.exists)

    outage.begin()
    let reads = try log.screenPaths().count
    wait(for: [log.screenReads(atLeast: reads + 2)], timeout: 15)
    let failure = app.staticTexts["Screenr didn't load"]
    XCTAssertTrue(failure.exists)
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    XCTAssertFalse(field.exists)
    XCTAssertFalse(start.isEnabled)

    outage.end()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Movie night?")
    XCTAssertTrue(start.isEnabled)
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

  // An unsent comment survives leaving the feed for a title page, whether
  // the feed or a link pushed it, and for another tab, and the keyboard stays
  // down on each return: bringing it back while the screen's transition
  // animates could deadlock the app.
  @MainActor
  func testKeepsAnUnsentCommentAcrossScreens() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(animations: .on))
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    entry.buttons["Comment"].tap()
    let field = app.composerField("Add your reply")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText("Saw it twice.")
    // Showing the composer above the keyboard can move the title beneath the
    // navigation bar; a drag brings it back without closing the keyboard. On a
    // taller iPad compatibility window the title already sits well below the
    // bar, and dragging it up to the bar would scroll down and collapse the
    // tab bar.
    app.expectAboveTheKeyboard(field)
    let link = entry.buttons(starting: "Night Crossing")
    let belowBar = app.navigationBars.firstMatch.frame.maxY + 60
    if link.frame.minY < belowBar {
      app.drag(link, toY: belowBar)
    }

    link.tap()
    let title = app.navigationBars["Night Crossing"]
    XCTAssertTrue(title.waitForExistence(timeout: 10))
    title.buttons["BackButton"].tap()
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))

    app.tab("Friends").tap()
    XCTAssertTrue(app.tab("Friends").isSelected)
    app.tab("Circle").tap()
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    XCTAssertEqual(field.value as? String, "Saw it twice.")

    // A link pushes its screen, as a notification's tap does.
    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "screenr-dev://titles/movie/101")))
    XCTAssertTrue(title.waitForExistence(timeout: 10))
    title.buttons["BackButton"].tap()
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    XCTAssertEqual(field.value as? String, "Saw it twice.")
  }

  // A composer that opens near the bottom of the screen shows whole above
  // the keyboard, as the keyboard rises or, for a reply opened while another
  // composer has the keyboard, as focus moves. It stays whole above the
  // keyboard as a refusal's message shows beneath Post and as its field
  // grows, and New activity keeps it still.
  @MainActor
  func testOpensComposersAboveTheKeyboard() throws {
    let update = FixtureUpdate("screen/feed/incoming")
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(overrides: ["actions/comment/blocked-word"], update: update))
    let ben = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(ben.waitForExistence(timeout: 10))
    ben.buttons["View 1 reply"].tap()

    let entry = app.entry(FeedFixture.aliceOrchard)
    let comment = entry.buttons["Comment"]
    app.scrollTo(comment)
    app.drag(comment, toY: app.tabBars.firstMatch.frame.minY - 60)
    comment.tap()
    let field = app.composerField("Add your reply")
    let post = entry.buttons["Post reply"]
    app.expectAboveTheKeyboard(field, post)

    // Typing hides the keyboard's view for about a second, and its return
    // scrolls the composer into view as a rising keyboard does. Post once it
    // is back, so the refusal shows with the keyboard up. A tap on a hidden
    // button scrolls it into view first, so Post must already show.
    field.typeText("One")
    app.expectAboveTheKeyboard(field, post)
    post.tap()
    let refusal = entry.staticTexts["Reply contains a word Screenr doesn’t allow."]
    app.expectAboveTheKeyboard(field, post, refusal)

    // Unlike typing, tapping the keyboard's return key keeps the keyboard's
    // view up, so only the field's own growth can scroll the grown composer
    // into view.
    let newLine = app.keyboards.buttons["Return"]
    for _ in 0..<5 { newLine.tap() }
    XCTAssertEqual(field.value as? String, "One\n\n\n\n\n")
    app.expectAboveTheKeyboard(field, post, refusal)

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    let place = field.frame
    newActivity.tap()
    XCTAssertTrue(newActivity.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.frame.minY, place.minY, accuracy: 1)

    let reply = app.comment("2").buttons["Reply"]
    app.drag(reply, toY: app.otherElements["inputView"].frame.minY - 40)
    XCTAssertTrue(app.keyboards.firstMatch.exists)
    reply.tap()
    app.expectAboveTheKeyboard(app.composerField("Your nested reply"), ben.buttons["Post reply"])
  }

  // Start a conversation's composer on a title page, beneath the page's
  // details, shows whole above the keyboard, its explanation included.
  @MainActor
  func testOpensATitleCommentAboveTheKeyboard() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(link: "screenr-dev://titles/movie/101"))
    XCTAssertTrue(app.navigationBars["Night Crossing"].waitForExistence(timeout: 10))
    let start = app.buttons["Start a conversation"]
    app.scrollTo(start)
    app.drag(start, toY: app.tabBars.firstMatch.frame.minY - 60)
    start.tap()
    app.expectAboveTheKeyboard(
      app.staticTexts["Post a comment about this title. Only you and your friends can see it."],
      app.composerField("Your comment"),
      app.buttons["Post comment"]
    )
  }

  // Ben posts while the reader is a little way down the feed, reading the
  // second entry. The post waits behind New activity, and showing it puts the
  // post above that entry without moving the entry.
  @MainActor
  func testShowsNewActivityWithoutMovingTheReader() throws {
    let update = FixtureUpdate("screen/feed/incoming")
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(update: update))
    let reading = app.entry(FeedFixture.aliceOrchard)
    XCTAssertTrue(reading.waitForExistence(timeout: 10))
    // Dragging and holding moves the feed without a fling, so the entry
    // rests just below the navigation bar.
    let bar = app.navigationBars["Your circle"].frame.maxY
    let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75))
    start.press(
      forDuration: 0.1,
      thenDragTo: start.withOffset(CGVector(dx: 0, dy: bar + 40 - reading.frame.minY)),
      withVelocity: .slow,
      thenHoldForDuration: 0.5
    )

    update.send()
    let newActivity = app.buttons["New activity"]
    XCTAssertTrue(newActivity.waitForExistence(timeout: 10))
    try app.performShellAudit()
    XCTAssertGreaterThanOrEqual(try newActivity.labelContrast(), 4.5)
    let place = reading.frame
    XCTAssertGreaterThan(place.minY, bar)
    newActivity.tap()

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

  // Each friends feed fixture loads and shows its entries, its empty
  // message, its linked reply, or that its link is unavailable, without an
  // error.
  @MainActor
  func testRendersEveryFeedFixture() throws {
    let directory = FixtureLaunch.directory.appending(path: "screen/feed")
    let names = try FileManager.default.contentsOfDirectory(atPath: directory.path())
      .filter { $0.hasSuffix(".json") }
      .map { String($0.dropLast(".json".count)) }
      .filter { $0 != "not-modified" }
      .sorted()
    XCTAssertEqual(
      names,
      [
        "default", "demo", "empty", "incoming", "joined", "linked-reply", "newest-page",
        "older-page",
        "page", "unavailable-link",
      ]
    )
    for name in names {
      let fixture = try FeedFixtureFile(directory.appending(path: "\(name).json"))
      let app = XCUIApplication()
      app.launch(
        with: FixtureLaunch(
          viewer: fixture.viewer,
          overrides: ["screen/feed/\(name)"],
          link: fixture.path == "/" ? nil : "screenr-dev://\(fixture.path)"
        )
      )
      let expected: XCUIElement =
        if fixture.targetUnavailable {
          app.staticTexts["This activity is unavailable."]
        } else if let reply = fixture.targetReply {
          app.comment(reply)
        } else if let first = fixture.firstEntry {
          app.entry(first)
        } else {
          app.staticTexts["Your entries and friends’ discussions will appear here."]
        }
      XCTAssertTrue(expected.waitForExistence(timeout: 10), "screen/feed/\(name)")
      app.terminate()
    }
  }

  // Hana, Alice's friend, opens a link to Ben's reply on Alice's post.
  @MainActor
  private func launchAtHanasLink(requestLog: URL? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        viewer: "hana",
        link: "screenr-dev:///?item=\(FeedFixture.alicePost)&reply=8",
        requestLog: requestLog
      )
    )
    XCTAssertTrue(app.comment("8").waitForExistence(timeout: 10))
    return app
  }
}

// The parts of a feed fixture a test needs to launch it and know what shows.
private struct FeedFixtureFile {
  let viewer: String
  let path: String
  let targetUnavailable: Bool
  // The entry that sorts first: every fixture entry has the same time, so
  // the lowest ID.
  let firstEntry: String?
  // The reply a permalink fixture links to, which the feed scrolls to.
  let targetReply: String?

  init(_ file: URL) throws {
    let json = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let request = json?["request"] as? [String: Any]
    let query = request?["query"] as? [String: String]
    let body = (json?["response"] as? [String: Any])?["body"] as? [String: Any]
    let entries = body?["conversations"] as? [[String: Any]] ?? []
    viewer = json?["viewer"] as? String ?? "alice"
    // A paged read's window is the app's own; the link names the screen.
    path = withoutWindow(query?["path"] ?? "/")
    targetUnavailable = body?["targetUnavailable"] as? Bool ?? false
    firstEntry = entries.compactMap { $0["id"] as? String }.min()
    targetReply = (body?["target"] as? [String: Any])?["reply"] as? String
  }
}
