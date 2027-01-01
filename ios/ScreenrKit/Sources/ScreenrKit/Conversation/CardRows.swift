import Foundation

// The feed's row for each of its cards, which has the ID of the entry that held
// the card first. A card keeps its row as another of its entries comes to hold
// it, such as once the reader reviews a title they finished, and so does one
// person's card for a title as it gives way to another, such as from Want to
// watch to Watching. So the feed sees the row change or move, with what the
// reader has open in it, rather than one row go and another arrive.
struct CardRows: Hashable, Sendable {
  private enum Key: Hashable {
    case entry(String)
    case title(String, owner: String)
  }

  private var rows: [Key: String] = [:]
  // The entry that holds the card in each row.
  private var holders: [String: String] = [:]

  // The row of the card that an entry is in, or of the entry alone.
  func row(of entry: String) -> String { rows[.entry(entry)] ?? entry }

  // The entry that holds the card in a row, or nil while no card is in it.
  func holder(in row: String) -> String? { holders[row] }

  // The rows of a later snapshot's cards.
  func following(_ snapshot: [FeedItem]) -> CardRows {
    var next = CardRows()
    // A row that has the ID of an entry with a card of its own is that card's.
    var free = Set(holders.keys).subtracting(snapshot.map(\.id))
    var left = snapshot
    // A card that gave way to another has none of its entries left to claim it.
    for keys in [Self.entries, Self.title] {
      left.removeAll { item in
        let row = keys(item).lazy.compactMap { rows[$0] }
          .first { $0 == item.id || free.contains($0) }
        guard let row else { return false }
        free.remove(row)
        next.add(item, in: row)
        return true
      }
    }
    for item in left { next.add(item, in: item.id) }
    return next
  }

  private mutating func add(_ item: FeedItem, in row: String) {
    holders[row] = item.id
    for key in Self.entries(item) + Self.title(item) { rows[key] = row }
  }

  private static func entries(_ item: FeedItem) -> [Key] { item.cardEntries.map(Key.entry) }

  // None for what never joins a card, such as a comment.
  private static func title(_ item: FeedItem) -> [Key] {
    switch item.itemType {
    case .recommended, .wantToWatch, .progress, .review, .topTen:
      item.titleId.map { [.title($0, owner: item.ownerId)] } ?? []
    default: []
    }
  }
}
