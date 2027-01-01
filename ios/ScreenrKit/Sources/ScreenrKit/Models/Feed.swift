import Foundation

// Feed entries, their discussions, and reactions.

public enum ItemType: String, ServerEnum {
  case recommended
  case wantToWatch = "want_to_watch"
  case earlier
  case comment
  case progress
  case review
  // A discussion post without a title.
  case post
  // A profile top 10 addition or move.
  case topTen = "top_ten"
  case unknown
}

public enum ReactionKind: String, ServerEnum {
  case like
  case love
  case care
  case haha
  case wow
  case sad
  case angry
  case unknown
}

public struct ReactionSummary: Codable, Hashable, Sendable {
  public let kind: ReactionKind
  public let count: Int
  // Whether the viewer chose this reaction.
  public let reacted: Bool
  // Everyone it counts, from the latest to choose it. Nil from a server
  // without names.
  public let people: [Person]?
}

public enum MentionType: String, ServerEnum {
  case member
  case title
  case unknown
}

// A friend mentioned with @, or a title with #, in a body: where the
// friend's or title's name is, in UTF-16 code units, and whose profile or
// which title page it opens. A type this build doesn't know, which may lack
// a member or title, shows as plain text.
public struct Mention: Codable, Hashable, Sendable {
  public let type: MentionType
  public let start: Int
  public let length: Int
  public let userId: String?
  public let username: String?
  // Nil, like every newer field's, from a server without title mentions.
  public let titleId: String?

  public init(start: Int, length: Int, userId: String, username: String) {
    self.init(type: .member, start: start, length: length, userId: userId, username: username)
  }

  public init(start: Int, length: Int, titleId: String) {
    self.init(type: .title, start: start, length: length, titleId: titleId)
  }

  init(
    type: MentionType,
    start: Int,
    length: Int,
    userId: String? = nil,
    username: String? = nil,
    titleId: String? = nil
  ) {
    self.type = type
    self.start = start
    self.length = length
    self.userId = userId
    self.username = username
    self.titleId = titleId
  }
}

// A reply in an entry's discussion. A removed comment keeps its place with
// empty text, and an unavailable one, such as a blocked member's, has no author.
public struct Comment: Codable, Hashable, Sendable, Identifiable {
  public let id: String
  public let authorId: String?
  public let username: String?
  public let displayName: String?
  public let photo: String?
  public let body: String
  // Nil, like every newer field's, from a server without it.
  public let mentions: [Mention]?
  public let spoiler: Bool
  // The top-level comment this one replies within, or nil for a top-level one.
  public let rootId: String?
  public let addressedUsername: String?
  public let removed: Bool
  public let unavailable: Bool
  public let createdAt: Date
  public let reactions: [ReactionSummary]
}

// A feed entry with its discussion. Posts without a title have no title
// fields; every other entry belongs to a movie or show. Post a reply to it
// with its `id` as the conversation.
public struct FeedItem: Codable, Hashable, Sendable, Identifiable {
  public let id: String
  public let ownerId: String
  public let titleId: String?
  public let itemType: ItemType
  public let body: String?
  public let mentions: [Mention]?
  public let spoiler: Bool
  public let active: Bool
  public let recommended: Bool
  public let wantToWatch: Bool
  // A progress entry's status and last-finished date (YYYY-MM-DD).
  public let status: WatchStatus?
  public let finishedOn: String?
  // A review's rating from 1 to 5, and whether a later save changed it.
  public let rating: Int?
  public let edited: Bool
  // A TV comment's season, or episode within that season.
  public let season: Int?
  public let episode: Int?
  // A top 10 entry's rank (1 to 10) from its latest add or move, and whether
  // the title entered the list within the card's actions. Like every new field
  // they are optional so older servers still decode.
  public let topTenRank: Int?
  public let topTenAdded: Bool?
  public let viewerWantToWatch: Bool
  public let viewerRecommended: Bool
  public let viewerStatus: WatchStatus?
  public let viewerTopTenRank: Int?
  // The viewer's own stored last-finished date (YYYY-MM-DD) and current
  // review for the entry's title, which its status choices and review form
  // start from. A server without them sends neither.
  public let viewerFinishedOn: String?
  public let viewerReview: ViewerReview?
  // The user IDs of the friends the viewer's picks save the title with, newest
  // pick first. Nil from a server without picks.
  public let viewerPicks: [String]?
  public let username: String
  public let displayName: String
  public let photo: String?
  public let titleName: String?
  public let posterPath: String?
  public let kind: TitleKind?
  public let releaseDate: String?
  // The title's synopsis, which Circle shows, or empty when TMDB has none.
  // Nil for a post without a title, and from a server without it.
  public let overview: String?
  public let activityAt: Date
  public let visibleActivity: Date
  public let reactions: [ReactionSummary]
  // A card's other entries, when one person's close-together actions for a
  // title combine. This entry holds the card's discussion and reactions, its
  // `activityAt` is the card's newest action, and its `spoiler` covers a
  // spoiler-flagged review in the card. Like every new field it is optional,
  // and a server without cards sends none.
  public let combined: [CombinedEntry]?
  public let comments: [Comment]

  // The IDs of its card's entries, this one's first.
  var cardEntries: [String] { [id] + (combined ?? []).map(\.id) }
}

// The viewer's current review of a feed entry's title: a rating from 1 to 5,
// text, or both.
public struct ViewerReview: Codable, Hashable, Sendable {
  public let rating: Int?
  public let body: String?
  public let mentions: [Mention]?
  public let spoiler: Bool
}

// What another entry in a card contributes: its action, a progress status, a
// review's rating, text, and spoiler flag, whether it was edited, or a top 10
// entry's rank and whether it entered the list within the card's actions.
public struct CombinedEntry: Codable, Hashable, Sendable, Identifiable {
  public let id: String
  public let itemType: ItemType
  public let status: WatchStatus?
  public let rating: Int?
  public let body: String?
  public let mentions: [Mention]?
  public let spoiler: Bool
  public let edited: Bool
  public let topTenRank: Int?
  public let topTenAdded: Bool?
}

// The entry, and optionally the reply, that a permalink opened.
public struct LinkTarget: Codable, Hashable, Sendable {
  public let item: String
  public let reply: String?
}

// A friend's active Recommend or Want to watch entry on a title page, with
// the title's rank in their top 10 for a Recommend.
public struct FriendAction: Codable, Hashable, Sendable {
  public let userId: String
  public let displayName: String
  public let item: String
  public let rank: Int?
}

public struct FriendActivity: Codable, Hashable, Sendable {
  public let recommended: [FriendAction]
  public let wantToWatch: [FriendAction]
}
