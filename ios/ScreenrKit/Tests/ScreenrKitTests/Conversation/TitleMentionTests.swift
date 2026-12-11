import Foundation
import Testing

@testable import ScreenrKit

// # mentions of titles, as on the web: which # query the caret is in, which
// titles it matches, picking one, editing a picked name, the suggestions the
// server gives, sending title mentions with a write, showing them as links
// to each title's page, and the mentioned-in cards a mentioned title's page
// shows among its entries.
@MainActor
@Suite(.timeLimit(.hang))
struct TitleMentionTests {
  private let harbor = MentionTitle(
    id: "tv:201",
    kind: .tv,
    name: "Harbor Lights",
    posterPath: "/harbor-lights.jpg",
    releaseDate: "2021-09-30"
  )

  // "Loved Harbor Lights so much", with the title picked.
  private var mentioned: MentionDraft {
    MentionDraft(
      body: "Loved Harbor Lights so much",
      mentions: [Mention(start: 6, length: 13, titleId: "tv:201")]
    )
  }

  @Test func findsTheQueryAHashStartsAtTheCaret() {
    #expect(
      MentionDraft(body: "#").query(at: 1) == MentionQuery(start: 0, text: "", trigger: .title)
    )
    #expect(
      MentionDraft(body: "Loved #ha").query(at: 9)
        == MentionQuery(start: 6, text: "ha", trigger: .title)
    )
    // A # inside a word, or before a space, starts no query.
    #expect(MentionDraft(body: "take#2").query(at: 6) == nil)
    #expect(MentionDraft(body: "# ha").query(at: 4) == nil)
    // Of an @ and a #, the later one's query is the caret's.
    #expect(
      MentionDraft(body: "@ben #ha").query(at: 8)
        == MentionQuery(start: 5, text: "ha", trigger: .title)
    )
    #expect(
      MentionDraft(body: "#ha @be").query(at: 7)
        == MentionQuery(start: 4, text: "be", trigger: .member)
    )
    // An @ query goes on past a # inside a word.
    #expect(
      MentionDraft(body: "@ben#x").query(at: 6)
        == MentionQuery(start: 0, text: "ben#x", trigger: .member)
    )
    // Nor does a # inside a picked name start one.
    let inside = MentionDraft(
      body: "#Harbor Lights",
      mentions: [Mention(start: 0, length: 14, titleId: "tv:201")]
    )
    #expect(inside.query(at: 5) == nil)
  }

  @Test func matchesTheStartOfAnyWordOfTheName() {
    #expect(harbor.matchesMention(""))
    #expect(harbor.matchesMention("LIG"))
    #expect(harbor.matchesMention("harbor l"))
    #expect(!harbor.matchesMention("arbor"))
    let hyphenated = MentionTitle(id: "movie:1", kind: .movie, name: "Spider-Man: Noir")
    #expect(hyphenated.matchesMention("man"))
    #expect(hyphenated.matchesMention("noir"))
    #expect(!hyphenated.matchesMention("oir"))
  }

  @Test func detailsNameTheKindAndYear() {
    #expect(harbor.details == "TV show · 2021")
    #expect(MentionTitle(id: "movie:1", kind: .movie, name: "Soon").details == "Movie")
  }

  @Test func pickingPutsTheNameAndASpaceInPlaceOfTheQuery() {
    let draft = MentionDraft(
      body: "#ha and Ben Ortiz",
      mentions: [Mention(start: 8, length: 9, userId: "user-ben", username: "ben")]
    )

    let picked = draft.picking(harbor, for: MentionQuery(start: 0, text: "ha", trigger: .title))

    #expect(picked.draft.body == "Harbor Lights and Ben Ortiz")
    #expect(
      picked.draft.mentions == [
        Mention(start: 0, length: 13, titleId: "tv:201"),
        Mention(start: 18, length: 9, userId: "user-ben", username: "ben"),
      ]
    )
    #expect(picked.caret == 13)

    let ended = MentionDraft(body: "Try #h")
      .picking(harbor, for: MentionQuery(start: 4, text: "h", trigger: .title))
    #expect(ended.draft.body == "Try Harbor Lights ")
    #expect(ended.caret == 18)
  }

  @Test func editsAPickedTitleAsOneUnit() {
    let backspaced = mentioned.editing(to: "Loved Harbor Light so much", near: 18..<18)
    #expect(backspaced.draft == MentionDraft(body: "Loved  so much"))
    #expect(backspaced.caret == 6)

    let typed = mentioned.editing(to: "Loved Harborx Lights so much", near: 12..<12)
    #expect(typed.draft == MentionDraft(body: "Loved Harborx Lights so much"))

    let before = mentioned.editing(to: "I loved Harbor Lights so much", near: 0..<0)
    #expect(before.draft.mentions == [Mention(start: 8, length: 13, titleId: "tv:201")])
  }

  @Test func asksForTitlesAfterAHashAndNarrowsACompleteAnswer() async throws {
    let api = RecordingAPI([
      "title-mention-suggestions": try .fixture("actions/title-mention-suggestions/default")
    ])
    let picker = MentionPicker(api: api, conversation: "entry", pause: .zero)

    picker.follow(MentionDraft(body: "Loved #"), caret: 7)
    await settle(picker)

    #expect(names(picker).count == 6)
    #expect(names(picker).first == "Glass Meridian")
    // Titles go unasked to a reply's conversation.
    #expect(
      api.requests == [
        RecordingAPI.Sent(
          method: .get,
          action: "title-mention-suggestions",
          query: ["q": ""],
          body: nil
        )
      ]
    )

    picker.follow(MentionDraft(body: "Loved #ha"), caret: 9)
    #expect(names(picker) == ["Harbor Lights"])
    #expect(api.requests.count == 1)

    let picked = try #require(picker.pick(.title(harbor), in: MentionDraft(body: "Loved #ha")))
    #expect(picked.draft.body == "Loved Harbor Lights ")
    #expect(picked.draft.mentions == [Mention(start: 6, length: 13, titleId: "tv:201")])
    #expect(picker.suggestions.isEmpty)
  }

  // An @ after a # asks for friends, whose answer never serves a #.
  @Test func asksForFriendsAfterAnAt() async throws {
    let api = RecordingAPI([
      "title-mention-suggestions": try .fixture("actions/title-mention-suggestions/none"),
      "mention-suggestions": try .fixture("actions/mention-suggestions/default"),
    ])
    let picker = MentionPicker(api: api, conversation: nil, pause: .zero)

    picker.follow(MentionDraft(body: "#zz"), caret: 3)
    await settle(picker)
    #expect(picker.suggestions.isEmpty)
    picker.follow(MentionDraft(body: "#zz @"), caret: 5)
    await settle(picker)

    #expect(
      picker.suggestions.map(\.id) == ["person-user-ben", "person-user-cam", "person-user-hana"]
    )
    #expect(api.requests.map(\.action) == ["title-mention-suggestions", "mention-suggestions"])
  }

  @Test func sendsAReplysTitleMentions() async throws {
    let api = RecordingAPI(["comment": .success(["id": "10"])])
    let feed = FeedModel(api: api) {}
    let layout = FeedLayout(
      snapshot: try FeedFixtures.entries(),
      accepted: nil,
      viewer: "user-alice"
    )
    let entry = try #require(layout.entries.first)
    let target = ComposerTarget.entry(entry.id)

    feed.open(target)
    feed.setText(mentioned, for: target)
    await feed.post(target, in: entry)

    #expect(
      api.requests.first?.body == [
        "conversation": .string(entry.id), "body": "Loved Harbor Lights so much", "spoiler": false,
        "mentions": [["type": "title", "start": 6, "length": 13, "titleId": "tv:201"]],
      ]
    )
  }

  @Test func showsEachTitleMentionAsALinkToItsPage() throws {
    let screen = try titleScreen()
    let comment = try #require(screen.conversations.first { !$0.content.mentions.isEmpty })
    let body = try #require(comment.content.body)

    let text = AttributedString(body: body, mentions: comment.content.mentions)

    #expect(comment.content.mentions.map(\.type) == [.title])
    let links = text.runs.compactMap { run in
      run.link.map { (String(text[run.range].characters), $0.path) }
    }
    #expect(links.map(\.0) == ["Night Crossing"])
    #expect(links.map(\.1) == ["/titles/movie/101"])
  }

  // Each card names where it mentioned the title, as the web does, and opens
  // the item where it lives.
  @Test func namesAndOpensEachCardsPlace() throws {
    let cards = try #require(try titleScreen().mentionedIn)

    #expect(
      cards.map(\.place) == ["in a reply to a post", "in a review of Harbor Lights", "in a post"]
    )
    #expect(
      cards.map(\.destination) == [
        .feed(item: "872a205a-bab2-48f8-8c27-b737397eb469", reply: "10"),
        .title(id: "tv:201", item: "f0a222c0-d2f9-45e6-8f45-53413b726eed"),
        .feed(item: "00000000-0000-4000-8000-000000000002"),
      ]
    )
    #expect(cards.map(\.spoiler) == [false, true, false])

    let comment = try card([
      "itemType": "comment", "titleId": "tv:201", "titleName": "Harbor Lights",
    ])
    #expect(comment.place == "in a comment on Harbor Lights")
    #expect(comment.destination == .title(id: "tv:201", item: "entry"))
    let reply = try card([
      "id": "12", "itemType": "reply", "titleId": "tv:201", "titleName": "Harbor Lights",
    ])
    #expect(reply.place == "in a reply about Harbor Lights")
    #expect(reply.destination == .title(id: "tv:201", item: "entry", reply: "12"))
  }

  // A server without cards sends none, and the page shows only its entries.
  @Test func readsATitlePageWithoutCards() throws {
    var body = try JSONDecoder()
      .decode(
        JSONValue.self,
        from: try TestFixtures.body("screen/title/mentioned")
      )
    if case .object(var members) = body {
      members["mentionedIn"] = nil
      body = .object(members)
    }

    let screen = try ScreenrJSON.decoder()
      .decode(TitleScreen.self, from: try JSONEncoder().encode(body))

    #expect(screen.mentionedIn == nil)
  }

  // The first cards show as a whole; another member's later card waits
  // behind New activity, which counts it, while the reader's own shows at
  // once.
  @Test func holdsOtherPeoplesNewCardsUntilNewActivity() throws {
    let feed = FeedModel(api: RecordingAPI()) {}
    let snapshot = try FeedFixtures.entries()
    let layout = FeedLayout(snapshot: snapshot, accepted: nil, viewer: "user-alice")
    let first = try card(["id": "first", "mentionedAt": "2020-01-01T00:00:00.000Z"])
    let cam = try card([
      "id": "cam", "authorId": "user-cam", "username": "cam",
      "mentionedAt": "2030-01-01T00:00:00.000Z",
    ])
    let own = try card([
      "id": "own", "authorId": "user-alice", "username": "alice",
      "mentionedAt": "2030-01-02T00:00:00.000Z",
    ])

    feed.receive(cards: [first])
    #expect(cardIDs(feed.rows(layout, cards: [first], viewer: "user-alice")) == ["first"])
    #expect(feed.rows(layout, cards: [first], viewer: "user-alice").rows.last == .card(first))

    feed.receive(cards: [own, cam, first])
    let waiting = feed.rows(layout, cards: [own, cam, first], viewer: "user-alice")
    #expect(cardIDs(waiting) == ["own", "first"])
    #expect(waiting.rows.first == .card(own))
    #expect(waiting.incoming == 1)

    feed.showIncoming(snapshot, cards: [own, cam, first], viewer: "user-alice")
    let shown = feed.rows(layout, cards: [own, cam, first], viewer: "user-alice")
    #expect(cardIDs(shown) == ["own", "cam", "first"])
    #expect(shown.incoming == 0)
  }

  @Test func revealsASpoilerCardsExcerpt() throws {
    let feed = FeedModel(api: RecordingAPI()) {}
    let spoiler = try card(["spoiler": true])

    #expect(feed.isHidden(spoiler))
    feed.reveal(spoiler)
    #expect(!feed.isHidden(spoiler))
    #expect(!feed.isHidden(try card([:])))
  }

  private func titleScreen() throws -> TitleScreen {
    try ScreenrJSON.decoder()
      .decode(TitleScreen.self, from: try TestFixtures.body("screen/title/mentioned"))
  }

  // A post's card by Ben, with some fields changed.
  private func card(_ changes: [String: JSONValue]) throws -> MentionCard {
    let fields: JSONValue = [
      "id": "entry", "itemType": "post", "entryId": "entry", "titleId": .null, "titleName": .null,
      "authorId": "user-ben", "username": "ben", "displayName": "Ben Ortiz", "photo": .null,
      "excerpt": "A post that mentions the title.", "spoiler": false,
      "mentionedAt": "2026-10-13T12:00:00.000Z",
    ]
    return try ScreenrJSON.decoder()
      .decode(MentionCard.self, from: try JSONEncoder().encode(fields.merging(changes)))
  }

  private func cardIDs(_ rows: MentionCardLayout) -> [String] {
    rows.rows.compactMap { row in
      guard case .card(let card) = row else { return nil }
      return card.id
    }
  }

  private func names(_ picker: MentionPicker) -> [String] {
    picker.suggestions.compactMap { suggestion in
      guard case .title(let title) = suggestion else { return nil }
      return title.name
    }
  }

  // Waits for the typing pause to end and for the request it starts.
  private func settle(_ picker: MentionPicker) async {
    if let lookup = picker.lookup { await finish(lookup) }
  }
}
