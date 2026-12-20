import Foundation

// One of Watch together's sections: the shared titles either person can
// watch now, those on neither's services, and those without known options.
public struct WatchTogetherSection: Hashable, Sendable, Identifiable {
  public let access: ViewingAccess
  public let titles: [SharedTitle]
  // Whether the viewer's free services count, which the wording follows.
  public let countsFreeServices: Bool

  public var id: ViewingAccess { access }

  public var heading: String {
    switch access {
    case .available: "Ready to watch"
    case .unmatched: "Not on your services"
    case .unknown: "Availability unknown"
    }
  }

  public var description: String {
    switch access {
    case .available:
      countsFreeServices
        ? "On a service either of you has, or free. Newest shared matches first."
        : "On a service either of you has. Newest shared matches first."
    case .unmatched:
      countsFreeServices
        ? "No listed options match your saved services or offer free viewing."
        : "No listed options match your saved services."
    case .unknown: "We could not confirm viewing options for these shared picks."
    }
  }
}

// Why Watch together shows no titles, with what it offers, if anything.
public struct WatchTogetherEmpty: Hashable, Sendable {
  public let title: String
  public let message: String
  public let action: EmptyListAction?
}

// Watch together, in the web's words and order.
extension WatchTogetherScreen {
  public var introduction: String {
    "Everything you both want to watch. Your services\(countsFreeServices ? " and free options" : "") "
      + "first, then your other shared picks."
  }
  public static let servicesPrompt =
    "Save your streaming services to see what you can watch right now."

  public func titles(_ filter: TitleKindFilter) -> [SharedTitle] {
    titles.filter { filter.includes($0.title) }
  }

  // The sections with titles, each in the server's newest-first order.
  public func sections(_ filter: TitleKindFilter) -> [WatchTogetherSection] {
    let shown = titles(filter)
    return [ViewingAccess.available, .unmatched, .unknown]
      .compactMap { access in
        let matches = shown.filter { $0.access == access }
        return matches.isEmpty
          ? nil
          : WatchTogetherSection(
            access: access,
            titles: matches,
            countsFreeServices: countsFreeServices
          )
      }
  }

  // "2 shared titles".
  public func count(_ filter: TitleKindFilter) -> String {
    let count = titles(filter).count
    return "\(count) shared \(count == 1 ? "title" : "titles")"
  }

  // Nil while the filter shows titles.
  public func empty(_ filter: TitleKindFilter) -> WatchTogetherEmpty? {
    guard titles(filter).isEmpty else { return nil }
    if titles.isEmpty, hasSharedTitles == true {
      return WatchTogetherEmpty(
        title: "Only in theaters right now.",
        message: "The movies you both want to watch are in US theaters now, with no way to watch "
          + "them at home yet.",
        action: .inTheaters
      )
    }
    if titles.isEmpty {
      return WatchTogetherEmpty(
        title: "No shared titles yet.",
        message: "When you both add a title to Want to watch, it will appear here.",
        action: .findTitle
      )
    }
    return WatchTogetherEmpty(
      title: "No shared \(filter == .movies ? "movies" : "TV shows") yet.",
      message: "Try All to see your other shared choices.",
      action: nil
    )
  }
}
