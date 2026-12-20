import Foundation

// A profile's title lists: the Want to watch page At home, Watching, and
// Recommends. Each lists every one of the owner's titles in its status, in
// the server's newest-first order, marking the viewer's matching services,
// with the All, Movies, and TV and My services filters, in the web's words.
// At home leaves out the movies only in theaters.
public enum ProfileList: Hashable, Sendable {
  case wantToWatch
  case watching
  case recommends
}

// A list's two filters. Each visit starts them at All and off.
public struct ProfileListFilters: Hashable, Sendable {
  public var kind = TitleKindFilter.all
  public var services = ServiceFilter.allServices

  public init() {}
}

// What an empty list offers: Find a title, or the list's In theaters mode.
public enum EmptyListAction: Hashable, Sendable {
  case findTitle
  case inTheaters
}

// Why a list shows no titles, with what it offers, if anything.
public struct ProfileListEmpty: Hashable, Sendable {
  public let title: String
  public let message: String
  public let action: EmptyListAction?
}

// One of the lists, from its screen. `viewer` is the signed-in member's user
// ID, which tells their own page from a friend's.
public struct ProfileListPage: Hashable, Sendable {
  public static let servicesPrompt = WatchTogetherScreen.servicesPrompt

  public let list: ProfileList
  public let owner: Person
  public let viewerHasServices: Bool
  // Whether the viewer's free services count, which the wording follows.
  public let countsFreeServices: Bool
  // Whether the owner has any titles in the list, so an empty page can say
  // which is the case.
  public let hasTitles: Bool
  public let titles: [ProfileListTitle]

  // The list a screen shows, or nil for another screen, such as a Want to
  // watch page In theaters.
  public init?(_ content: Screen.Content) {
    switch content {
    case .wantToWatch(let page):
      self.init(
        .wantToWatch,
        page.owner,
        page.viewerHasServices,
        page.countsFreeServices,
        page.hasWantToWatch,
        page.titles
      )
    case .watching(let page):
      self.init(
        .watching,
        page.owner,
        page.viewerHasServices,
        page.countsFreeServices,
        page.hasWatching,
        page.titles
      )
    case .recommends(let page):
      self.init(
        .recommends,
        page.owner,
        page.viewerHasServices,
        page.countsFreeServices,
        page.hasRecommends,
        page.titles
      )
    default:
      return nil
    }
  }

  private init(
    _ list: ProfileList,
    _ owner: Person,
    _ viewerHasServices: Bool,
    _ countsFreeServices: Bool,
    _ hasTitles: Bool,
    _ titles: [ProfileListTitle]
  ) {
    self.list = list
    self.owner = owner
    self.viewerHasServices = viewerHasServices
    self.countsFreeServices = countsFreeServices
    self.hasTitles = hasTitles
    self.titles = titles
  }

  public func introduction(viewer: String) -> String {
    let own = owner.userId == viewer
    let name = owner.displayName
    return switch list {
    case .wantToWatch: "Titles \(own ? "you want" : "\(name) wants") to watch, newest first."
    case .watching:
      "Titles \(own ? "you’re" : "\(name) is") watching or caught up on, newest first."
    case .recommends: "Titles \(own ? "you recommend" : "\(name) recommends"), newest first."
    }
  }

  // The titles both filters keep, in the server's order.
  public func titles(_ filters: ProfileListFilters) -> [ProfileListTitle] {
    titles(of: filters.kind).filter { filters.services.includes($0.access) }
  }

  // "6 titles", or with My services on, "3 titles on your services or free",
  // or without free services, "3 titles on your services".
  public func count(_ filters: ProfileListFilters) -> String {
    let count = titles(filters).count
    return "\(count) \(count == 1 ? "title" : "titles")\(place(filters))"
  }

  // With My services on, how many titles of the selected type it hides
  // because their viewing options are unknown, in Find a title's words.
  public func unknownViewingNotice(_ filters: ProfileListFilters) -> String? {
    guard filters.services == .myServices else { return nil }
    return FindWording.unknownViewing(
      titles(of: filters.kind).count(where: { $0.access == .unknown })
    )
  }

  // Nil while the filters show a title.
  public func empty(_ filters: ProfileListFilters, viewer: String) -> ProfileListEmpty? {
    let own = owner.userId == viewer
    guard hasTitles else { return none(own: own) }
    // Only At home leaves titles out, the movies only in theaters.
    if titles.isEmpty {
      return ProfileListEmpty(
        title: "Only in theaters right now.",
        message: "\(own ? "Your" : "\(owner.displayName)’s") Want to watch movies are in US "
          + "theaters now, with no way to watch them at home yet.",
        action: .inTheaters
      )
    }
    let noun =
      switch filters.kind {
      case .all: "titles"
      case .movies: "movies"
      case .tv: "TV shows"
      }
    if titles(of: filters.kind).isEmpty {
      return ProfileListEmpty(
        title: "No \(noun) on this list.",
        message: "Try All to see the other titles.",
        action: nil
      )
    }
    guard titles(filters).isEmpty else { return nil }
    return ProfileListEmpty(
      title: "No \(noun)\(place(filters)).",
      message: "Turn off My services to see all \(noun).",
      action: nil
    )
  }

  // The title page a title opens. Its Want to watch save reports the `title`
  // surface, as the web's links from these pages do.
  public static func destination(of title: ProfileListTitle) -> Destination {
    .title(id: title.id)
  }

  private func titles(of kind: TitleKindFilter) -> [ProfileListTitle] {
    titles.filter { kind.includes($0.title) }
  }

  private func place(_ filters: ProfileListFilters) -> String {
    filters.services == .myServices ? ServiceFilter.place(countingFree: countsFreeServices) : ""
  }

  // The owner has no titles in the list.
  private func none(own: Bool) -> ProfileListEmpty {
    let name = owner.displayName
    let (title, message) =
      switch list {
      case .wantToWatch:
        (
          "No Want to watch titles yet.",
          own
            ? "When you add titles to Want to watch, they appear here."
            : "When \(name) adds titles to Want to watch, they appear here."
        )
      case .watching:
        (
          "No Watching titles yet.",
          own
            ? "When you mark a title Watching or Caught up, it appears here."
            : "When \(name) marks a title Watching or Caught up, it appears here."
        )
      case .recommends:
        (
          "No recommended titles yet.",
          own
            ? "When you recommend a title, it appears here."
            : "When \(name) recommends a title, it appears here."
        )
      }
    return ProfileListEmpty(title: title, message: message, action: own ? .findTitle : nil)
  }
}
