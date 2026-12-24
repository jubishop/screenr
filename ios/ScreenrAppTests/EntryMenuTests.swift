import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// An entry's open ⋯ menu stays as it is while the feed beneath it changes.
// SwiftUI replaces the open menu's list when it renders the menu again, and a
// tap in progress on the old list does nothing. A UI test can't time a tap for
// that, so these tests open the menu in a window and look for the same list
// after each change.
@MainActor
@Suite(.serialized)
struct EntryMenuTests {
  // The start of a minute moves only the feed's times.
  @Test(.timeLimit(.minutes(3)))
  func staysOpenAsTheTimesMoveOn() async throws {
    let feed = try await HostedFeed()
    let list = try await feed.openMenu()
    let time = try feed.authorLine()

    try await feed.nextMinute()

    #expect(feed.menuList === list)
    #expect(try feed.authorLine() != time)
  }

  enum Change: CaseIterable {
    case anotherEntry
    case itsReactions
  }

  // A read that changes nothing the menu shows leaves it open as it is. One
  // that changes what it shows still reaches it.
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

    #expect(feed.menuLabels == ["Recommended", "Rate or review", "Share"])
  }
}

// The friends feed in a window, with two entries, the first three minutes old.
@MainActor
private struct HostedFeed {
  private let api: ScriptedFeed
  private let shell: ShellModel
  private let window: UIWindow
  private let minutes: AsyncStream<Void>

  init() async throws {
    api = try ScriptedFeed()
    shell = ShellModel(api: api)
    shell.appActivityChanged(true)
    // Only a minute that starts while a test waits for one counts.
    let (minutes, minute) = AsyncStream.makeStream(
      of: Void.self,
      bufferingPolicy: .bufferingNewest(0)
    )
    self.minutes = minutes
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(
      rootView: NavigationStack { DestinationView(.feed()) }
        .environment(shell)
        .environment(\.screenrAPI, api)
        .overlay {
          TimelineView(.everyMinute) { context in
            Color.clear.onChange(of: context.date) { minute.yield() }
          }
        }
    )
    window.makeKeyAndVisible()
    try await settle()
  }

  // Opens the first entry's menu, early enough in a minute that the next one
  // doesn't start before the test waits for it.
  func openMenu() async throws -> UICollectionView {
    if Date.now.timeIntervalSince1970.truncatingRemainder(dividingBy: 60) > 50 {
      try await nextMinute()
    }
    try menuButton().performPrimaryAction()
    try await settle()
    return try #require(menuList)
  }

  var menuList: UICollectionView? { window.descendants(UICollectionView.self).first }

  var menuLabels: [String] {
    menuList?.descendants(UILabel.self).compactMap(\.text) ?? []
  }

  // Waits until the feed shows the next minute.
  func nextMinute() async throws {
    for await _ in minutes { break }
    try await settle()
  }

  // Reads the feed again, as when a push arrives, with changes to its entries.
  func read(_ change: (inout [[String: Any]]) -> Void) async throws {
    try api.change(change)
    shell.refreshLiveReads()
    try await settle()
  }

  // A picture of the first entry's author line, which ends with its time,
  // since SwiftUI draws its text without a view that names it.
  func authorLine() throws -> Data {
    let feed = try #require(window.descendants(UIScrollView.self).first)
    let button = try menuButton()
    var line = button.convert(button.bounds, to: feed)
    line = CGRect(x: 0, y: line.minY, width: line.minX, height: line.height)
    let picture = UIGraphicsImageRenderer(bounds: line)
      .image { _ in
        feed.drawHierarchy(in: feed.bounds, afterScreenUpdates: false)
      }
    return try #require(picture.pngData())
  }

  private func menuButton() throws -> UIButton {
    try #require(window.descendants(UIButton.self).first { $0.showsMenuAsPrimaryAction })
  }

  // Neither UIKit nor SwiftUI tells when it has shown a change.
  private func settle() async throws {
    try await Task.sleep(for: .seconds(1))
  }
}

extension UIView {
  // The views of a kind beneath this one, from the front of each branch's
  // order to its end.
  fileprivate func descendants<Kind: UIView>(_ kind: Kind.Type) -> [Kind] {
    subviews.flatMap { view in
      (view as? Kind).map { [$0] } ?? view.descendants(kind)
    }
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
