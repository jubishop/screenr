import Foundation
import XCTest

// The app shell: tabs, toolbars, links to every destination, polling, and the
// screens before the tabs. These tests read which screens the app requested
// from the fixture API's log, and check navigation titles and tabs, so they
// hold whatever each feature screen shows.
final class ShellTests: XCTestCase {
  // An entry that the fixtures name, and its old conversation link.
  private let entry = "0601645c-005d-450f-8b22-ae05a508119d"

  override func setUp() {
    continueAfterFailure = false
  }

  @MainActor
  func testSwitchesTabsWithTheirToolbars() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))

    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["screenr"].exists)
    XCTAssertTrue(app.tab("Circle").isSelected)
    XCTAssertEqual(app.buttons["bell"].value as? String, "9 items")
    try app.performShellAudit()

    app.tab("Friends").tap()
    XCTAssertTrue(app.navigationBars["Friends"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["bell"].exists)
    XCTAssertFalse(app.buttons["Settings"].exists)
    try app.performShellAudit()

    app.tab("You").tap()
    XCTAssertTrue(app.navigationBars["Alice Park"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["bell"].exists)
    try app.performShellAudit()

    app.buttons["Settings"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
    try app.performSettingsAudit()
    app.buttons["Close"].tap()

    // Find a title opens with its search active, which hides the bar's
    // buttons until the search closes.
    app.tab("Find a title").tap()
    XCTAssertTrue(app.navigationBars["Find a title"].waitForExistence(timeout: 10))
    app.buttons["Close"].tap()
    XCTAssertTrue(app.buttons["bell"].waitForExistence(timeout: 10))
    try app.performShellAudit()

    app.buttons["bell"].tap()
    XCTAssertTrue(app.navigationBars["Notifications"].waitForExistence(timeout: 10))
    try app.performShellAudit()
    app.buttons["Close"].tap()
    XCTAssertTrue(app.navigationBars["Find a title"].waitForExistence(timeout: 10))

    wait(
      for: [
        log.expectation { paths in
          ["/", "/people", "/people/alice", "/account", "/search?finished=hidden"]
            .allSatisfy(paths.contains)
        }
      ],
      timeout: 10
    )
  }

  // Settings and the bell hold still on You while the profile's first read is
  // in flight, after it fails, and once one loads, so a tap aimed at one
  // never opens the other. Share, beside them, waits for the profile.
  @MainActor
  func testKeepsYousToolbarInPlaceWhileTheProfileLoads() throws {
    let log = RequestLog.temporary()
    let outage = FixtureOutage()
    let holds = FixtureHolds()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file, outage: outage, holds: holds))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    let share = app.navigationBars.buttons["Share"]
    let places = {
      ["Settings", "bell"].map { app.navigationBars.buttons[$0].frame }
    }

    holds.hold("/api/screenr/screen")
    app.tab("You").tap()
    wait(for: [log.read("/people/alice")], timeout: 10)
    XCTAssertTrue(app.navigationBars["@alice"].waitForExistence(timeout: 10))
    let loading = places()
    XCTAssertFalse(share.exists && share.isEnabled)

    outage.begin()
    holds.release("/api/screenr/screen")
    XCTAssertTrue(app.staticTexts["Screenr didn't load"].waitForExistence(timeout: 10))
    XCTAssertEqual(places(), loading)
    XCTAssertFalse(share.exists && share.isEnabled)

    outage.end()
    XCTAssertTrue(app.navigationBars["Alice Park"].waitForExistence(timeout: 10))
    XCTAssertEqual(places(), loading)
    XCTAssertTrue(share.isEnabled)
  }

  // The bar's symbols stop growing at the XXL text size, where the bell shows
  // beside a whole "99+". At the largest size, both look the same.
  @MainActor
  func testKeepsTheBellBesideItsWholeCountAtTheLargestTextSize() throws {
    let fixtures = try FixtureLaunch.directory(unread: 120)
    addTeardownBlock { try FileManager.default.removeItem(at: fixtures) }
    var bells: [String: (area: CGRect, image: UIImage)] = [:]
    for size in ["XXL", "AccessibilityXXXL"] {
      let app = XCUIApplication()
      app.launch(
        with: FixtureLaunch(fixtures: fixtures, textSize: "UICTContentSizeCategory" + size)
      )
      for (tab, title) in [("Circle", "Your circle"), ("You", "Alice Park")] {
        XCTAssertTrue(app.tab(tab).waitForExistence(timeout: 10))
        app.tab(tab).tap()
        XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 10))
        let bell = app.buttons["bell"]
        // VoiceOver reads the name and the count at both sizes: the system's
        // badge is the button's value, and a drawn one is in its label.
        XCTAssertTrue(bell.label.hasPrefix("Notifications"), bell.label)
        XCTAssertTrue(bell.label.contains("99+") || bell.value as? String == "99+")
        let screenshot = app.screenshot()
        guard let expected = bells[tab] else {
          // The badge reaches past the button's corner.
          let area = bell.frame.insetBy(dx: -8, dy: -8)
          bells[tab] = (area, screenshot.image)
          continue
        }
        let difference = try screenshot.image.difference(from: expected.image, in: expected.area)
        XCTAssertLessThan(difference, 0.05, "The bell and its badge look different on \(tab)")
      }
    }
  }

  // Links arrive through onOpenURL while the app runs, as universal links and
  // screenr-dev:// links do.
  @MainActor
  func testOpensALinkToEachKindOfDestination() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))

    // Titles, other people, and unknown paths open on the current tab.
    app.tab("Friends").tap()
    try open(
      app,
      "titles/movie/101?item=\(entry)&reply=5",
      reads: "/titles/movie/101?item=\(entry)&reply=5",
      log: log,
      title: "Night Crossing",
      tab: "Friends"
    )
    XCTAssertTrue(app.buttons["Share"].exists)
    try app.performShellAudit()
    try open(app, "people/ben", reads: "/people/ben", log: log, title: "Ben Ortiz", tab: "Friends")
    open(app, "nothing/here")
    XCTAssertTrue(app.staticTexts["Page not found"].waitForExistence(timeout: 10))
    try app.performShellAudit()

    // Each tab keeps its stack.
    app.tab("Circle").tap()
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    app.tab("Friends").tap()
    XCTAssertTrue(app.staticTexts["Page not found"].waitForExistence(timeout: 10))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(app.navigationBars["Ben Ortiz"].waitForExistence(timeout: 10))

    // An old conversation link becomes its entry's permalink.
    try open(
      app,
      "conversations/\(entry)",
      reads: "/titles/movie/101?item=\(entry)",
      log: log,
      title: "Night Crossing",
      tab: "Friends"
    )

    // Tab screens open at their tab's root, with a feed entry above it.
    try open(
      app,
      "?item=\(entry)&reply=8",
      reads: "/?item=\(entry)&reply=8",
      log: log,
      title: "Your circle",
      tab: "Circle"
    )
    try open(
      app,
      "search?q=Lost&tab=friends-recommend",
      reads: "/search?finished=hidden",
      log: log,
      title: "Find a title",
      tab: "Find a title"
    )
    XCTAssertEqual(app.searchFields.firstMatch.value as? String, "Lost")
    try open(app, "people", reads: "/people", log: log, title: "Friends", tab: "Friends")
    try open(app, "people/alice", reads: "/people/alice", log: log, title: "Alice Park", tab: "You")
    try open(
      app,
      "people/alice/want-to-watch",
      reads: "/people/alice/want-to-watch",
      log: log,
      title: "Want to watch",
      tab: "You"
    )
    XCTAssertTrue(app.buttons["At home"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["At home"].isSelected)
    // A link with the mode opens that mode.
    try open(
      app,
      "people/alice/want-to-watch?mode=theaters",
      reads: "/people/alice/want-to-watch?mode=theaters",
      log: log,
      title: "Want to watch",
      tab: "You"
    )
    XCTAssertTrue(app.buttons["In theaters"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["In theaters"].isSelected)
    try open(
      app,
      "people/alice/watching",
      reads: "/people/alice/watching",
      log: log,
      title: "Watching",
      tab: "You"
    )
    try open(
      app,
      "people/alice/recommends",
      reads: "/people/alice/recommends",
      log: log,
      title: "Recommends",
      tab: "You"
    )

    // Friends pages open in Friends.
    try open(
      app,
      "watch-together?with=ben",
      reads: "/watch-together?with=ben",
      log: log,
      title: "Watch together",
      tab: "Friends"
    )
    try open(
      app,
      "watch-together?with=ben&mode=theaters",
      reads: "/watch-together?with=ben&mode=theaters",
      log: log,
      title: "Watch together",
      tab: "Friends"
    )
    XCTAssertTrue(app.buttons["In theaters"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["In theaters"].isSelected)
    try open(app, "invites", reads: "/invites", log: log, title: "Invite friends", tab: "Friends")

    // Account opens Settings over You.
    try open(app, "account", reads: "/account", log: log, title: "Settings", tab: "You")
    app.buttons["Close"].tap()

    // A member who already has a profile lands in Circle from an invitation.
    open(app, "join/AbC_123-xyz")
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.tab("Circle").isSelected)
  }

  // UI tests can start at any destination with -ScreenrOpenURL.
  @MainActor
  func testOpensALinkAtLaunch() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(link: "screenr-dev://titles/tv/201?item=\(entry)", requestLog: log.file)
    )

    XCTAssertTrue(app.navigationBars["Harbor Lights"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.tab("Circle").isSelected)
    wait(for: [log.read("/titles/tv/201?item=\(entry)")], timeout: 10)
  }

  // A member whose saved session has expired follows a link. The account
  // check's 401 shows sign-in, and the link opens once they sign in again.
  @MainActor
  func testOpensALinkAfterSigningInAgainWhenTheSessionExpired() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(
      with: FixtureLaunch(
        session: .expired,
        link: "screenr-dev://titles/tv/201",
        requestLog: log.file
      )
    )

    let signIn = app.buttons["Sign in with Apple"]
    XCTAssertTrue(signIn.waitForExistence(timeout: 10))
    signIn.tap()

    XCTAssertTrue(app.navigationBars["Harbor Lights"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.tab("Circle").isSelected)
    wait(for: [log.read("/titles/tv/201")], timeout: 10)
  }

  @MainActor
  func testKeepsAnInvitationForSignIn() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(session: .signedOut, link: "screenr-dev://join/AbC_123-xyz"))

    XCTAssertTrue(app.textFields["Email address"].waitForExistence(timeout: 10))
    XCTAssertTrue(
      app.staticTexts[
        "You’re invited. Sign in to find your people and something worth watching. Screenr is for people 18 or older."
      ]
      .exists
    )
    XCTAssertFalse(app.tabBars.firstMatch.exists)
    try app.performScreenrAudit()
  }

  @MainActor
  func testSendsAMemberWithoutAProfileToSetup() throws {
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(viewer: "pat", failure: "errors/incomplete-profile"))

    XCTAssertTrue(app.staticTexts["What should friends call you?"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.tabBars.firstMatch.exists)
    try app.performScreenrAudit()
  }

  @MainActor
  func testShowsTheRequiredUpdateScreen() throws {
    let app = XCUIApplication()
    // Without a fixture install source, StoreKit has no transaction in the
    // Simulator, so the screen falls back to the App Store and never mentions
    // TestFlight.
    app.launch(with: FixtureLaunch(failure: "errors/update-required"))

    XCTAssertTrue(app.staticTexts["Update Screenr"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Open App Store"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Open TestFlight"].exists)
    XCTAssertFalse(app.tabBars.firstMatch.exists)
    try app.performScreenrAudit()

    let testFlight = XCUIApplication()
    testFlight.launch(with: FixtureLaunch(failure: "errors/update-required", install: .testFlight))

    XCTAssertTrue(testFlight.staticTexts["Update Screenr"].waitForExistence(timeout: 10))
    XCTAssertTrue(testFlight.buttons["Open TestFlight"].waitForExistence(timeout: 10))
    XCTAssertFalse(testFlight.buttons["Open App Store"].exists)
    XCTAssertFalse(testFlight.tabBars.firstMatch.exists)
    try testFlight.performScreenrAudit()
  }

  // The visible screen polls every three seconds while the app is active,
  // stops in the background, and reads again on returning. Only the first
  // screen read after launch, and the first after the return, is a visit for
  // usage telemetry. ScreenrKit's ScreenModelTests cover the timing with a
  // test clock, and VisitTests the visit rules.
  @MainActor
  func testPollsOnlyWhileTheAppIsActiveAndMarksVisits() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))
    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    // The account check, the feed's first read, and a poll.
    wait(for: [log.screenReads(atLeast: 3)], timeout: 15)
    XCTAssertEqual(try log.visits(), [0])

    if XCUIApplication.isIPadSimulator {
      // On iPadOS windowed mode, Home leaves the app peeking at the edge;
      // minimizing its window sends it to the background.
      let controls = XCUIApplication.springboard
        .buttons["window-controls:com.artisanalsoftware.Screenr.dev"]
      XCTAssertTrue(controls.waitForExistence(timeout: 5))
      controls.tap()
      let minimize = XCUIApplication.springboard.buttons
        .matching(NSPredicate(format: "label CONTAINS[c] %@", "Minimize"))
        .firstMatch
      XCTAssertTrue(minimize.waitForExistence(timeout: 5))
      minimize.tap()
    } else {
      XCUIDevice.shared.press(.home)
    }
    let background = NSPredicate { _, _ in app.state != .runningForeground }
    wait(for: [XCTNSPredicateExpectation(predicate: background, object: nil)], timeout: 10)
    let reads = try log.screenPaths().count
    let pollInBackground = log.screenReads(atLeast: reads + 1)
    pollInBackground.isInverted = true
    wait(for: [pollInBackground], timeout: 7)

    app.activate()
    // The read on returning, and a poll.
    wait(for: [log.screenReads(atLeast: reads + 2)], timeout: 8)
    XCTAssertEqual(try log.visits(), [0, reads])
  }

  // Opens a screenr-dev:// link and checks the screen it read, its title, and
  // its tab.
  @MainActor
  private func open(
    _ app: XCUIApplication,
    _ link: String,
    reads path: String,
    log: RequestLog,
    title: String,
    tab: String
  ) throws {
    let earlier = try log.screenPaths().count
    open(app, link)
    wait(for: [log.read(path, after: earlier)], timeout: 10)
    XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 10), title)
    XCTAssertTrue(app.tab(tab).isSelected, tab)
  }

  // The system delivers the link to the running app through onOpenURL.
  // `XCUIApplication.open(_:)` would relaunch the app instead.
  @MainActor
  private func open(_ app: XCUIApplication, _ link: String) {
    guard let url = URL(string: "screenr-dev://" + link) else {
      XCTFail("screenr-dev://\(link) is not a URL")
      return
    }
    XCUIDevice.shared.system.open(url)
  }
}
