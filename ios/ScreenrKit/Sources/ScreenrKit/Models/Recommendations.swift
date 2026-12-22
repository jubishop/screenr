import Foundation

// The titles that the member's own AI agent recommends to them, which only
// they and their agent see.

// Find a title's For you tab.
public struct ForYou: Decodable, Hashable, Sendable {
  // Every waiting one, oldest first. No filter of the read's narrows them.
  public let waiting: [WaitingRecommendation]
  // How many the member dismissed or their agent withdrew.
  public let pastCount: Int
  // The newest of those by when they ended, as many as the read asked for.
  public let past: [PastRecommendation]
  // What the member gives their agent to set recommendations up.
  public let setupPrompt: String
}

// One that waits until the member dismisses it or their agent withdraws it.
public struct WaitingRecommendation: Decodable, Hashable, Sendable, Identifiable {
  public let id: String
  public let title: ViewingTitle
  // The agent's reason and the member's note, both plain text.
  public let reason: String?
  public let note: String?
  public let createdAt: Date
  // Whether it was added since the member last opened the tab.
  public let isNew: Bool
  // The member's own status for the title with its last-finished date
  // (`YYYY-MM-DD`), Recommend, and top 10 rank.
  public let viewerStatus: WatchStatus?
  public let viewerFinishedOn: String?
  public let viewerRecommended: Bool
  public let viewerTopTenRank: Int?
}

// One that is no longer in the list. Its title carries no viewing options.
public struct PastRecommendation: Decodable, Hashable, Sendable, Identifiable {
  public enum Ending: String, ServerEnum {
    case dismissed
    case withdrawn
    case unknown
  }

  public let id: String
  public let title: Title
  public let reason: String?
  public let note: String?
  public let state: Ending
  public let endedAt: Date
  public let viewerStatus: WatchStatus?
}
