import Foundation
import XCTest

// Launch arguments that run Screenr Dev against ScreenrKit's fixture API, an
// in-process stand-in for the server that answers from the checked-in
// fixtures. The app reads the fixtures from the Mac's file system, which the
// Simulator can read.
struct FixtureLaunch {
  enum Session: String {
    case signedIn
    case signedOut
    // A saved session the fixture API no longer accepts, as after it
    // expired, until the member signs in again.
    case expired
  }

  enum Appearance: String {
    case light
    case dark
  }

  enum Animations: String {
    case on
    case off

    var arguments: [String] { ["-ScreenrAnimations", rawValue] }
  }

  enum Profile: String {
    case complete
    // The viewer has no profile until a setup request succeeds.
    case pending
  }

  enum Terms: String {
    case agreed
    // The viewer hasn't agreed to the current terms until an agreement
    // request succeeds.
    case pending
  }

  enum AuditProbe: String {
    // Over every screen.
    case everyScreen
    // A row of Find a title's search results.
    case findResults
    // The bottom of the Notifications sheet, over the tab bar's place.
    case notificationsBottom
  }

  enum Push: String {
    // iOS's own notification permission and APNs registration, for pushes
    // that `SimulatorRelay` delivers.
    case system
  }

  enum Posters: String {
    // Nothing loads, so every poster shows its title's initial.
    case placeholders
    // Every title with a poster path shows a solid gray poster.
    case solid
    // The same in white, on which white text is hardest to read.
    case white
  }

  // What asking Safari for a saved invitation finds before the first
  // sign-in.
  enum Pickup: String {
    // Alice's invitation.
    case found
    // No invitation.
    case missing
    // The person declines iOS's prompt.
    case declined
  }

  // What the age check finds where the law requires it, in place of Apple's
  // Declared Age Range service. Without one, the law doesn't require it.
  enum Age: String {
    // 18 or older.
    case adult
    // 16 or 17.
    case minor
    // The person declines to share their age range.
    case declined
    // The service fails.
    case failing
  }

  // Which install source the required-update screen sees, in place of
  // StoreKit's `AppTransaction`. Without one, it asks the system.
  enum Install: String {
    case appStore
    case testFlight
  }

  // The fixtures the app reads, such as a copy from `directory(unread:)`.
  var fixtures = Self.directory
  // The member whose fixtures answer first, such as alice, nora, or pat.
  var viewer = "alice"
  var session = Session.signedIn
  var profile = Profile.complete
  var terms = Terms.agreed
  // Fixture names that answer first, such as "screen/feed/empty".
  var overrides: [String] = []
  // A fixture that answers every API request, such as "errors/update-required".
  var failure: String?
  // A link the app opens at launch, as if the system had delivered it, such as
  // "screenr-dev://titles/tv/201".
  var link: String?
  // A file where the fixture API writes a line for each API request.
  var requestLog: URL?
  // A content size category, such as "UICTContentSizeCategoryAccessibilityXXXL".
  var textSize: String?
  // The color scheme in place of the Simulator's, which changes for its apps
  // only after it restarts.
  var appearance: Appearance?
  // The time that activity's times show against, in place of the clock's. Two
  // days after the fixtures' activity, it shows them as dates without a year.
  var time = "2026-10-15T12:00:00Z"
  // UIKit's animations. XCTest waits for each to end before and after every
  // step, and can miss one's end as the keyboard rises, after which each step
  // of that launch takes a minute. Turn them on only for a test of what
  // happens while something moves.
  var animations = Animations.off
  // A notification the app opens at launch, as if the member had tapped its
  // push, such as "19".
  var pushTap: String?
  // The notification permission the app finds, in place of the fixture
  // API's own.
  var push: Push?
  // Fixtures that answer the app's reads once the test sends them.
  var update: FixtureUpdate?
  // An outage that fails the app's requests while the test holds it.
  var outage: FixtureOutage?
  // Requests that wait while the test holds them, such as a photo upload.
  var holds: FixtureHolds?
  var posters = Posters.placeholders
  // Without one, the app never asks Safari for an invitation.
  var pickup: Pickup?
  // Where the app shows faint, cut-off text, which the audit must fail.
  var auditProbe: AuditProbe?
  var age: Age?
  var install: Install?

  static let directory = URL(filePath: #filePath)
    .deletingLastPathComponent()  // ScreenrUITests
    .deletingLastPathComponent()  // ios
    .appending(path: "ScreenrKit/Fixtures", directoryHint: .isDirectory)

  // A copy of the fixtures whose every screen has `unread` unread
  // notifications, for a count that none of the recorded ones has. The caller
  // removes it.
  static func directory(unread: Int) throws -> URL {
    let copy = try copyOfFixtures()
    let screens = copy.appending(path: "screen", directoryHint: .isDirectory)
    for name in try FileManager.default.subpathsOfDirectory(atPath: screens.path())
    where name.hasSuffix(".json") {
      let file = screens.appending(path: name)
      let screen = try String(contentsOf: file, encoding: .utf8)
      try screen.replacing(/"unreadNotifications": \d+/, with: "\"unreadNotifications\": \(unread)")
        .write(to: file, atomically: true, encoding: .utf8)
    }
    return copy
  }

  // A copy of the fixtures whose Settings offers only the first five streaming
  // services, which fit on the screen. The caller removes it.
  static func directoryWithFiveServices() throws -> URL {
    let copy = try copyOfFixtures()
    let file = copy.appending(path: "screen/account/default.json")
    let screen = try String(contentsOf: file, encoding: .utf8)
    try screen.replacing(/("services": \[(?:[^}]*\}){5})[^\]]*/) { $0.output.1 }
      .write(to: file, atomically: true, encoding: .utf8)
    return copy
  }

  // A copy of the fixtures whose movie page, `screen/title/movie`, has no
  // `credits`, as from a server older than the cast and crew row. The caller
  // removes it.
  static func directoryWithoutCredits() throws -> URL {
    let copy = try copyOfFixtures()
    let file = copy.appending(path: "screen/title/movie.json")
    let screen = try String(contentsOf: file, encoding: .utf8)
    let older = screen.replacing(/"credits": \[[^\]]*\],\s*/, with: "")
    guard older != screen else { throw CocoaError(.fileReadCorruptFile) }
    try older.write(to: file, atomically: true, encoding: .utf8)
    return copy
  }

  // A copy of the fixtures whose new post in `incoming` is Alice's own, which
  // shows without New activity. The caller removes it.
  static func directoryWithOwnPost(in incoming: String = "profile/incoming") throws -> URL {
    let copy = try copyOfFixtures()
    let file = copy.appending(path: "screen/\(incoming).json")
    let screen = try String(contentsOf: file, encoding: .utf8)
    let own = screen.replacing(
      "\"owner_id\": \"user-ben\"",
      with: "\"owner_id\": \"user-alice\"",
      maxReplacements: 1
    )
    guard own != screen else { throw CocoaError(.fileReadCorruptFile) }
    try own.write(to: file, atomically: true, encoding: .utf8)
    return copy
  }

  // A copy of the fixtures where Ben has no top 10 or friends, so his profile's
  // first entry shows its Comment without a scroll, and where he also replies
  // to that entry in `screen/profile/incoming`. The caller removes it.
  static func directoryWithShortProfile() throws -> URL {
    let copy = try copyOfFixtures()
    for name in ["profile/friend", "profile/incoming"] {
      try edit(name, in: copy) { body in
        guard var profile = body["profile"] as? [String: Any],
          var entries = body["conversations"] as? [[String: Any]],
          let index = entries.firstIndex(where: { $0["id"] as? String == FeedFixture.benRecommend }
          ),
          var comments = entries[index]["comments"] as? [[String: Any]],
          var reply = comments.last
        else { throw CocoaError(.fileReadCorruptFile) }
        profile["friends"] = [Any]()
        body["profile"] = profile
        body["topTen"] = [Any]()
        guard name == "profile/incoming" else { return }
        reply["id"] = "100"
        reply["root_id"] = NSNull()
        comments.append(reply)
        entries[index]["comments"] = comments
        body["conversations"] = entries
      }
    }
    return copy
  }

  // A copy of the fixtures whose `screen/title/incoming` is the movie page,
  // `screen/title/movie`, after Ben comments on the movie, or Alice, whose posts
  // all get the ID of that comment. With `linked`, a link opened both at that
  // entry. The caller removes it.
  static func directoryWithTitleActivity(
    by owner: String = "user-ben",
    linked: String? = nil
  ) throws -> URL {
    let copy = try copyOfFixtures()
    if let linked {
      try edit("title/movie", in: copy) { body in
        body["target"] = ["item": linked, "reply": NSNull()]
      }
    }
    var comment: [String: Any]?
    try edit("profile/incoming", in: copy) { body in
      comment = (body["conversations"] as? [[String: Any]])?.first
    }
    try edit("title/movie", as: "title/incoming", in: copy) { body in
      guard var entries = body["conversations"] as? [[String: Any]], var comment else {
        throw CocoaError(.fileReadCorruptFile)
      }
      comment["owner_id"] = owner
      comment["item_type"] = "comment"
      comment["title_id"] = "movie:101"
      entries.insert(comment, at: 0)
      body["conversations"] = entries
    }
    return copy
  }

  // A copy of the fixtures whose `incoming`, such as "feed/incoming", is
  // `screen`, such as "feed/default", after Alice comments on `entry`, which
  // moves it to the top. The caller removes it.
  static func directoryWithOwnReply(to entry: String, in screen: String, as incoming: String)
    throws -> URL
  {
    let copy = try copyOfFixtures()
    var reply: [String: Any]?
    try edit("feed/default", in: copy) { body in
      let entries = body["conversations"] as? [[String: Any]]
      let comments = entries?.flatMap { $0["comments"] as? [[String: Any]] ?? [] }
      reply = comments?.first { $0["id"] as? String == "4" }
    }
    try edit(screen, as: incoming, in: copy) { body in
      guard var entries = body["conversations"] as? [[String: Any]],
        let index = entries.firstIndex(where: { $0["id"] as? String == entry }),
        var comments = entries[index]["comments"] as? [[String: Any]], var reply
      else { throw CocoaError(.fileReadCorruptFile) }
      reply["id"] = "100"
      reply["root_id"] = NSNull()
      reply["addressed_username"] = NSNull()
      reply["created_at"] = "2026-10-13T12:30:00.000000+00:00"
      comments.append(reply)
      entries[index]["comments"] = comments
      entries[index]["visible_activity"] = "2026-10-13T12:30:00.000Z"
      body["conversations"] = entries
    }
    return copy
  }

  // A copy of the fixtures whose friends feed a link opened at `entry`, or at a
  // reply in it. The caller removes it.
  static func directoryWithFeed(linked entry: String, reply: String? = nil) throws -> URL {
    let copy = try copyOfFixtures()
    try edit("feed/default", in: copy) { body in
      body["target"] = ["item": entry, "reply": reply.map { $0 as Any } ?? NSNull()]
    }
    return copy
  }

  // A copy of the fixtures whose `screen/feed/incoming` is the friends feed after
  // Ben answers his own comment 3 beneath `FeedFixture.aliceComment` once more,
  // as 101. The caller removes it.
  static func directoryWithNestedReply() throws -> URL {
    let copy = try copyOfFixtures()
    try addNestedReply(to: "feed/default", as: "feed/incoming", in: copy)
    return copy
  }

  // Writes `incoming` in a copy of the fixtures: `screen` with that reply.
  static func addNestedReply(to screen: String, as incoming: String, in copy: URL) throws {
    try edit(screen, as: incoming, in: copy) { body in
      guard var entries = body["conversations"] as? [[String: Any]],
        let index = entries.firstIndex(where: { $0["id"] as? String == FeedFixture.aliceComment }),
        var comments = entries[index]["comments"] as? [[String: Any]],
        var reply = comments.first(where: { $0["id"] as? String == "5" })
      else { throw CocoaError(.fileReadCorruptFile) }
      reply["id"] = "101"
      comments.append(reply)
      entries[index]["comments"] = comments
      body["conversations"] = entries
    }
  }

  // Changes what a screen's fixture in a copy answers, or writes the changed
  // one as another fixture.
  static func edit(
    _ name: String,
    as other: String? = nil,
    in copy: URL,
    change: (inout [String: Any]) throws -> Void
  ) throws {
    let screens = copy.appending(path: "screen", directoryHint: .isDirectory)
    let data = try Data(contentsOf: screens.appending(path: "\(name).json"))
    guard var fixture = try JSONSerialization.jsonObject(with: data) as? [String: Any],
      var response = fixture["response"] as? [String: Any],
      var body = response["body"] as? [String: Any]
    else { throw CocoaError(.fileReadCorruptFile) }
    try change(&body)
    response["body"] = body
    // Its own, since the app keeps the page it has when the ETag is the same.
    response["etag"] = "\"\(UUID().uuidString)\""
    fixture["response"] = response
    try JSONSerialization.data(withJSONObject: fixture)
      .write(to: screens.appending(path: "\(other ?? name).json"))
  }

  static func copyOfFixtures() throws -> URL {
    let copy = FileManager.default.temporaryDirectory
      .appending(path: "fixtures-\(UUID().uuidString)", directoryHint: .isDirectory)
    try FileManager.default.copyItem(at: directory, to: copy)
    return copy
  }

  var arguments: [String] {
    var arguments = [
      "-ScreenrFixtures", fixtures.path(), "-ScreenrFixtureViewer", viewer,
      "-ScreenrFixtureSession", session.rawValue, "-ScreenrFixtureProfile", profile.rawValue,
      "-ScreenrFixtureTerms", terms.rawValue,
    ]
    for name in overrides { arguments += ["-ScreenrFixtureOverride", name] }
    if let failure { arguments += ["-ScreenrFixtureFailure", failure] }
    if let requestLog { arguments += ["-ScreenrFixtureLog", requestLog.path()] }
    if let link { arguments += ["-ScreenrOpenURL", link] }
    if let textSize { arguments += ["-UIPreferredContentSizeCategoryName", textSize] }
    if let appearance { arguments += ["-ScreenrAppearance", appearance.rawValue] }
    arguments += ["-ScreenrTime", time]
    arguments += animations.arguments
    if let pushTap { arguments += ["-ScreenrPushTap", pushTap] }
    if let push { arguments += ["-ScreenrFixturePush", push.rawValue] }
    arguments += ["-ScreenrFixturePosters", posters.rawValue]
    if let auditProbe { arguments += ["-ScreenrAuditProbe", auditProbe.rawValue] }
    if let update {
      for name in update.fixtures { arguments += ["-ScreenrFixtureUpdate", name] }
      arguments += ["-ScreenrFixtureUpdateSignal", update.signal.path()]
    }
    if let outage { arguments += ["-ScreenrFixtureOutageSignal", outage.signal.path()] }
    if let holds { arguments += ["-ScreenrFixtureHolds", holds.directory.path()] }
    if let pickup { arguments += ["-ScreenrFixturePickup", pickup.rawValue] }
    if let age { arguments += ["-ScreenrFixtureAge", age.rawValue] }
    if let install { arguments += ["-ScreenrFixtureInstall", install.rawValue] }
    return arguments
  }
}

// Fixtures that answer before any other once the test sends them, such as
// "screen/feed/incoming", so the app's next read, such as a poll, brings new
// activity at a moment the test chooses.
struct FixtureUpdate {
  let fixtures: [String]
  // The file whose creation tells the fixture API to send the update.
  let signal: URL

  init(_ fixtures: String...) {
    self.fixtures = fixtures
    signal = FileManager.default.temporaryDirectory
      .appending(path: "update-\(UUID().uuidString)")
  }

  func send(file: StaticString = #filePath, line: UInt = #line) {
    do {
      try Data().write(to: signal)
    } catch {
      XCTFail("Could not create \(signal.path()): \(error)", file: file, line: line)
    }
  }
}

// An outage the test begins and ends, such as to fail a poll beneath a
// sheet: meanwhile every API request gets a 502, as during a deploy.
struct FixtureOutage {
  // The file whose existence fails the requests.
  let signal = FileManager.default.temporaryDirectory
    .appending(path: "outage-\(UUID().uuidString)")

  func begin(file: StaticString = #filePath, line: UInt = #line) {
    do {
      try Data().write(to: signal)
    } catch {
      XCTFail("Could not create \(signal.path()): \(error)", file: file, line: line)
    }
  }

  func end(file: StaticString = #filePath, line: UInt = #line) {
    do {
      try FileManager.default.removeItem(at: signal)
    } catch {
      XCTFail("Could not remove \(signal.path()): \(error)", file: file, line: line)
    }
  }
}

// Requests that wait while the test holds them, so a change stays in flight,
// such as through a failed read beneath it, until the test releases them.
struct FixtureHolds {
  // Where a file at a request's path, such as `api/screenr/photo`, holds it.
  let directory = FileManager.default.temporaryDirectory
    .appending(path: "holds-\(UUID().uuidString)", directoryHint: .isDirectory)

  // Holds the app's requests to `path`, such as "/api/screenr/photo" or
  // "/api/auth/link-social", until `release(_:)`.
  func hold(_ path: String, file: StaticString = #filePath, line: UInt = #line) {
    let held = signal(for: path)
    do {
      try FileManager.default.createDirectory(
        at: held.deletingLastPathComponent(),
        withIntermediateDirectories: true
      )
      try Data().write(to: held)
    } catch {
      XCTFail("Could not create \(held.path()): \(error)", file: file, line: line)
    }
  }

  // Lets the held requests to `path`, and later ones, answer.
  func release(_ path: String, file: StaticString = #filePath, line: UInt = #line) {
    let held = signal(for: path)
    do {
      try FileManager.default.removeItem(at: held)
    } catch {
      XCTFail("Could not remove \(held.path()): \(error)", file: file, line: line)
    }
  }

  private func signal(for path: String) -> URL {
    directory.appending(path: path.drop { $0 == "/" })
  }
}

extension XCUIApplication {
  @MainActor
  func launch(with fixtures: FixtureLaunch) {
    Self.answerLatePrompt()
    launchArguments += fixtures.arguments
    launch()
    if fixtures.push == .system, let requestLog = fixtures.requestLog {
      awaitPermission(log: RequestLog(file: requestLog))
    }
  }
}
