import Foundation
import XCTest

// The bell's sheet against the fixture API. The fixture API keeps no state,
// so these journeys read what each action sent from the request log.
final class NotificationsTests: XCTestCase {
  private let comment = "Ben Ortiz commented on your post about Harbor Lights."

  override func setUp() {
    continueAfterFailure = false
  }

  // Opening the sheet marks nothing read, and the sheet polls only while it
  // is open.
  @MainActor
  func testOpensTheSheetWithoutMarkingAnythingRead() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))

    app.buttons["bell"].tap()
    XCTAssertTrue(app.navigationBars["Notifications"].waitForExistence(timeout: 10))
    let row = app.notification(comment)
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    XCTAssertTrue(app.notification("Ben Ortiz wants to watch Glass Meridian.").exists)
    XCTAssertTrue(app.buttons["Mark all as read"].isEnabled)
    try app.performShellAudit()
    wait(for: [log.requests { $0.filter(Self.isNotificationsRead).count >= 2 }], timeout: 10)
    // Older notifications follow: Fay's request with its answers, then the
    // read one.
    app.scrollTo(app.buttons["Accept"])
    let read = app.notification("Ben Ortiz became your friend.")
    app.scrollTo(read)

    app.buttons["Unread"].tap()
    wait(
      for: [log.requests { $0.contains("GET /api/screenr/notifications?unread=true") }],
      timeout: 10
    )
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    // Down to the oldest unread notification, the read one stays out.
    app.scrollTo(app.notification("Hana Ito became your friend."))
    XCTAssertFalse(read.exists)

    app.buttons["Close"].tap()
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    let reads = try log.lines().filter(Self.isNotificationsRead).count
    let pollWhileClosed = log.requests { $0.filter(Self.isNotificationsRead).count > reads }
    pollWhileClosed.isInverted = true
    wait(for: [pollWhileClosed], timeout: 5)
    XCTAssertEqual(try log.lines().filter { $0.hasPrefix("POST") }, [])
  }

  // Selecting a notification marks it read, closes the sheet, and opens its
  // reply on the current tab.
  @MainActor
  func testSelectingANotificationOpensItsItem() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.tab("Friends").tap()
    XCTAssertTrue(app.navigationBars["Friends"].waitForExistence(timeout: 10))

    app.buttons["bell"].tap()
    let row = app.notification(comment)
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()

    wait(
      for: [log.requests { $0.contains("POST /api/screenr/read-notification {\"id\":\"19\"}") }],
      timeout: 10
    )
    XCTAssertTrue(app.navigationBars["Harbor Lights"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.navigationBars["Notifications"].exists)
    XCTAssertTrue(app.tab("Friends").isSelected)
    wait(
      for: [log.read("/titles/tv/201?item=e22cb5a7-a2dd-4582-8f62-db3e31f2761b&reply=3")],
      timeout: 10
    )
  }

  // New recommendations from the member's agent open Find a title on For you.
  @MainActor
  func testSelectingNewRecommendationsOpensForYou() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: [
          "actions/notifications/recommendation", "actions/read-notification/recommendation",
          "screen/search/for-you",
        ],
        requestLog: log.file
      )
    )
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))

    app.buttons["bell"].tap()
    let row = app.notification("Your agent recommended 4 titles.")
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()

    XCTAssertTrue(app.findList("For you (3)").waitForExistence(timeout: 10))
    XCTAssertTrue(app.findList("For you (3)").isOn)
    XCTAssertTrue(app.tab("Find a title").isSelected)
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    wait(for: [log.wrote("read-notification", #"{"id":"28"}"#)], timeout: 10)
  }

  // A title a friend saved to watch with the member opens its page.
  @MainActor
  func testSelectingAPickOpensItsTitle() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        overrides: ["actions/notifications/pick", "actions/read-notification/pick"],
        requestLog: log.file
      )
    )
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))

    app.buttons["bell"].tap()
    let row = app.notification("Ben Ortiz saved Harbor Lights to watch with you.")
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    try app.performShellAudit()
    row.tap()

    XCTAssertTrue(app.navigationBars["Harbor Lights"].waitForExistence(timeout: 10))
    wait(for: [log.wrote("read-notification", #"{"id":"28"}"#)], timeout: 10)
  }

  // Mark all as read sends the newest shown notification as its boundary and
  // reads the page again, with the sheet still open.
  @MainActor
  func testMarksAllAsRead() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.buttons["bell"].tap()
    XCTAssertTrue(app.notification(comment).waitForExistence(timeout: 10))

    app.buttons["Mark all as read"].tap()

    let markAll = "POST /api/screenr/read-notifications {\"through\":\"27\"}"
    wait(
      for: [
        log.requests { lines in
          guard let sent = lines.firstIndex(of: markAll) else { return false }
          return lines[(sent + 1)...].contains(where: Self.isNotificationsRead)
        }
      ],
      timeout: 10
    )
    XCTAssertTrue(app.navigationBars["Notifications"].exists)
    XCTAssertEqual(try log.lines().filter { $0.hasPrefix("POST") }, [markAll])
  }

  // Accept answers the request in place; Decline asks first.
  @MainActor
  func testAcceptsAFriendRequest() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.buttons["bell"].tap()
    XCTAssertTrue(app.buttons["Accept"].waitForExistence(timeout: 10))

    // Closing the confirmation changes nothing.
    app.buttons["Decline"].tap()
    let confirmation = app.staticTexts["Decline Fay Chen’s friend request?"]
    XCTAssertTrue(confirmation.waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["The request will be removed."].exists)
    app.cancelConfirmation()
    XCTAssertTrue(confirmation.waitForNonExistence(timeout: 10))

    app.buttons["Accept"].tap()

    wait(
      for: [
        log.requests {
          $0.contains(
            "POST /api/screenr/respond-friend-request {\"action\":\"accept\",\"id\":\"14\"}"
          )
        }
      ],
      timeout: 10
    )
    XCTAssertTrue(app.staticTexts["Friend request accepted."].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Accept"].exists)
    XCTAssertFalse(app.buttons["Decline"].exists)
    XCTAssertEqual(try log.lines().filter { $0.hasPrefix("POST") }.count, 1)
    try app.performShellAudit()
  }

  // In dark mode the accent is a light lime, so Accept's label is dark. The
  // audit judges contrast in the Simulator's appearance, so the test also
  // measures the label against its fill.
  @MainActor
  func testKeepsTheSheetReadableInDarkMode() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(appearance: .dark))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))

    app.buttons["bell"].tap()
    let accept = app.buttons["Accept"]
    XCTAssertTrue(accept.waitForExistence(timeout: 10))
    XCTAssertGreaterThanOrEqual(try accept.labelContrast(), 4.5)
    try app.performShellAudit()
  }

  // The tab bar is behind the sheet and covers none of it, so the audit still
  // fails faint or cut-off text at the sheet's bottom.
  @MainActor
  func testAuditFailsFaintAndClippedTextAtTheSheetsBottom() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(auditProbe: .notificationsBottom))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.buttons["bell"].tap()
    XCTAssertTrue(app.notification(comment).waitForExistence(timeout: 10))
    try expectProbeFailures { try app.performShellAudit() }
  }

  @MainActor
  func testDeclinesAFriendRequestOnceConfirmed() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.buttons["bell"].tap()
    XCTAssertTrue(app.buttons["Decline"].waitForExistence(timeout: 10))

    app.buttons["Decline"].tap()
    XCTAssertTrue(
      app.staticTexts["Decline Fay Chen’s friend request?"].waitForExistence(timeout: 10)
    )
    app.confirmationButton("Decline").tap()

    wait(
      for: [
        log.requests {
          $0.contains(
            "POST /api/screenr/respond-friend-request {\"action\":\"decline\",\"id\":\"14\"}"
          )
        }
      ],
      timeout: 10
    )
    XCTAssertTrue(app.staticTexts["Friend request declined."].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Accept"].exists)
  }

  // A failed read beneath Decline's confirmation, as during a deploy, leaves
  // it open to confirm once reads succeed again.
  @MainActor
  func testKeepsTheDeclineConfirmationThroughAFailedRead() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file, outage: outage))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.buttons["bell"].tap()
    let decline = app.buttons["Decline"]
    XCTAssertTrue(decline.waitForExistence(timeout: 10))
    let asked = decline.frame
    decline.tap()
    let question = app.staticTexts["Decline Fay Chen’s friend request?"]
    XCTAssertTrue(question.waitForExistence(timeout: 10))
    app.expectDialog(beside: asked)

    // The first failed read has hidden the list beneath behind the error by
    // the time the sheet polls again.
    outage.begin()
    let reads = try log.lines().filter(Self.isNotificationsRead).count
    wait(
      for: [log.requests { $0.filter(Self.isNotificationsRead).count >= reads + 2 }],
      timeout: 15
    )
    let failure = app.staticTexts["Screenr didn't load"]
    XCTAssertTrue(failure.exists)
    XCTAssertTrue(question.exists)
    app.expectDialog(beside: asked)

    outage.end()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
    XCTAssertTrue(question.exists)
    app.expectDialog(beside: asked)
    app.confirmationButton("Decline").tap()
    wait(
      for: [
        log.requests {
          $0.contains(
            "POST /api/screenr/respond-friend-request {\"action\":\"decline\",\"id\":\"14\"}"
          )
        }
      ],
      timeout: 10
    )
  }

  // An unsent comment on the screen beneath survives opening and closing the
  // sheet, and the keyboard stays down once the sheet closes: bringing it
  // back while the sheet's dismissal animates could deadlock the app.
  @MainActor
  func testKeepsAnUnsentCommentBeneathTheSheet() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file, animations: .on))
    let entry = app.entry(FeedFixture.benRecommend)
    XCTAssertTrue(entry.waitForExistence(timeout: 10))
    entry.buttons(starting: "Comment").tap()
    let field = app.composerField("Add your reply")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.typeText("Saw it twice.")

    app.buttons["bell"].tap()
    XCTAssertTrue(app.navigationBars["Notifications"].waitForExistence(timeout: 10))
    app.buttons["Close"].tap()

    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    XCTAssertEqual(app.composerField("Add your reply").value as? String, "Saw it twice.")
    XCTAssertEqual(try log.lines().filter { $0.hasPrefix("POST") }, [])
  }

  private static func isNotificationsRead(_ line: String) -> Bool {
    line.hasPrefix("GET /api/screenr/notifications")
  }
}

extension XCUIApplication {
  // A notification in the sheet, by its message, which its label holds after
  // its kind's symbol.
  fileprivate func notification(_ message: String) -> XCUIElement {
    buttons.matching(NSPredicate(format: "label CONTAINS %@", message)).firstMatch
  }
}

extension RequestLog {
  // Every request so far, such as `GET /api/screenr/notifications` or
  // `POST /api/screenr/read-notification {"id":"19"}`.
  fileprivate func lines() throws -> [String] {
    try String(contentsOf: file, encoding: .utf8).split(separator: "\n").map(String.init)
  }

  // Fulfilled once `isMet` holds for the requests so far.
  fileprivate func requests(_ isMet: @escaping @Sendable ([String]) -> Bool) -> XCTestExpectation {
    XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          return isMet(try lines())
        } catch {
          return false
        }
      },
      object: nil
    )
  }
}
