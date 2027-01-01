import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// The reader's place stays still through two changes that the feed shows one
// after the other in one turn of the main actor, the second before SwiftUI has
// scrolled the feed for the first. A UI test can't time a read for that, so this
// makes both in a window.
@MainActor
struct FeedPlaceTests {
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
}

// The fixture feed in a window, without the first of the reader's own entries.
@MainActor
private struct HostedFeed {
  let shown: ShownFeed
  let own: FeedItem
  private let window: UIWindow

  init() async throws {
    let file = RecordedPush.directory.appending(path: "screen/feed/default.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    let screen = try ScreenrJSON.decoder()
      .decode(
        Screen.self,
        from: JSONSerialization.data(withJSONObject: try #require(response["body"]))
      )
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
        feed: FeedModel(api: NoAPI(), refresh: {}),
        viewer: screen.user
      )
      .environment(ShellModel(api: NoAPI()))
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

  func scroll(to offset: CGFloat) async {
    window.descendants(UIScrollView.self).first?.contentOffset.y = offset
    await settle()
  }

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
