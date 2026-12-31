import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// An entry's open ⋯ menu stays as it is while the feed beneath it changes.
// SwiftUI replaces the open menu's list when it renders the menu again, and a
// tap in progress on the old list does nothing. A UI test can't time a tap for
// that, so these tests open the menu in a window and look for the same list
// after each change. They need the test plan's AG_ASYNC_LAYOUTS: without it,
// SwiftUI on a busy Mac finds equal inputs different at first, and renders the
// menu again.
@MainActor
@Suite(.serialized)
struct EntryMenuTests {
  // The start of a minute moves only the feed's times.
  @Test func staysOpenAsTheTimesMoveOn() async throws {
    let feed = try await HostedFeed()
    let list = try await feed.openMenu()
    let post = try feed.firstPost()

    await feed.nextMinute()

    #expect(feed.menuList === list)
    #expect(try feed.firstPost() != post)
  }

  // `HostedFeed` sets when its minutes start. The app's start with the clock's.
  @Test func timesFollowTheClock() {
    let now = Date.now
    let minutes = EnvironmentValues().minutes.entries(from: now, mode: .normal)
    let clock = EveryMinuteTimelineSchedule().entries(from: now, mode: .normal)
    #expect(Array(minutes.prefix(3)) == Array(clock.prefix(3)))
  }

  enum Change: CaseIterable {
    case anotherEntry
    case itsReactions
  }

  // A read that changes nothing the menu shows leaves its list alone. One that
  // changes what it shows replaces the list.
  @Test(arguments: Change.allCases)
  func staysOpenThroughARead(_ change: Change) async throws {
    let feed = try await HostedFeed()
    let list = try await feed.openMenu()

    try await feed.read { entries in
      switch change {
      case .anotherEntry: entries[1]["display_name"] = "Zoe Quill"
      case .itsReactions:
        entries[0]["reactions"] = [["kind": "like", "count": 3, "reacted": false]]
      }
    }

    #expect(feed.menuList === list)
    #expect(feed.menuLabels == ["Recommend", "Rate or review", "Share"])

    try await feed.read { $0[0]["viewer_recommended"] = true }

    #expect(feed.menuList !== list)
    #expect(feed.menuLabels == ["Recommended", "Rate or review", "Share"])
  }
}

// The friends feed in a window, with two entries, the first three minutes old.
@MainActor
private struct HostedFeed {
  private let api: ScriptedFeed
  private let shell: ShellModel
  private let window: UIWindow
  // Each read that changed the feed.
  private let reads: AsyncStream<Void>
  private let minutes: AsyncStream<Void>

  init() async throws {
    api = try ScriptedFeed()
    let (reads, read) = AsyncStream.makeStream(of: Void.self)
    self.reads = reads
    shell = ShellModel(api: api, onScreen: { _ in read.yield() })
    shell.appActivityChanged(true)
    // Only a minute that starts while a test waits for one counts.
    let (minutes, minute) = AsyncStream.makeStream(
      of: Void.self,
      bufferingPolicy: .bufferingNewest(0)
    )
    self.minutes = minutes
    // The next minute starts in 5 seconds, soon after a test opens the menu,
    // where the clock's can take a whole one. A test that isn't waiting by then
    // gets the one after.
    let schedule = PeriodicTimelineSchedule(from: .now.addingTimeInterval(5 - 60), by: 60)
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    window = UIWindow(windowScene: scene)
    let host = AppearingHost(
      rootView: NavigationStack {
        DestinationView(.feed())
          // Within the stack, so it updates together with the feed's times. The
          // stack's screens update apart from what is around it.
          .overlay {
            // Straight in the host, it can start a minute off the main thread,
            // where a closure on the main actor crashes the tests.
            TimelineView(schedule) { @Sendable context in
              Color.clear.onChange(of: context.date) { minute.yield() }
            }
          }
      }
      .environment(shell)
      .environment(\.screenrAPI, api)
      .environment(\.minutes, schedule)
    )
    window.rootViewController = host
    window.makeKeyAndVisible()
    // UIKit warns about a window that goes away before its content appears.
    await host.waitUntilItAppears()
    await showRead()
  }

  // Opens the first entry's menu, and gives its list.
  func openMenu() async throws -> UICollectionView {
    await window.openMenu(of: try menuButton())
    return try #require(menuList)
  }

  var menuList: UICollectionView? { window.descendants(UICollectionView.self).first }

  var menuLabels: [String] {
    menuList?.descendants(UILabel.self).compactMap(\.text) ?? []
  }

  // Waits until the feed shows the next minute.
  func nextMinute() async {
    for await _ in minutes { break }
    window.layoutIfNeeded()
  }

  // Reads the feed again, as when a push arrives, with changes to its entries.
  func read(_ change: (inout [[String: Any]]) -> Void) async throws {
    try api.change(change)
    shell.refreshLiveReads()
    await showRead()
  }

  // Waits for the next read, then renders what it changed. The feed shows a read
  // in a task that rendering it starts, so this waits for a later one.
  private func showRead() async {
    for await _ in reads { break }
    window.layoutIfNeeded()
    await Task { window.layoutIfNeeded() }.value
  }

  // A picture of the first post, from its menu down to the next post's, left of
  // both. Only its time, at its foot, changes by itself. SwiftUI draws its text
  // without a view that names it.
  func firstPost() throws -> Data {
    let feed = try #require(window.descendants(UIScrollView.self).first)
    let menus = menuButtons.map { $0.convert($0.bounds, to: feed) }
    let (first, next) = (try #require(menus.first), try #require(menus.dropFirst().first))
    let post = CGRect(x: 0, y: first.minY, width: first.minX, height: next.minY - first.minY)
    let picture = UIGraphicsImageRenderer(bounds: post)
      .image { _ in
        feed.drawHierarchy(in: feed.bounds, afterScreenUpdates: true)
      }
    return try #require(picture.pngData())
  }

  private func menuButton() throws -> UIButton { try #require(menuButtons.first) }

  // Each post's ⋯, from the top.
  private var menuButtons: [UIButton] {
    window.descendants(UIButton.self)
      .filter(\.showsMenuAsPrimaryAction)
      .sorted { $0.convert($0.bounds, to: nil).minY < $1.convert($1.bounds, to: nil).minY }
  }
}

// Answers each read with the fixture feed's first two entries, as changed.
@MainActor
private final class ScriptedFeed: ScreenrAPI {
  private var body: [String: Any]
  private var screen: Screen

  init() throws {
    let file = RecordedPush.directory.appending(path: "screen/feed/default.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    body = try #require(response["body"] as? [String: Any])
    screen = try Self.decode(body)
    try change { entries in
      entries.removeSubrange(2...)
      for (index, minutes) in [3.0, 60].enumerated() {
        let time = Date.now.addingTimeInterval(-60 * minutes)
          .formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        entries[index]["activity_at"] = time
        entries[index]["visible_activity"] = time
      }
    }
  }

  func change(_ change: (inout [[String: Any]]) -> Void) throws {
    var entries = try #require(body["conversations"] as? [[String: Any]])
    change(&entries)
    body["conversations"] = entries
    screen = try Self.decode(body)
  }

  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    guard let screen = await screen as? Response else {
      throw APIError(kind: .notFound, message: nil, requestID: "request-1")
    }
    return screen
  }

  private static func decode(_ body: [String: Any]) throws -> Screen {
    try ScreenrJSON.decoder()
      .decode(Screen.self, from: JSONSerialization.data(withJSONObject: body))
  }
}
