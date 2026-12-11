import Foundation

// One row of a feed: an entry as its layout shows it, or a title page's
// mentioned-in card.
public enum FeedRow: Hashable, Sendable, Identifiable {
  case entry(FeedEntry)
  case card(MentionCard)

  public var id: String {
    switch self {
    case .entry(let entry): "entry-\(entry.id)"
    case .card(let card): "card-\(card.id)"
    }
  }
}

// A title page's rows, as the web's `placeCards` lays them out: its laid-out
// entries, newest visible activity first, with the mentioned-in cards placed
// among them by when each was mentioned, and how many cards wait behind New
// activity. The reader accepts the first snapshot's cards as a whole, and
// New activity accepts every card again; other people's cards since then
// wait, while the reader's own show at once and a card the snapshot lacks
// leaves. A card shows before every entry older than it, and after an entry
// of the same time; cards keep the server's order, newest first, then by ID.
public struct MentionCardLayout: Hashable, Sendable {
  public let rows: [FeedRow]
  public let incoming: Int

  // `accepted` holds the IDs of the cards the reader accepted, or nil to
  // accept every card. `viewer` is the reader's user ID.
  public init(entries: [FeedEntry], cards: [MentionCard], accepted: Set<String>?, viewer: String) {
    let shown = cards.filter { card in
      accepted?.contains(card.id) ?? true || card.authorId == viewer
    }
    var rows: [FeedRow] = []
    var next = shown.startIndex
    for entry in entries {
      while next < shown.endIndex, shown[next].mentionedAt > entry.visibleActivity {
        rows.append(.card(shown[next]))
        next += 1
      }
      rows.append(.entry(entry))
    }
    rows += shown[next...].map(FeedRow.card)
    self.rows = rows
    incoming = cards.count - shown.count
  }
}
