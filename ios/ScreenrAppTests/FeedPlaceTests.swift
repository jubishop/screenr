import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// The reader's place stays still through changes whose order a UI test can't
// time, which these make in a window.
@MainActor
struct FeedPlaceTests {
  // The feed shows one change after the other in one turn of the main actor, the
  // second before SwiftUI has scrolled the feed for the first.
  @Test func staysStillThroughTwoChangesAtOnce() async throws {
    let feed = try await HostedFeed()
    await feed.scroll(to: 500)
    let menus = feed.menus

    // Each starts a task that keeps the place: what shows above the entries
    // grows, and the reader's own entry shows at once, above the place.
    feed.shown.headerHeight = 100
    feed.render()
    feed.shown.entries.insert(feed.own, at: 0)
    feed.render()
    await feed.settle()

    #expect(!menus.isEmpty)
    #expect(feed.menus == menus)
  }

  // A new holder moves the reader's card from the feed's end to its top, as they
  // write a reply there. The list takes the composer out and puts it back with
  // focus, which doesn't count as the reader opening it.
  @Test func staysStillAsAComposerMovesWithItsCard() async throws {
    let feed = try await HostedFeed(textSize: .accessibility5)
    feed.model.open(.entry(HostedFeed.lastCard))
    try await feed.scrollToField()
    let opened = try await feed.fieldAtRest()
    await feed.scroll(by: opened.maxY - 60)
    let place = try await feed.fieldAtRest()
    #expect(place.maxY < 100)

    try feed.replaceLastHolder()
    feed.render()
    await feed.settle()

    let moved = try await feed.fieldAtRest()
    #expect(abs(moved.minY - place.minY) < 1)
  }
}

// The fixture feed in a window, without the first of the reader's own entries.
@MainActor
private struct HostedFeed {
  // The reader's own card that the fixture shows last.
  static let lastCard = "e1989f51-e93f-414c-8ae3-30f8ac20f409"

  let shown: ShownFeed
  let model = FeedModel(api: NoAPI(), refresh: {})
  let own: FeedItem
  private let conversations: [[String: Any]]
  private let window: UIWindow

  init(textSize: DynamicTypeSize = .large) async throws {
    let file = RecordedPush.directory.appending(path: "screen/feed/default.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    let body = try #require(response["body"] as? [String: Any])
    conversations = try #require(body["conversations"] as? [[String: Any]])
    let screen = try ScreenrJSON.decoder()
      .decode(Screen.self, from: JSONSerialization.data(withJSONObject: body))
    guard case .feed(let page) = screen.content else { throw CocoaError(.coderInvalidValue) }
    let own = try #require(page.conversations.first { $0.ownerId == screen.user.userId })
    self.own = own
    shown = ShownFeed(entries: page.conversations.filter { $0 != own })
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    window = UIWindow(windowScene: scene)
    let host = AppearingHost(
      rootView: ShownFeedList(
        shown: shown,
        feed: model,
        viewer: screen.user
      )
      .environment(ShellModel(api: NoAPI()))
      .dynamicTypeSize(textSize)
    )
    window.rootViewController = host
    window.makeKeyAndVisible()
    // UIKit warns about a window that goes away before its content appears.
    await host.waitUntilItAppears()
    await settle()
  }

  // How far down the window each entry's ⋯ on the screen is, in whole points.
  var menus: [CGFloat] {
    window.descendants(UIButton.self)
      .filter(\.showsMenuAsPrimaryAction)
      .map { $0.convert($0.bounds, to: nil).minY.rounded() }
      .filter { (0..<window.bounds.height).contains($0) }
      .sorted()
  }

  // Where the open composer's field is in the window, while the list has it.
  var field: CGRect? {
    window.descendants(UITextView.self).first.map { $0.convert($0.bounds, to: nil) }
  }

  func scroll(to offset: CGFloat) async {
    scrollView?.contentOffset.y = offset
    await settle()
  }

  func scroll(by distance: CGFloat) async {
    await scroll(to: (scrollView?.contentOffset.y ?? 0) + distance)
  }

  // Scrolls until the list loads the open composer.
  func scrollToField() async throws {
    for _ in 0..<100 where field == nil { await scroll(by: 300) }
    try #require(field != nil)
  }

  // The field's place once it has stayed there for a second. After a field takes
  // focus and the keyboard starts to rise, UIKit scrolls its caret into view with an
  // animation, which a scroll made before then doesn't stop.
  func fieldAtRest() async throws -> CGRect {
    var (place, still) = (field, 0)
    for _ in 0..<200 where still < 20 {
      try await Task.sleep(for: .milliseconds(50))
      still = field == place ? still + 1 : 0
      place = field
    }
    try #require(still == 20, "The field never came to rest")
    return try #require(place)
  }

  // Has a new entry, the newest, hold the last card, with the old one in it.
  func replaceLastHolder() throws {
    guard var holder = conversations.first(where: { $0["id"] as? String == Self.lastCard }) else {
      throw CocoaError(.fileReadCorruptFile)
    }
    let time = "2026-10-13T12:30:00.000Z"
    let old: [String: Any] = [
      "id": Self.lastCard, "item_type": holder["item_type"] ?? "", "status": NSNull(),
      "rating": NSNull(), "body": NSNull(), "mentions": [Any](), "spoiler": false,
      "edited": false, "top_ten_rank": NSNull(), "top_ten_added": false,
    ]
    holder["id"] = "00000000-0000-4000-8000-000000000002"
    holder["activity_at"] = time
    holder["visible_activity"] = time
    holder["combined"] = (holder["combined"] as? [Any] ?? []) + [old]
    let item = try ScreenrJSON.decoder()
      .decode(FeedItem.self, from: JSONSerialization.data(withJSONObject: holder))
    shown.entries = shown.entries.map { $0.id == Self.lastCard ? item : $0 }
  }

  private var scrollView: UIScrollView? { window.descendants(UIScrollView.self).first }

  // Renders what has changed, which starts the task that keeps the place.
  func render() { window.layoutIfNeeded() }

  // Waits for those tasks, each of which can start another, and renders what they
  // changed.
  func settle() async {
    for _ in 0..<4 { await Task {}.value }
    window.layoutIfNeeded()
  }
}

@MainActor
@Observable
private final class ShownFeed {
  var entries: [FeedItem]
  var headerHeight = 50.0

  init(entries: [FeedItem]) { self.entries = entries }
}

private struct ShownFeedList: View {
  let shown: ShownFeed
  let feed: FeedModel
  let viewer: Person

  var body: some View {
    FeedList(feed: feed, snapshot: shown.entries, viewer: viewer) {
      Color.clear.frame(height: shown.headerHeight)
    }
  }
}

private struct NoAPI: ScreenrAPI {
  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    throw APIError(kind: .notFound, message: nil, requestID: "request-1")
  }
}
