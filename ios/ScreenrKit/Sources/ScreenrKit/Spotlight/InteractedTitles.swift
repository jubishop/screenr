import Foundation

// The titles a screen shows the viewer has interacted with: Recommended,
// ranked in their top 10, saved to Want to watch, given another watch status,
// or reviewed. Spotlight indexes them on the device. The private Not
// interested is no interaction, so its title stays out.
//
// - Every feed entry with a title, in the friends feed and on profiles,
//   carries the viewer's own Recommend, status, and rank for that title.
// - A title page shows the viewer's place in its header. A page without one
//   clears the title, since the viewer withdrew whatever they had.
// - Friends recommend carries the viewer's status and Recommend.
// - The viewer's own Want to watch page lists titles they saved to Want to
//   watch, in either mode, their Watching page titles they are watching or
//   caught up on, and their Recommends page titles they recommend. Another
//   member's pages list that member's, so they name none.
public struct InteractedTitles: Hashable, Sendable {
  // In the screen's order, each title once.
  public private(set) var titles: [TitleSummary] = []
  // Titles the screen shows without any interaction from the viewer.
  public private(set) var cleared: [String] = []

  public init(_ screen: Screen) {
    let viewer = screen.user.userId
    switch screen.content {
    case .feed(let page):
      add(page.conversations, viewer: viewer)
    case .profile(let page):
      add(page.conversations, viewer: viewer)
    case .title(let page):
      let header = TitleHeader(page, viewer: viewer)
      let interacted =
        header.recommended || header.rank != nil || Self.tracked(header.status)
        || header.review != nil
      if interacted {
        add(TitleSummary(page.title))
      } else {
        cleared.append(page.title.id)
      }
    case .search(let page):
      for recommendation in page.recommendations
      where recommendation.viewerRecommended || Self.tracked(recommendation.viewerStatus) {
        add(TitleSummary(recommendation.title))
      }
    case .wantToWatch, .watching, .recommends:
      guard let page = ProfileListPage(screen.content), page.owner.userId == viewer else { break }
      for title in page.titles {
        add(TitleSummary(title.title))
      }
    case .wantToWatchInTheaters(let page):
      guard page.owner.userId == viewer else { break }
      for title in page.titles {
        add(TitleSummary(title.title))
      }
    case .people, .invites, .account, .watchTogether, .watchTogetherInTheaters, .filmography,
      .redirect, .unknown:
      break
    }
  }

  private mutating func add(_ items: [FeedItem], viewer: String) {
    for item in items where Self.interacted(item, viewer: viewer) {
      guard let title = TitleSummary(item) else { continue }
      add(title)
    }
  }

  private mutating func add(_ title: TitleSummary) {
    guard !titles.contains(where: { $0.id == title.id }) else { return }
    titles.append(title)
  }

  private static func interacted(_ item: FeedItem, viewer: String) -> Bool {
    if item.viewerRecommended || item.viewerWantToWatch { return true }
    if Self.tracked(item.viewerStatus) || item.viewerTopTenRank != nil { return true }
    // The viewer's own review, which the entry's viewer fields leave out.
    return item.ownerId == viewer && item.active && item.itemType == .review
  }

  // A status that marks interest: any but none or Not interested.
  private static func tracked(_ status: WatchStatus?) -> Bool {
    status != nil && status != .notInterested
  }
}
