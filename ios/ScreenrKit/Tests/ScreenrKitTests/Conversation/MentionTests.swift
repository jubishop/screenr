import Foundation
import Testing

@testable import ScreenrKit

// @ mentions of friends, as on the web: which @ query the caret is in, which
// friends it matches, picking one, editing a picked name as one unit, the
// suggestions the server gives, sending mentions with a write, and showing
// them as links to each friend's profile.
@MainActor
@Suite(.timeLimit(.hang))
struct MentionTests {
  private let ben = Person(
    userId: "user-ben",
    username: "ben",
    displayName: "Ben Ortiz",
    photo: nil
  )
  private let cam = Person(
    userId: "user-cam",
    username: "cam",
    displayName: "Cam Rivera",
    photo: nil
  )

  // "Hi Ben Ortiz and more", with Ben's name picked.
  private var mentioned: MentionDraft {
    MentionDraft(
      body: "Hi Ben Ortiz and more",
      mentions: [Mention(start: 3, length: 9, userId: "user-ben", username: "ben")]
    )
  }

  @Test func findsTheQueryAnAtStartsAtTheCaret() {
    #expect(MentionDraft(body: "@").query(at: 1) == MentionQuery(start: 0, text: ""))
    #expect(MentionDraft(body: "Hi @be").query(at: 6) == MentionQuery(start: 3, text: "be"))
    #expect(MentionDraft(body: "(@ca").query(at: 4) == MentionQuery(start: 1, text: "ca"))
    #expect(MentionDraft(body: "🎬 @ca").query(at: 6) == MentionQuery(start: 3, text: "ca"))
    // An @ inside a word, as in an email address, starts no query.
    #expect(MentionDraft(body: "me@ben").query(at: 6) == nil)
    // Nor does a space right after the @, or a new line.
    #expect(MentionDraft(body: "@ ben").query(at: 5) == nil)
    #expect(MentionDraft(body: "@ben\nhi").query(at: 7) == nil)
    #expect(MentionDraft(body: "@" + String(repeating: "a", count: 61)).query(at: 62) == nil)
    // Nor one inside a picked name.
    let inside = MentionDraft(
      body: "@Ben Ortiz",
      mentions: [Mention(start: 0, length: 10, userId: "user-ben", username: "ben")]
    )
    #expect(inside.query(at: 4) == nil)
  }

  @Test func matchesTheStartOfAnyNameWordOrTheUsername() {
    #expect(ben.matchesMention(""))
    #expect(ben.matchesMention("ORT"))
    #expect(ben.matchesMention("be"))
    #expect(!ben.matchesMention("rtiz"))
    let hyphenated = Person(userId: "u", username: "jj", displayName: "Jo-Ann Lee", photo: nil)
    #expect(hyphenated.matchesMention("ann"))
    #expect(hyphenated.matchesMention("jj"))
    #expect(!hyphenated.matchesMention("ee"))
  }

  @Test func pickingPutsTheNameAndASpaceInPlaceOfTheQuery() {
    let draft = MentionDraft(
      body: "@ca and Ben Ortiz",
      mentions: [Mention(start: 8, length: 9, userId: "user-ben", username: "ben")]
    )

    let picked = draft.picking(cam, for: MentionQuery(start: 0, text: "ca"))

    // A space already follows the query, so the caret goes after the name.
    #expect(picked.draft.body == "Cam Rivera and Ben Ortiz")
    #expect(
      picked.draft.mentions == [
        Mention(start: 0, length: 10, userId: "user-cam", username: "cam"),
        Mention(start: 15, length: 9, userId: "user-ben", username: "ben"),
      ]
    )
    #expect(picked.caret == 10)

    // At the end of the text, the space follows the name.
    let ended = MentionDraft(body: "Hi @b").picking(ben, for: MentionQuery(start: 3, text: "b"))
    #expect(ended.draft.body == "Hi Ben Ortiz ")
    #expect(ended.caret == 13)
  }

  @Test func deletingIntoAPickedNameRemovesAllOfIt() {
    // Backspace at the name's end.
    let backspaced = mentioned.editing(to: "Hi Ben Orti and more", near: 12..<12)
    #expect(backspaced.draft == MentionDraft(body: "Hi  and more"))
    #expect(backspaced.caret == 3)

    // A selection that reaches into the name, from the text after it.
    let selected = mentioned.editing(to: "Hi Ben Ortore", near: 10..<18)
    #expect(selected.draft == MentionDraft(body: "Hi ore"))
    #expect(selected.caret == 3)

    // Deleting the space after it leaves the name.
    let after = mentioned.editing(to: "Hi Ben Ortizand more", near: 13..<13)
    #expect(after.draft.mentions == mentioned.mentions)
    #expect(after.caret == nil)
  }

  @Test func typingInsideAPickedNameTurnsItIntoPlainText() {
    let typed = mentioned.editing(to: "Hi Ben xOrtiz and more", near: 7..<7)

    #expect(typed.draft == MentionDraft(body: "Hi Ben xOrtiz and more"))
    #expect(typed.caret == nil)
  }

  @Test func editsOutsidePickedNamesMoveThem() {
    let before = mentioned.editing(to: "Oh hi Ben Ortiz and more", near: 0..<0)
    #expect(
      before.draft.mentions == [Mention(start: 6, length: 9, userId: "user-ben", username: "ben")]
    )

    // Of the repeated letters, the selection settles which one went.
    let draft = MentionDraft(
      body: "aa Ben Ortiz",
      mentions: [Mention(start: 3, length: 9, userId: "user-ben", username: "ben")]
    )
    let deleted = draft.editing(to: "a Ben Ortiz", near: 1..<1)
    #expect(
      deleted.draft.mentions == [Mention(start: 2, length: 9, userId: "user-ben", username: "ben")]
    )

    // An edit after every name keeps them as they are.
    let later = mentioned.editing(to: "Hi Ben Ortiz and more!", near: nil)
    #expect(later.draft.mentions == mentioned.mentions)
  }

  @Test func cuttingTheTextDropsTheNamesItReaches() {
    #expect(mentioned.prefix(utf16Limit: 12) == mentioned.prefix(utf16Limit: 12))
    #expect(mentioned.prefix(utf16Limit: 12).mentions == mentioned.mentions)
    #expect(mentioned.prefix(utf16Limit: 11) == MentionDraft(body: "Hi Ben Orti"))
  }

  @Test func asksForSuggestionsOnceTypingPausesAndNarrowsACompleteAnswer() async throws {
    let api = RecordingAPI([
      "mention-suggestions": try .fixture("actions/mention-suggestions/default")
    ])
    let picker = MentionPicker(api: api, conversation: nil, pause: .zero)

    picker.follow(MentionDraft(body: "Hi @"), caret: 4)
    await settle(picker)

    #expect(usernames(picker) == ["ben", "cam", "hana"])
    #expect(
      api.requests == [
        RecordingAPI.Sent(
          method: .get,
          action: "mention-suggestions",
          query: ["q": ""],
          body: nil
        )
      ]
    )

    // The answer held every match, so a longer query narrows it here.
    picker.follow(MentionDraft(body: "Hi @ca"), caret: 6)
    #expect(usernames(picker) == ["cam"])
    #expect(api.requests.count == 1)

    // Leaving the query hides the list, and picking clears it.
    picker.follow(MentionDraft(body: "Hi @ca "), caret: 7)
    #expect(picker.suggestions.isEmpty)
    picker.follow(MentionDraft(body: "Hi @ca"), caret: 6)
    let picked = try #require(picker.pick(.person(cam), in: MentionDraft(body: "Hi @ca")))
    #expect(picked.draft.body == "Hi Cam Rivera ")
    #expect(picker.query == nil)
    #expect(picker.suggestions.isEmpty)
  }

  // A reply asks for the friends who can read its conversation.
  @Test func aReplyAsksForItsConversationsReaders() async throws {
    let api = RecordingAPI([
      "mention-suggestions": try .fixture("actions/mention-suggestions/reply")
    ])
    let feed = FeedModel(api: api) {}
    let target = ComposerTarget.reply(entry: "entry", comment: "2")
    let picker = feed.mentionPicker(for: target)
    #expect(feed.mentionPicker(for: target) === picker)

    picker.follow(MentionDraft(body: "@"), caret: 1)
    await settle(picker)

    #expect(usernames(picker) == ["ben", "cam"])
    #expect(api.requests.map(\.query) == [["conversation": "entry", "q": ""]])
  }

  // A full answer is asked again for a longer query, and a field without the
  // caret asks nothing.
  @Test func asksAgainWhenAnAnswerMayHaveLeftOutMatches() async throws {
    let eight = (1...8)
      .map {
        JSONValue.object([
          "user_id": .string("user-\($0)"), "username": .string("ann\($0)"),
          "display_name": .string("Ann \($0)"), "photo": .null,
        ])
      }
    let api = RecordingAPI([
      "mention-suggestions": .success(["suggestions": .array(eight)])
    ])
    let picker = MentionPicker(api: api, conversation: nil, pause: .zero)

    picker.follow(MentionDraft(body: "@"), caret: nil)
    #expect(picker.query == nil)
    picker.follow(MentionDraft(body: "@"), caret: 1)
    await settle(picker)
    #expect(picker.suggestions.count == 8)
    picker.follow(MentionDraft(body: "@a"), caret: 2)
    await settle(picker)

    #expect(api.requests.map(\.query) == [["q": ""], ["q": "a"]])
  }

  // A query from text the field no longer holds, such as a closed review
  // form's, picks nothing, and opening the form again closes its list.
  @Test func aQueryFromOtherTextPicksNothing() async throws {
    let api = RecordingAPI([
      "mention-suggestions": try .fixture("actions/mention-suggestions/default")
    ])
    let review = ReviewEditor(api: api) {}
    review.open(from: nil)
    review.mentions.follow(MentionDraft(body: "Loved it @"), caret: 10)
    await settle(review.mentions)
    #expect(!review.mentions.suggestions.isEmpty)
    #expect(review.mentions.pick(.person(cam), in: MentionDraft(body: "Great")) == nil)

    review.mentions.follow(MentionDraft(body: "Loved it @"), caret: 10)
    #expect(!review.mentions.suggestions.isEmpty)
    review.close()
    review.open(from: ReviewDraft(body: "Great"))
    #expect(review.mentions.suggestions.isEmpty)
  }

  @Test func sendsAPostsMentions() async {
    let api = RecordingAPI(["discussion-post": .success(["id": "post"])])
    let starter = ConversationStarter(subject: .post, api: api) {}

    await starter.open()
    starter.setText(MentionDraft(body: "Hi @c"))
    starter.setText(
      MentionDraft(body: "Hi @c").picking(cam, for: MentionQuery(start: 3, text: "c")).draft
    )
    await starter.post()

    #expect(
      api.requests.map(\.body) == [
        [
          "body": "Hi Cam Rivera ", "spoiler": false,
          "mentions": [["type": "member", "start": 3, "length": 10, "userId": "user-cam"]],
        ]
      ]
    )
  }

  @Test func sendsACommentsMentions() async throws {
    let api = RecordingAPI(["comment": .success(["id": "10"])])
    let feed = FeedModel(api: api) {}
    let entries = try FeedFixtures.entries()
    let layout = FeedLayout(snapshot: entries, accepted: nil, viewer: "user-alice")
    let entry = try #require(layout.entries.first)
    let target = ComposerTarget.entry(entry.id)

    feed.open(target)
    feed.setText(mentioned, for: target)
    await feed.post(target, in: entry)

    #expect(
      api.requests.first?.body == [
        "conversation": .string(entry.id), "body": "Hi Ben Ortiz and more", "spoiler": false,
        "mentions": [["type": "member", "start": 3, "length": 9, "userId": "user-ben"]],
      ]
    )
  }

  @Test func showsEachMentionAsALinkToTheFriendsProfile() throws {
    let text = AttributedString(
      body: "Hi Ben Ortiz and Cam",
      mentions: [
        Mention(start: 17, length: 3, userId: "user-cam", username: "cam"),
        Mention(start: 3, length: 9, userId: "user-ben", username: "ben"),
        // Past the text's end, so plain.
        Mention(start: 30, length: 3, userId: "user-hana", username: "hana"),
      ]
    )

    #expect(String(text.characters) == "Hi Ben Ortiz and Cam")
    let links = text.runs.compactMap { run in
      run.link.map { (String(text[run.range].characters), $0.path) }
    }
    #expect(links.map(\.0) == ["Ben Ortiz", "Cam"])
    #expect(links.map(\.1) == ["/people/ben", "/people/cam"])
  }

  // A mention from a newer server, or of someone a reader can't see, stays
  // plain text.
  @Test func leavesUnknownOrUnlinkedMentionsAsPlainText() throws {
    let mentions = try ScreenrJSON.decoder()
      .decode(
        [Mention].self,
        from: Data(
          #"[{"type":"group","start":0,"length":2},{"type":"member","start":3,"length":3}]"#.utf8
        )
      )
    let text = AttributedString(body: "We Ben", mentions: mentions)

    #expect(mentions.map(\.type) == [.unknown, .member])
    #expect(text.runs.allSatisfy { $0.link == nil })
  }

  private func usernames(_ picker: MentionPicker) -> [String] {
    picker.suggestions.compactMap { suggestion in
      guard case .person(let person) = suggestion else { return nil }
      return person.username
    }
  }

  // Waits for the typing pause to end and for the request it starts.
  private func settle(_ picker: MentionPicker) async {
    if let lookup = picker.lookup { await finish(lookup) }
  }
}
