import Foundation
import Testing

@testable import ScreenrKit

// What Circle's posts are built around, and the action line, top 10 line, and
// reaction icon they show.
struct CirclePresentationTests {
  // Alice's Finished entry holds her card: a review, a Recommend, and top 10
  // #2. Ben's covered review holds his: a Recommend and top 10 #2.
  private let aliceCard = "e1989f51-e93f-414c-8ae3-30f8ac20f409"
  private let benCard = "f0a222c0-d2f9-45e6-8f45-53413b726eed"
  private let benWantToWatch = "d96511cd-0569-4f0c-8c20-402a2422ce98"
  private let aliceComment = "e22cb5a7-a2dd-4582-8f62-db3e31f2761b"
  private let alicePost = "872a205a-bab2-48f8-8c27-b737397eb469"

  // `id`'s entry as a card of the actions `types` names, in the server's form.
  private func card(
    _ id: String,
    as type: String,
    changing changes: [String: JSONValue] = [:],
    with types: [String] = []
  ) throws -> FeedItem {
    let others = types.map { type -> JSONValue in
      [
        "id": .string("other-\(type)"), "item_type": .string(type),
        "status": type == "progress" ? "finished" : .null,
        "rating": type == "review" ? 4 : .null, "body": type == "review" ? "Loved it." : .null,
        "spoiler": false, "edited": false,
        "top_ten_rank": type == "top_ten" ? 10 : .null, "top_ten_added": true,
      ]
    }
    let own: [String: JSONValue] = ["item_type": .string(type), "combined": .array(others)]
    return try FeedFixtures.entry(id, changing: own.merging(changes) { $1 })
  }

  @Test func buildsEachPostAroundWhatItHolds() throws {
    func form(_ id: String) throws -> CirclePostForm { try FeedFixtures.entry(id).circleForm }
    #expect(try form(aliceCard) == .review)
    // The cover hides a spoiler's words, not its form.
    #expect(try form(benCard) == .review)
    #expect(try form(benWantToWatch) == .row)
    // A comment on a title stays a row, with its words beside the poster.
    #expect(try form(aliceComment) == .row)
    #expect(try form(alicePost) == .words)
    let rated = try card(benCard, as: "review", changing: ["body": .null])
    #expect(rated.circleForm == .row)
  }

  // Stars stand for "rated", the words for "reviewed", and a line under the
  // title for the top 10.
  @Test func leavesOutOfTheActionLineWhatThePostShows() throws {
    #expect(
      try FeedFixtures.entry(aliceCard).activityLine(style: .circle, time: "2h")
        == "finished and recommends · 2h"
    )
    #expect(
      try FeedFixtures.entry(benCard).activityLine(style: .circle, time: "2h")
        == "recommends · 2h · Edited"
    )
    let watched = try card(benWantToWatch, as: "recommended", with: ["review", "progress"])
    #expect(watched.action(style: .circle) == "finished and recommends")
    #expect(watched.action(style: .full) == "finished, reviewed, and recommends")
    let ranked = try card(benWantToWatch, as: "recommended", with: ["top_ten"])
    #expect(ranked.action(style: .circle) == "recommends")
    #expect(try FeedFixtures.entry(aliceComment).action(style: .circle) == "commented")
  }

  @Test func keepsItsWordingWhenNothingElseIsLeft() throws {
    let review = try card(benCard, as: "review")
    #expect(review.action(style: .circle) == "reviewed")
    let rated = try card(benCard, as: "review", changing: ["body": .null])
    #expect(rated.action(style: .circle) == "rated")
    let topTen = try card(
      benWantToWatch,
      as: "top_ten",
      changing: ["top_ten_rank": 10, "top_ten_added": true]
    )
    #expect(topTen.action(style: .circle) == "added it to their top 10 at #10")
    let both = try card(benCard, as: "review", with: ["top_ten"])
    #expect(both.action(style: .circle) == "reviewed and added it to their top 10 at #10")
    // A review beside another action goes unsaid.
    let finished = try card(benCard, as: "review", with: ["progress"])
    #expect(finished.action(style: .circle) == "finished")
  }

  @Test func namesTheTopTenPlaceUnderTheTitle() throws {
    #expect(try FeedFixtures.entry(aliceCard).topTenLine == "No. 2 in their top 10")
    let topTen = ["top_ten_rank": 10, "top_ten_added": true] as [String: JSONValue]
    #expect(
      try card(benWantToWatch, as: "top_ten", changing: topTen).topTenLine
        == "No. 10 in their top 10"
    )
    #expect(try card(benWantToWatch, as: "want_to_watch").topTenLine == nil)
    // One that left the list.
    let left = topTen.merging(["active": false]) { $1 }
    #expect(try card(benWantToWatch, as: "top_ten", changing: left).topTenLine == nil)
  }

  private func tally(_ reactions: (ReactionKind, Int, Bool)...) -> ReactionTally {
    ReactionTally(
      reactions.map { ReactionSummary(kind: $0, count: $1, reacted: $2, people: nil) }
    )
  }

  @Test func showsOneIconForEveryReaction() {
    let none = tally()
    #expect(none.choice == .none)
    #expect(none.kind == .love)
    #expect(none.total == 0)
    #expect(none.label == "React")

    // The reader's own, however few chose it.
    let own = tally((.like, 5, false), (.sad, 1, true))
    #expect(own.choice == .own(.sad))
    #expect(own.total == 6)
    #expect(own.label == "React, 6, yours Sad")

    let others = tally((.like, 1, false), (.angry, 3, false))
    #expect(others.choice == .others(.angry))
    #expect(others.total == 4)
    #expect(others.label == "React, 4, Angry")
  }

  // Of two reactions as common, the icon shows the first in the strip,
  // whatever order the server sends.
  @Test func breaksATieInTheStripsOrder() {
    let tie = tally((.angry, 2, false), (.haha, 2, false), (.love, 1, false))
    #expect(tie.choice == .others(.haha))
    #expect(tie.total == 5)
  }

  // A newer server's reaction has no icon and no place in the strip.
  @Test func leavesOutReactionsThisBuildDoesNotKnow() {
    #expect(tally((.unknown, 4, false)).choice == .none)
    let known = tally((.unknown, 4, true), (.wow, 1, false))
    #expect(known.choice == .others(.wow))
    #expect(known.total == 1)
  }

  // An older server sends no synopsis, which reads as having none.
  @Test func readsATitlesSynopsis() throws {
    #expect(
      try FeedFixtures.entry(aliceCard).overview
        == "A festival of lights brings a scattered family home."
    )
    guard case .object(var older) = try FeedFixtures.json(aliceCard) else {
      throw FeedFixtureError(description: "Alice's card is not an object")
    }
    older["overview"] = nil
    #expect(try FeedFixtures.decode(.object(older)).overview == nil)
  }
}
