import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// The reader's place stays still through changes whose order a UI test can't
// time, which these make in a window. They run one at a time, since an open
// composer in one window takes focus and the keyboard from another's.
@Suite(.serialized)
@MainActor
struct FeedPlaceTests {
  // The feed shows one change after the other in one turn of the main actor, the
  // second before SwiftUI has scrolled the feed for the first.
  @Test(.timeLimit(.hang))
  func staysStillThroughTwoChangesAtOnce() async throws {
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
  @Test(.timeLimit(.hang))
  func staysStillAsAComposerMovesWithItsCard() async throws {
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

  // As the card moves, SwiftUI's own scroll to the caret takes the feed back to the
  // reader's place before the feed does, and then SwiftUI repeats its scroll to the
  // card's row. It does so only at times, so the test makes both scrolls itself.
  @Test(.timeLimit(.hang))
  func staysStillAsSwiftUIRepeatsItsScrollToTheCard() async throws {
    let feed = try await HostedFeed(textSize: .accessibility1)
    feed.model.open(.entry(HostedFeed.lastCard))
    try await feed.scrollToField()
    let place = try await feed.fieldAtRest()

    try feed.replaceLastHolder()
    let repeated = feed.repeatNextScroll(showingFieldAt: place)
    feed.render()
    await feed.settle()

    let moved = try await feed.fieldAtRest()
    #expect(repeated())
    #expect(abs(moved.minY - place.minY) < 1)
  }

  // A link opens the feed at an entry far down it, though the scroll there stops
  // short, at the end of what the list has loaded, and the content grows only as the
  // feed scrolls on. The list does so only at times, so the test ends it there itself.
  @Test(.timeLimit(.hang))
  func showsALinkedEntryAsTheContentEndsShort() async throws {
    let whole = try await HostedFeed(linkedTo: HostedFeed.farEntry)
    let place = try await whole.atRest { whole.menus }

    let feed = try await HostedFeed(linkedTo: HostedFeed.farEntry)
    let shortened = feed.endContentShort(by: 300)
    let menus = try await feed.atRest { feed.menus }

    #expect(shortened())
    #expect(!place.isEmpty)
    #expect(menus == place)
  }
}

// The fixture feed in a window, without the first of the reader's own entries.
@MainActor
private struct HostedFeed {
  // The reader's own card that the fixture shows last.
  static let lastCard = "e1989f51-e93f-414c-8ae3-30f8ac20f409"
  // An entry that the list doesn't load at the feed's top.
  static let farEntry = "e22cb5a7-a2dd-4582-8f62-db3e31f2761b"

  let shown: ShownFeed
  let model = FeedModel(api: NoAPI(), refresh: {})
  let own: FeedItem
  private let conversations: [[String: Any]]
  private let window: LaidOutWindow

  init(textSize: DynamicTypeSize = .large, linkedTo entry: String? = nil) async throws {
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
    let target = try entry.map {
      try JSONDecoder().decode(LinkTarget.self, from: JSONEncoder().encode(["item": $0]))
    }
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    window = LaidOutWindow(windowScene: scene)
    let host = AppearingHost(
      rootView: ShownFeedList(
        shown: shown,
        feed: model,
        viewer: screen.user,
        target: target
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

  // The field's place once it rests. After a field takes focus and the keyboard
  // starts to rise, UIKit scrolls its caret into view with an animation, which a
  // scroll made before then doesn't stop.
  func fieldAtRest() async throws -> CGRect {
    try #require(try await atRest { field })
  }

  // What `measure` gives once that has stayed the same for 60 frames, about a second.
  func atRest<Value: Equatable>(_ measure: () -> Value) async throws -> Value {
    let scene = try #require(window.windowScene)
    let (frames, frame) = AsyncStream.makeStream(
      of: Void.self,
      bufferingPolicy: .bufferingNewest(1)
    )
    let link = UIUpdateLink(windowScene: scene) { _, _ in frame.yield() }
    link.requiresContinuousUpdates = true
    link.isEnabled = true
    defer { link.isEnabled = false }
    var (value, still) = (measure(), 0)
    for await _ in frames {
      let last = value
      value = measure()
      still = value == last ? still + 1 : 0
      if still == 60 { break }
    }
    try Task.checkCancellation()
    return value
  }

  // Once the feed stops scrolling, takes it back by `distance`, and from then on ends
  // its content right beneath what it shows. Gives whether it has.
  func endContentShort(by distance: CGFloat) -> () -> Bool {
    var shortened = false
    window.laidOut = {
      guard let scrollView, !scrollView.isScrollAnimating else { return }
      window.laidOut = nil
      scrollView.contentOffset.y -= distance
      scrollView.endContentBeneathScreen()
      window.observations = [
        scrollView.observe(\.contentSize) { scrollView, _ in
          MainActor.assumeIsolated { scrollView.endContentBeneathScreen() }
        },
        scrollView.observe(\.contentOffset) { scrollView, _ in
          MainActor.assumeIsolated { scrollView.endContentBeneathScreen() }
        },
      ]
      shortened = true
    }
    return { shortened }
  }

  // Follows the next scroll that a layout makes with one that shows the field at
  // `place`, and then, from the main queue, with the same scroll again. Gives
  // whether it has done both.
  func repeatNextScroll(showingFieldAt place: CGRect) -> () -> Bool {
    var repeated = false
    let start = scrollView?.contentOffset
    window.laidOut = {
      guard let scrollView, let field, scrollView.contentOffset != start else { return }
      window.laidOut = nil
      let row = scrollView.contentOffset
      scrollView.contentOffset.y += field.minY - place.minY
      DispatchQueue.main.async {
        scrollView.contentOffset = row
        repeated = true
      }
    }
    return { repeated }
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

extension UIScrollView {
  // Ends the content right beneath what shows.
  fileprivate func endContentBeneathScreen() {
    let end = bounds.maxY - adjustedContentInset.bottom
    if contentSize.height != end { contentSize.height = end }
  }
}

// Tells a test of each layout that the feed asks for.
private final class LaidOutWindow: UIWindow {
  var laidOut: (() -> Void)?
  var observations: [NSKeyValueObservation] = []

  override func layoutIfNeeded() {
    super.layoutIfNeeded()
    laidOut?()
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
  let target: LinkTarget?

  var body: some View {
    FeedList(feed: feed, snapshot: shown.entries, viewer: viewer, target: target) {
      Color.clear.frame(height: shown.headerHeight)
    }
  }
}

private struct NoAPI: ScreenrAPI {
  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    throw APIError(kind: .notFound, message: nil, requestID: "request-1")
  }
}
