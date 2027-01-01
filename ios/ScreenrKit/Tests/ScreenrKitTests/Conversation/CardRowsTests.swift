import Foundation
import Testing

@testable import ScreenrKit

// A card keeps its row in the feed as another entry comes to hold it, with what
// the reader has open there.
@MainActor
struct CardRowsTests {
  private let alice = "user-alice"
  // Alice is watching The Long Winter.
  private let progress = "398a02bb-53fa-4ee7-826e-9aa009db3b58"
  // Alice wants to watch The Quiet Orchard.
  private let wantToWatch = "0901c192-5fc6-4968-8b1e-d3cd4dda8ab7"
  private let later = JSONValue.string("2026-10-13T12:05:00Z")
  private let snapshot: [FeedItem]

  init() throws {
    snapshot = try FeedFixtures.entries()
  }

  // The feed's entries once `entry` gives its place to `holder`, newer and with
  // some fields changed.
  private func snapshot(
    replacing entry: String,
    with holder: String,
    changing changes: [String: JSONValue]
  ) throws -> [FeedItem] {
    let card = try FeedFixtures.entry(
      entry,
      changing: changes.merging(["id": .string(holder), "activity_at": later]) { $1 }
    )
    return snapshot.map { $0.id == entry ? card : $0 }
  }

  // What another entry of a card contributes.
  private func combined(_ id: String, _ type: String) -> JSONValue {
    ["id": .string(id), "item_type": .string(type), "spoiler": false, "edited": false]
  }

  // Alice reviews the show she is watching, with a comment and a reply there half
  // written.
  @Test func keepsACardsRowAsItsReviewComesToHoldIt() throws {
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive(snapshot, viewer: alice)
    feed.open(.entry(progress))
    feed.setBody("So cold", for: .entry(progress))
    feed.setBody("Agreed", for: .reply(entry: progress, comment: "1"))
    feed.openReview(try #require(snapshot.first { $0.id == progress }), viewer: alice)
    let read = try snapshot(
      replacing: progress,
      with: "review",
      changing: ["item_type": "review", "combined": [combined(progress, "progress")]]
    )

    let row = FeedScrollTarget.entry(progress)
    #expect(
      feed.change(from: snapshot, to: read, viewer: alice) == .read(acted: [row], moved: [row])
    )
    feed.receive(read, viewer: alice)

    let layout = feed.layout(read, viewer: alice)
    #expect(layout.entries.first?.id == "review")
    #expect(layout.entries.first?.row == progress)
    // The server answers a link to either entry with the one that holds the card.
    let link = LinkTarget(item: "review", reply: nil)
    #expect(feed.scrollTarget(link, in: layout) == row)
    #expect(feed.isOpen(.entry("review")))
    #expect(feed.draft(for: .entry("review")).body == "So cold")
    #expect(feed.draft(for: .reply(entry: "review", comment: "1")).body == "Agreed")
    let review = try #require(read.first { $0.id == "review" })
    #expect(feed.actsForTitle(of: review))
  }

  // The reader's Want to watch gives way to an entry of its own.
  @Test func keepsACardsRowAsTheReadersStatusReplacesIt() throws {
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive(snapshot, viewer: alice)
    let read = try snapshot(
      replacing: wantToWatch,
      with: "watching",
      changing: ["item_type": "progress", "status": "watching"]
    )

    let layout = feed.layout(read, viewer: alice)

    #expect(layout.entries.first?.id == "watching")
    #expect(layout.entries.first?.row == wantToWatch)
  }

  // Once the card's first entry shows on its own again, the row is its own.
  @Test func givesEachOfACardsEntriesARowOnceTheyPart() throws {
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive(snapshot, viewer: alice)
    let review = try snapshot(
      replacing: progress,
      with: "review",
      changing: ["item_type": "review", "combined": [combined(progress, "progress")]]
    )
    feed.receive(review, viewer: alice)
    let apart = try snapshot(
      replacing: progress,
      with: "review",
      changing: ["item_type": "review"]
    )
    let first = try #require(snapshot.first { $0.id == progress })

    let rows = feed.layout(apart + [first], viewer: alice).entries.map(\.row)

    #expect(rows.contains("review"))
    #expect(Set(rows).count == rows.count)
    #expect(rows.contains(progress))
  }
}
