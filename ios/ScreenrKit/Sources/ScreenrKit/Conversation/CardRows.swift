import Foundation

// The feed's row for each of its cards, which has the ID of the entry that held
// the card first. A card keeps its row as another of its entries comes to hold
// it, such as once the reader reviews a title they finished, and so does one
// person's card for a title as it gives way to another, such as from Want to
// watch to Watching. So the feed sees the row change or move, with what the
// reader has open in it, rather than one row go and another arrive.
struct CardRows: Hashable, Sendable {
  private struct Title: Hashable {
    let id: String
    let owner: String
  }

  // The row of the card that each entry is in.
  private var rows: [String: String] = [:]
  // The rows of each person's cards for a title. They can have several, such as a
  // new status beside an old review.
  private var titles: [Title: [String]] = [:]
  // The entry that holds the card in each row.
  private var holders: [String: String] = [:]

  // The row of the card that an entry is in, or of the entry alone.
  func row(of entry: String) -> String { rows[entry] ?? entry }

  // The entry that holds the card in a row, or nil while no card is in it.
  func holder(in row: String) -> String? { holders[row] }

  // The rows of a later snapshot's cards. Two cards can become one, which takes the
  // row of the one that held `acted`, the entry whose title actions the reader last
  // used. Otherwise a row goes to the card of the entry that held it, which has its
  // discussion, or else to one with another of its entries, or else to one it gave
  // way to, which has none of them.
  func following(_ snapshot: [FeedItem], acted: String? = nil) -> CardRows {
    let used = { (item: FeedItem) in
      item.cardEntries.filter { $0 == acted }.compactMap { rows[$0] }
    }
    var next = CardRows()
    var left = snapshot
    for claims in [used, held, shared, replaced] {
      left.removeAll { item in
        guard let row = claims(item).first(where: { next.holders[$0] == nil }) else {
          return false
        }
        next.add(item, in: row)
        return true
      }
    }
    for item in left {
      // An entry that left a card can find the row with its ID still the card's.
      var row = item.id
      while next.holders[row] != nil { row += "+" }
      next.add(item, in: row)
    }
    return next
  }

  private func held(_ item: FeedItem) -> [String] {
    shared(item).filter { holders[$0] == item.id }
  }

  private func shared(_ item: FeedItem) -> [String] { item.cardEntries.compactMap { rows[$0] } }

  private func replaced(_ item: FeedItem) -> [String] {
    Self.title(item).flatMap { titles[$0] } ?? []
  }

  private mutating func add(_ item: FeedItem, in row: String) {
    holders[row] = item.id
    for entry in item.cardEntries { rows[entry] = row }
    if let title = Self.title(item) { titles[title, default: []].append(row) }
  }

  // Nil for what never joins a card, such as a comment.
  private static func title(_ item: FeedItem) -> Title? {
    switch item.itemType {
    case .recommended, .wantToWatch, .progress, .review, .topTen:
      item.titleId.map { Title(id: $0, owner: item.ownerId) }
    default: nil
    }
  }
}
