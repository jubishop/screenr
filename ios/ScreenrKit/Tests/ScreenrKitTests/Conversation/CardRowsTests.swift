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

  // The reader's Want to watch gives way to an entry of its own, while the feed also
  // shows a review of theirs for the title, too old to share its card.
  @Test func keepsACardsRowAsTheReadersStatusReplacesIt() throws {
    let review = try FeedFixtures.entry(
      wantToWatch,
      changing: [
        "id": "review", "item_type": "review", "activity_at": .string("2026-09-01T12:00:00Z"),
      ]
    )
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive(snapshot + [review], viewer: alice)
    let read =
      try snapshot(
        replacing: wantToWatch,
        with: "watching",
        changing: ["item_type": "progress", "status": "watching"]
      ) + [review]

    let layout = feed.layout(read, viewer: alice)

    #expect(layout.entries.first?.id == "watching")
    #expect(layout.entries.first?.row == wantToWatch)
    #expect(layout.entries.last?.row == "review")
  }

  // Alice recommends the show days after she started it, which gets a card of its
  // own, and finishes it from there. Her status joins that card and comes to hold it.
  @Test func keepsTheRowOfTheCardTheReaderUsedAsTwoBecomeOne() throws {
    let recommend = try FeedFixtures.entry(
      progress,
      changing: [
        "id": "recommend", "item_type": "recommended",
        "activity_at": .string("2026-10-13T12:02:00Z"),
      ]
    )
    let old = snapshot + [recommend]
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive(old, viewer: alice)
    feed.open(.entry("recommend"))
    feed.setBody("So cold", for: .entry("recommend"))
    feed.openStatus(recommend, viewer: alice)
    let read = try snapshot(
      replacing: progress,
      with: progress,
      changing: ["combined": [combined("recommend", "recommended")]]
    )

    let row = FeedScrollTarget.entry("recommend")
    #expect(feed.change(from: old, to: read, viewer: alice) == .read(acted: [row]))
    feed.receive(read, viewer: alice)

    let layout = feed.layout(read, viewer: alice)
    #expect(layout.entries.first?.id == progress)
    #expect(layout.entries.first?.row == "recommend")
    #expect(feed.isOpen(.entry(progress)))
    #expect(feed.draft(for: .entry(progress)).body == "So cold")
  }

  // The same, but the status she finishes held an older card with her review. It
  // leaves that card with its own discussion, so nothing goes on to the review.
  @Test func keepsWhatIsOpenWithItsCardAsAnEntryGoesFromOneToAnother() throws {
    let recommend = try FeedFixtures.entry(
      progress,
      changing: [
        "id": "recommend", "item_type": "recommended",
        "activity_at": .string("2026-10-16T12:00:00Z"),
      ]
    )
    let review = try FeedFixtures.entry(
      progress,
      changing: ["id": "review", "item_type": "review"]
    )
    let held = try snapshot(
      replacing: progress,
      with: progress,
      changing: ["combined": [combined("review", "review")]]
    )
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive([recommend] + held, viewer: alice)
    feed.open(.entry("recommend"))
    feed.setBody("So cold", for: .entry("recommend"))
    feed.openStatus(recommend, viewer: alice)
    let finished = try snapshot(
      replacing: progress,
      with: progress,
      changing: ["combined": [combined("recommend", "recommended")]]
    )

    feed.receive(finished + [review], viewer: alice)

    let entries = feed.layout(finished + [review], viewer: alice).entries
    #expect(entries.first { $0.id == progress }?.row == "recommend")
    #expect(entries.first { $0.id == "review" }?.row == progress)
    #expect(feed.isOpen(.entry(progress)))
    #expect(feed.draft(for: .entry(progress)).body == "So cold")
    #expect(!feed.isOpen(.entry("review")))
    let status = try #require(finished.first { $0.id == progress })
    #expect(feed.actsForTitle(of: status))
  }

  // Alice started a reply on her status, and erased one on the recommend that joins
  // its card. Nothing is left of that one to take the other's place.
  @Test func keepsAStartedDraftAsACardWithAnEmptyOneJoinsIt() throws {
    let recommend = try FeedFixtures.entry(
      progress,
      changing: ["id": "recommend", "item_type": "recommended"]
    )
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive(snapshot + [recommend], viewer: alice)
    feed.setBody("So cold", for: .entry(progress))
    feed.setBody("", for: .entry("recommend"))
    feed.openStatus(recommend, viewer: alice)
    let read = try snapshot(
      replacing: progress,
      with: progress,
      changing: ["combined": [combined("recommend", "recommended")]]
    )

    feed.receive(read, viewer: alice)

    #expect(feed.draft(for: .entry(progress)).body == "So cold")
  }

  // Alice watches the show again days after the review that took over its card, so
  // her status leaves the card. The review keeps its row, with the reply she is
  // writing to a comment on it.
  @Test func leavesACardsRowToItsHolderAsTheyPart() throws {
    let feed = FeedModel(api: RecordingAPI(), refresh: {})
    feed.receive(snapshot, viewer: alice)
    let together = try snapshot(
      replacing: progress,
      with: "review",
      changing: ["item_type": "review", "combined": [combined(progress, "progress")]]
    )
    feed.receive(together, viewer: alice)
    let reply = ComposerTarget.reply(entry: "review", comment: "1")
    feed.open(reply)
    feed.setBody("Agreed", for: reply)
    let apart = try snapshot(
      replacing: progress,
      with: "review",
      changing: ["item_type": "review"]
    )
    let again = try FeedFixtures.entry(
      progress,
      changing: ["activity_at": .string("2026-10-16T12:00:00Z")]
    )

    feed.receive(apart + [again], viewer: alice)

    let entries = feed.layout(apart + [again], viewer: alice).entries
    #expect(entries.first?.id == progress)
    #expect(entries.first { $0.id == "review" }?.row == progress)
    #expect(Set(entries.map(\.row)).count == entries.count)
    #expect(feed.isOpen(reply))
    #expect(feed.draft(for: reply).body == "Agreed")
  }
}
