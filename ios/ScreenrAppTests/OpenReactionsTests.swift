import Foundation
import ScreenrKit
import SwiftUI
import Testing

@testable import Screenr

// An entry's open reactions, with who reacted, go when a read takes away the
// icon that opened them, as when its author flags spoilers or removes a review.
// The fixtures change neither while reactions are open.
@MainActor
struct OpenReactionsTests {
  enum Change: CaseIterable {
    case none
    case spoiler
    case removal
  }

  @Test(arguments: Change.allCases, [ConversationLook.standard, .circle])
  func showOnlyWithTheirIcon(change: Change, look: ConversationLook) throws {
    let entry = try entry(change)
    let feed = FeedModel(api: NoAPI(), refresh: {})
    let closed = height(of: entry, in: feed, look: look)
    feed.togglePicker(for: ReactionTarget(entry: entry.id))
    let open = height(of: entry, in: feed, look: look)
    switch change {
    case .none: #expect(open > closed)
    case .spoiler, .removal: #expect(open == closed)
    }
  }

  private func height(
    of entry: FeedEntry,
    in feed: FeedModel,
    look: ConversationLook
  ) -> CGFloat {
    Group {
      switch look {
      case .standard: EntryView(feed: feed, entry: entry, viewer: "user-alice")
      case .circle: CirclePost(feed: feed, entry: entry, viewer: "user-alice", top: TopPost())
      }
    }
    .environment(ShellModel(api: NoAPI()))
    .environment(\.conversationLook, look)
    .hostedSize(at: .large, in: 402)
    .height
  }

  // Cam's review, with two reactions and a reply, as a read after the change
  // sends it. A removed review without a reply leaves the feed.
  private func entry(_ change: Change) throws -> FeedEntry {
    let file = RecordedPush.directory.appending(path: "screen/feed/posts.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    let body = try #require(response["body"] as? [String: Any])
    let entries = try #require(body["conversations"] as? [[String: Any]])
    var review = try #require(entries.first)
    review["comments"] = try #require(
      entries.first { $0["id"] as? String == Self.commented }?["comments"]
    )
    switch change {
    case .none: break
    case .spoiler: review["spoiler"] = true
    case .removal:
      review["active"] = false
      review["body"] = ""
      review["rating"] = NSNull()
      review["reactions"] = [Any]()
    }
    let data = try JSONSerialization.data(withJSONObject: review)
    let item = try ScreenrJSON.decoder().decode(FeedItem.self, from: data)
    let layout = FeedLayout(snapshot: [item], accepted: nil, viewer: "user-alice")
    return try #require(layout.entries.first)
  }

  // Alice's post, which has a reply.
  private static let commented = "872a205a-bab2-48f8-8c27-b737397eb469"
}

// An entry sends nothing while it is only measured.
private struct NoAPI: ScreenrAPI {
  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    throw APIError(kind: .notFound, message: nil, requestID: "request-1")
  }
}
