import Foundation

// Our picks for one title: the friends the viewer's picks save it to watch
// with, those it can still be saved with, and what its button and lists say.
public struct TitlePicks: Hashable, Sendable {
  // What the button opens: the friends the title is saved with, or the
  // friends to pick from, which the first leads to.
  public enum Step: Hashable, Sendable {
    case saved
    case choose
  }

  // The most photos the button shows.
  static let photoLimit = 3

  // The friends the title is saved with, newest pick first.
  public let saved: [Person]
  // The rest, the last one picked first, then by name.
  public let unsaved: [Person]
  // The friend the button saves the title with in one tap: the last one
  // picked, until the title is saved with anyone.
  public let offered: Person?
  private let friends: [Person]

  // `picks` are the user IDs of the friends the title is saved with. Nil
  // without friends, whose viewer gets no button, or from a server without
  // picks.
  public init?(_ picks: [String]?, among pickFriends: PickFriends?) {
    guard let picks, let pickFriends, !pickFriends.friends.isEmpty else { return nil }
    let friends = pickFriends.friends
    let saved = picks.compactMap { id in friends.first { $0.userId == id } }
    self.friends = friends
    self.saved = saved
    unsaved = friends.filter { !saved.contains($0) }
    offered = saved.isEmpty ? friends.first { $0.userId == pickFriends.lastId } : nil
  }

  // MARK: - Button

  // "Watch together" before the viewer's first pick, "Watch with Maya Chen"
  // for the offered friend, and once saved, "With Maya Chen" or "With 3
  // friends". The one friend it names gets their @username when any other of
  // the viewer's friends has the same display name, since one tap can alert
  // them.
  public var label: String {
    if let offered { return "Watch with \(name(of: offered, among: friends))" }
    guard let first = saved.first else { return "Watch together" }
    return saved.count == 1
      ? "With \(name(of: first, among: friends))" : "With \(saved.count) friends"
  }

  // Whose photos the button shows.
  public var photos: [Person] {
    guard let offered else { return Array(saved.prefix(Self.photoLimit)) }
    return [offered]
  }

  // The arrow beside an offered friend's button.
  public static let otherFriendsLabel = "Pick another friend to watch with"

  // What the button, or the arrow beside an offered friend's, opens.
  public var firstStep: Step { saved.isEmpty ? .choose : .saved }

  // MARK: - Lists

  public static let heading = "Watch together"
  public static let savedNote = "Each friend sees only the list they share with you."

  public static func choiceNote(for title: Title) -> String {
    "Pick a friend to save this \(title.kind == .movie ? "movie" : "show") for the two of you. "
      + "Only you and that friend can see the pick."
  }

  // A friend the title is saved with, with their @username when another of
  // those friends has the same display name.
  public func savedName(of friend: Person) -> String {
    name(of: friend, among: saved)
  }

  // The friends to pick from whose name or username `query` matches, as in a
  // mention.
  public func choices(matching query: String) -> [Person] {
    let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return unsaved.filter { $0.matchesMention(wanted) }
  }

  private func name(of friend: Person, among others: [Person]) -> String {
    let shared = others.contains {
      $0.userId != friend.userId && $0.displayName == friend.displayName
    }
    return shared ? "\(friend.displayName) @\(friend.username)" : friend.displayName
  }
}
