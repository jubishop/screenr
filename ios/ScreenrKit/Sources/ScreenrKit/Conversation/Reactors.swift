import Foundation

// Who reacted to an entry or reply, and which of them its open reactions name
// on one line.

// A person who reacted, and with what.
public struct Reactor: Hashable, Sendable, Identifiable {
  public let person: Person
  public let kind: ReactionKind
  public let isViewer: Bool

  public var id: String { person.userId }

  // How the line and the sheet name them.
  public var name: String { isViewer ? "You" : person.displayName }
}

// Everyone who reacted to one entry or reply: the reader, then the others by
// reaction, the most common first, and the first in the strip of two as
// common. Within a reaction, the latest to choose it comes first, as the
// server sends them.
public struct ReactorList: Hashable, Sendable, Identifiable {
  public let people: [Reactor]

  // Apart from any other entry's or reply's, for the sheet that shows it.
  public var id: [Reactor] { people }

  // Nil when nobody has reacted, or when the server sends no names. A kind
  // this build doesn't know has no place in the strip, so its people have none
  // here either.
  public init?(_ summary: [ReactionSummary], viewer: String) {
    let known = ReactionKind.options.enumerated()
      .compactMap { place, kind in
        summary.first { $0.kind == kind && $0.count > 0 }.map { (place: place, reaction: $0) }
      }
      .sorted { ($1.reaction.count, $0.place) < ($0.reaction.count, $1.place) }
    var reactors: [Reactor] = []
    for (_, reaction) in known {
      guard let people = reaction.people else { return nil }
      reactors += people.map {
        Reactor(person: $0, kind: reaction.kind, isViewer: $0.userId == viewer)
      }
    }
    guard !reactors.isEmpty else { return nil }
    people = reactors.filter(\.isViewer) + reactors.filter { !$0.isViewer }
  }

  // The sheet's title.
  public var title: String { people.count == 1 ? "1 reaction" : "\(people.count) reactions" }
}

// What the one line beneath the open reactions shows of everyone who reacted.
public enum ReactorLine: Hashable, Sendable {
  // The first people, by their whole names, and how many more there are.
  case names([Reactor], more: Int)
  // The first person, whose name is too long for the line and gets cut off,
  // and how many more there are.
  case cutOff(Reactor, more: Int)
  // Only how many people reacted, where the text is too large for a name.
  case count(Int)

  // How wide the line and its parts are.
  public struct Widths {
    let line: Double
    // Between two people, and before how many more there are.
    let gap: Double
    // The narrowest a person whose name is cut off can be.
    let least: Double
    let person: (Reactor) -> Double
    let more: (Int) -> Double

    public init(
      line: Double,
      gap: Double,
      least: Double,
      person: @escaping (Reactor) -> Double,
      more: @escaping (Int) -> Double
    ) {
      self.line = line
      self.gap = gap
      self.least = least
      self.person = person
      self.more = more
    }
  }

  // Shows as many whole names as fit.
  public init(_ list: ReactorList, widths: Widths) {
    let total = list.people.count
    func moreWidth(_ more: Int) -> Double { more == 0 ? 0 : widths.gap + widths.more(more) }

    var fitting = 0
    var used = 0.0
    for (index, reactor) in list.people.enumerated() {
      used += (index == 0 ? 0 : widths.gap) + widths.person(reactor)
      guard used <= widths.line else { break }
      if used + moreWidth(total - index - 1) <= widths.line { fitting = index + 1 }
    }
    if fitting > 0 {
      self = .names(Array(list.people.prefix(fitting)), more: total - fitting)
    } else if let first = list.people.first,
      widths.least + moreWidth(total - 1) <= widths.line
    {
      self = .cutOff(first, more: total - 1)
    } else {
      self = .count(total)
    }
  }

  // The people it names.
  public var named: [Reactor] {
    switch self {
    case .names(let people, _): people
    case .cutOff(let person, _): [person]
    case .count: []
    }
  }

  // What it says after them, or nil when it names everyone.
  public var ending: String? {
    switch self {
    case .names(_, 0), .cutOff(_, 0): nil
    case .names(_, let more), .cutOff(_, let more): Self.moreLabel(more)
    case .count(1): "1 person reacted"
    case .count(let total): "\(total) people reacted"
    }
  }

  public static func moreLabel(_ more: Int) -> String { "\(more) more" }

  // The line's name, such as "You, Haha. Priya, Haha. 22 more. Show everyone
  // who reacted".
  public var label: String {
    (named.map { "\($0.name), \($0.kind.label)" } + [ending].compactMap(\.self)
      + ["Show everyone who reacted"])
      .joined(separator: ". ")
  }
}
