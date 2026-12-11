import Foundation

// What a mentioned-in card's item is.
public enum MentionCardType: String, ServerEnum {
  case comment
  case post
  case review
  case reply
  case unknown
}

// A mentioned-in card on the page of a title that a title comment, post,
// review, or reply elsewhere mentions with #. `id` is the item's: an entry's
// ID, or a reply's, whose entry is `entryId`. `titleId` and `titleName` name
// the title the item is about, or are nil for a post, or a reply in one. The
// excerpt is the item's text with its mentions shown as names, cut as push
// excerpts are, and `spoiler` covers it. The card shows at `mentionedAt`,
// when the item first mentioned the title. It has no replies or reactions of
// its own.
public struct MentionCard: Codable, Hashable, Sendable, Identifiable {
  public let id: String
  public let itemType: MentionCardType
  public let entryId: String
  public let titleId: String?
  public let titleName: String?
  public let authorId: String
  public let username: String
  public let displayName: String
  public let photo: String?
  public let excerpt: String
  public let spoiler: Bool
  public let mentionedAt: Date

  // Where the item mentioned the title, after "Maya mentioned Severance":
  // "in a post", "in a comment on Harbor Lights", "in a reply about Harbor
  // Lights", "in a reply to a post", or "in a review of Harbor Lights".
  public var place: String {
    switch itemType {
    case .post:
      return "in a post"
    case .reply:
      guard let titleName else { return "in a reply to a post" }
      return "in a reply about \(titleName)"
    case .review:
      return "in a review of \(titleName ?? "")"
    case .comment, .unknown:
      return "in a comment on \(titleName ?? "")"
    }
  }

  // The item where it lives: its entry on its title page, or on the friends
  // feed for a post without a title, at the reply for a reply.
  public var destination: Destination {
    let reply = itemType == .reply ? id : nil
    guard let titleId else { return .feed(item: entryId, reply: reply) }
    return .title(id: titleId, item: entryId, reply: reply)
  }
}
