import Foundation
import Testing

@testable import ScreenrKit

// The New activity cases that the web's feed layout runs too, so the two
// clients lay out the same feed the same way.
struct SharedFeedLayoutTests {
  @Test func laysOutEveryCaseAsTheWebDoes() throws {
    let file = try SharedFeedLayoutCases.load()
    #expect(!file.cases.isEmpty)
    for example in file.cases {
      let snapshot = try example.snapshot.map(file.item)
      var accepted = try example.accepted.map { try AcceptedActivity($0.map(file.item)) }
      if let olderThan = example.olderThan {
        let date = try SharedFeedLayoutCases.date(olderThan)
        accepted = (accepted ?? AcceptedActivity(snapshot)).including(snapshot, through: date)
      }
      let layout = FeedLayout(snapshot: snapshot, accepted: accepted, viewer: file.viewer)

      let expected = try example.entries.map { entry in
        SharedFeedLayoutCases.Shown(
          id: entry.id,
          comments: entry.comments,
          visibleActivity: try SharedFeedLayoutCases.date(entry.visibleActivity)
        )
      }
      let shown = layout.entries.map { entry in
        SharedFeedLayoutCases.Shown(
          id: entry.id,
          comments: entry.comments.map(\.id),
          visibleActivity: entry.visibleActivity
        )
      }
      #expect(shown == expected, "\(example.name)")
      #expect(layout.incoming == example.incoming, "\(example.name)")
    }
  }

  // A title page's mentioned-in cards among its entries.
  @Test func placesCardsAsTheWebDoes() throws {
    let file = try SharedFeedLayoutCases.load()
    #expect(!file.cardCases.isEmpty)
    for example in file.cardCases {
      let entries = try example.entries.map { entry in
        FeedEntry(
          item: try file.item(["id": .string(entry.id), "activity_at": .string(entry.activityAt)]),
          comments: [],
          visibleActivity: try SharedFeedLayoutCases.date(entry.visibleActivity)
        )
      }
      let layout = MentionCardLayout(
        entries: entries,
        cards: try example.cards.map(file.card),
        accepted: example.acceptedCards.map(Set.init),
        viewer: file.viewer
      )

      let rows = layout.rows.map { row in
        switch row {
        case .entry(let entry): "entry:\(entry.id)"
        case .card(let card): "card:\(card.id)"
        }
      }
      #expect(rows == example.rows, "\(example.name)")
      #expect(layout.incoming == example.incoming, "\(example.name)")
    }
  }
}

// `SharedCases/feed-layout.json`, beside the server fixtures. Each entry,
// comment, and card there lists only the fields that differ from the file's
// `entry`, `comment`, and `card`.
enum SharedFeedLayoutCases {
  struct File: Decodable {
    let viewer: String
    let entry: JSONValue
    let comment: JSONValue
    let card: JSONValue
    let cases: [Case]
    let cardCases: [CardCase]

    private enum CodingKeys: String, CodingKey {
      case viewer
      case entry
      case comment
      case card
      case cases
      case cardCases = "card_cases"
    }

    // A case's entry, with its comments, as the server sends it.
    func item(_ fields: JSONValue) throws -> FeedItem {
      var changes: [String: JSONValue] = [:]
      if case .object(let members) = fields { changes = members }
      if case .array(let comments)? = changes["comments"] {
        changes["comments"] = .array(comments.map { comment.merging(object($0)) })
      }
      return try FeedFixtures.decode(entry.merging(changes))
    }

    // A case's mentioned-in card, as the server sends it.
    func card(_ fields: JSONValue) throws -> MentionCard {
      let value = card.merging(object(fields))
      return try ScreenrJSON.decoder()
        .decode(MentionCard.self, from: try JSONEncoder().encode(value))
    }

    private func object(_ value: JSONValue) -> [String: JSONValue] {
      guard case .object(let members) = value else { return [:] }
      return members
    }
  }

  struct Case: Decodable {
    let name: String
    let accepted: [JSONValue]?
    let olderThan: String?
    let snapshot: [JSONValue]
    let entries: [Entry]
    let incoming: Int

    private enum CodingKeys: String, CodingKey {
      case name
      case accepted
      case olderThan = "older_than"
      case snapshot
      case entries
      case incoming
    }
  }

  struct CardCase: Decodable {
    let name: String
    let acceptedCards: [String]?
    let entries: [CardEntry]
    let cards: [JSONValue]
    let rows: [String]
    let incoming: Int

    private enum CodingKeys: String, CodingKey {
      case name
      case acceptedCards = "accepted_cards"
      case entries
      case cards
      case rows
      case incoming
    }
  }

  struct CardEntry: Decodable {
    let id: String
    let activityAt: String
    let visibleActivity: String

    private enum CodingKeys: String, CodingKey {
      case id
      case activityAt = "activity_at"
      case visibleActivity = "visible_activity"
    }
  }

  struct Entry: Decodable {
    let id: String
    let comments: [String]
    let visibleActivity: String

    private enum CodingKeys: String, CodingKey {
      case id
      case comments
      case visibleActivity = "visible_activity"
    }
  }

  struct Shown: Hashable {
    let id: String
    let comments: [String]
    let visibleActivity: Date
  }

  static func load() throws -> File {
    let url = TestFixtures.directory
      .deletingLastPathComponent()
      .appending(path: "SharedCases/feed-layout.json")
    return try JSONDecoder().decode(File.self, from: try Data(contentsOf: url))
  }

  static func date(_ text: String) throws -> Date {
    guard let date = ServerTimestamp.date(from: text) else {
      throw FeedFixtureError(description: "\(text) is not a server time")
    }
    return date
  }
}
