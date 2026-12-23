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
    case .unknown: "We could not confirm viewing options for these shared titles."
    }
  }
}

// Our picks, the titles either of two friends saved for them both, which lead
// each of Watch together's modes. `Listed` is what the mode lists.
public struct OurPicksSection<Listed>: Hashable, Sendable
where Listed: Decodable & Hashable & Sendable & Identifiable<String> {
  // Newest first.
  public let picks: [PickedTitle<Listed>]
  private let people: PickParticipants

  // Nil without picks.
  init?(_ picks: [PickedTitle<Listed>], people: PickParticipants) {
    guard !picks.isEmpty else { return nil }
    self.picks = picks
    self.people = people
  }

  public var heading: String { "Our picks" }
  public var description: String { "Saved just for the two of you. Newest first." }

  // Who saved the title, such as "Added by you".
  public func mark(_ pick: PickedTitle<Listed>) -> String? {
    people.mark(addedBy: pick.addedBy)
  }
}

// The two friends whose picks a page shows, the viewer first.
struct PickParticipants: Hashable, Sendable {
  let people: [Person]

  // Nil for someone who isn't one of the two.
  func mark(addedBy id: String) -> String? {
    guard let adder = people.first(where: { $0.userId == id }) else { return nil }
    return "Added by \(adder == people.first ? "you" : adder.displayName)"
  }
}

// Why Watch together shows no shared titles, with what it offers, if anything.
public struct WatchTogetherEmpty: Hashable, Sendable {
  public let title: String
  public let message: String
  public let action: EmptyListAction?

  // Every title both want to watch is one of their picks.
  static let allPicked = WatchTogetherEmpty(
    title: "All in Our picks.",
    message: "Every title here that you both want to watch is one you saved for the two of you.",
    action: nil
  )
}

// Watch together, in the web's words and order.
extension WatchTogetherScreen {
  public var introduction: String {
    "Titles you saved for the two of you, then everything you both want to watch. Your services"
      + "\(countsFreeServices ? " and free options" : "") first, then your other shared titles."
  }
  public static let servicesPrompt =
    "Save your streaming services to see what you can watch right now."

  // The heading above the shared titles' sections.
  public static let sharedHeading = "Both want to watch"

  // Nil while the filter shows no picks.
  public func ourPicks(_ filter: TitleKindFilter) -> OurPicksSection<SharedTitle>? {
    OurPicksSection(
      (picks ?? []).filter { filter.includes($0.listed.title) },
      people: PickParticipants(people: participants)
    )
  }

  // The titles both want to watch, without those that are picks too, which
  // show only in Our picks.
  public func titles(_ filter: TitleKindFilter) -> [SharedTitle] {
    let picked = Set((picks ?? []).map(\.id))
    return titles.filter { filter.includes($0.title) && !picked.contains($0.id) }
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

  // Nil while the filter shows shared titles.
  public func empty(_ filter: TitleKindFilter) -> WatchTogetherEmpty? {
    guard titles(filter).isEmpty else { return nil }
    if titles.contains(where: { filter.includes($0.title) }) { return .allPicked }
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
