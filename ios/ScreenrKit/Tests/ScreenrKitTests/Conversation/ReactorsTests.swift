import Foundation
import Testing

@testable import ScreenrKit

// Who reacted: their order on the line and in the sheet, and which names fit
// on the line.
struct ReactorsTests {
  // MARK: - Order

  // The reader comes first whatever they chose, then the most common reaction,
  // whatever order the server sends, with the latest first within each.
  @Test func namesTheReaderThenTheMostCommonReactions() throws {
    let list = try #require(
      ReactorList(
        [
          reaction(.haha, "nina", "ben", "priya"),
          reaction(.like, "cam", "erin", "tom", "kai"),
          reaction(.sad, "alice"),
        ],
        viewer: "user-alice"
      )
    )
    #expect(names(list) == ["You", "Cam", "Erin", "Tom", "Kai", "Nina", "Ben", "Priya"])
    #expect(
      list.people.map(\.kind) == [.sad, .like, .like, .like, .like, .haha, .haha, .haha]
    )
    #expect(list.title == "8 reactions")
  }

  @Test func breaksATieInTheStripsOrder() throws {
    let list = try #require(
      ReactorList(
        [
          reaction(.angry, "ben"), reaction(.love, "alice", "cam"), reaction(.haha, "erin", "tom"),
          reaction(.like, "nina"),
        ],
        viewer: "user-alice"
      )
    )
    #expect(names(list) == ["You", "Cam", "Erin", "Tom", "Nina", "Ben"])
  }

  @Test func namesNobodyWithoutReactionsOrNames() throws {
    #expect(ReactorList([], viewer: "user-alice") == nil)
    // A server without names sends only counts.
    let unnamed = ReactionSummary(kind: .love, count: 2, reacted: true, people: nil)
    #expect(ReactorList([unnamed], viewer: "user-alice") == nil)
    // The strip has no place for a newer server's reaction.
    #expect(ReactorList([reaction(.unknown, "ben")], viewer: "user-alice") == nil)
    let one = try #require(
      ReactorList([reaction(.unknown, "ben"), reaction(.wow, "cam")], viewer: "user-alice")
    )
    #expect(names(one) == ["Cam"])
    #expect(one.title == "1 reaction")
  }

  // The server's names match its counts on every entry and reply.
  @Test func readsTheServersNames() throws {
    let entries = try FeedFixtures.entries("screen/feed/posts")
    for summary in entries.flatMap({ [$0.reactions] + $0.comments.map(\.reactions) }) {
      let list = ReactorList(summary, viewer: "user-alice")
      #expect(list?.people.count ?? 0 == ReactionTally(summary).total)
      #expect(list?.people.first?.isViewer ?? false == summary.contains(where: \.reacted))
    }
  }

  // MARK: - The line

  // Each letter is 10 points wide, a person 30 more than their name, how many
  // more 50, and a gap 10. A name that's cut off needs 80.
  private func line(_ width: Double, _ people: String...) throws -> ReactorLine {
    let list = try #require(ReactorList([reaction(.wow, people)], viewer: "user-you"))
    return ReactorLine(
      list,
      widths: .init(
        line: width,
        gap: 10,
        least: 80,
        person: { 30 + 10 * Double($0.name.count) },
        more: { _ in 50 }
      )
    )
  }

  @Test func namesEveryoneWhoFits() throws {
    let line = try line(200, "you", "cam", "ben")
    #expect(line.named.map(\.name) == ["You", "Cam", "Ben"])
    #expect(line.ending == nil)
    #expect(line.label == "You, Wow. Cam, Wow. Ben, Wow. Show everyone who reacted")
  }

  // A point less, and the last name gives way to how many more there are.
  @Test func namesAsManyAsFitBesideHowManyMore() throws {
    let two = try line(199, "you", "cam", "ben")
    #expect(two.named.map(\.name) == ["You", "Cam"])
    #expect(two.ending == "1 more")
    #expect(two.label == "You, Wow. Cam, Wow. 1 more. Show everyone who reacted")
    // No name is cut off while another shows whole.
    #expect(try line(189, "you", "cam", "ben").named.map(\.name) == ["You"])
    #expect(try line(199, "you", "bartholomew", "ben").ending == "2 more")
  }

  @Test func cutsOffAFirstNameTooLongForTheLine() throws {
    let alone = try line(130, "bartholomew")
    #expect(alone.named.map(\.name) == ["Bartholomew"])
    #expect(alone == .cutOff(alone.named[0], more: 0))
    #expect(alone.ending == nil)

    let first = try line(140, "bartholomew", "ben", "cam")
    #expect(first == .cutOff(first.named[0], more: 2))
    #expect(first.ending == "2 more")
  }

  // Text so large that too little of a name would show.
  @Test func countsPeopleWhereNoNameFits() throws {
    let crowd = try line(139, "bartholomew", "ben", "cam")
    #expect(crowd == .count(3))
    #expect(crowd.named.isEmpty)
    #expect(crowd.label == "3 people reacted. Show everyone who reacted")
    #expect(try line(79, "bartholomew").ending == "1 person reacted")
  }

  // MARK: - Support

  private func reaction(_ kind: ReactionKind, _ people: String...) -> ReactionSummary {
    reaction(kind, people)
  }

  private func reaction(_ kind: ReactionKind, _ people: [String]) -> ReactionSummary {
    ReactionSummary(
      kind: kind,
      count: people.count,
      reacted: people.contains("alice"),
      people: people.map {
        Person(userId: "user-\($0)", username: $0, displayName: $0.capitalized, photo: nil)
      }
    )
  }

  private func names(_ list: ReactorList) -> [String] { list.people.map(\.name) }
}
