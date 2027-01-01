import Foundation
import Testing

@testable import ScreenrKit

// The interactive feed's writes and reading state: composers, reactions,
// removals, title actions, spoilers, and incoming activity.
@MainActor
struct FeedModelTests {
  private let alice = "user-alice"
  private let benRecommend = "0601645c-005d-450f-8b22-ae05a508119d"
  private let aliceComment = "e22cb5a7-a2dd-4582-8f62-db3e31f2761b"
  private let alicePost = "872a205a-bab2-48f8-8c27-b737397eb469"
  private let benWantToWatch = "4300d142-345c-4077-8450-5146cef8a125"
  // Ben's review holds his card for Harbor Lights, with his Recommend.
  private let benReviewCard = "f0a222c0-d2f9-45e6-8f45-53413b726eed"
  // Alice's Finished entry holds her Paper Lanterns card, with her review and
  // Recommend at #2.
  private let aliceCard = "e1989f51-e93f-414c-8ae3-30f8ac20f409"
  // Alice is watching The Long Winter.
  private let aliceLongWinter = "398a02bb-53fa-4ee7-826e-9aa009db3b58"
  // Cam recommends Winter Garden, which Ben wants to watch.
  private let camRecommend = "d0c7482e-da0a-433b-8cbc-3731b07eb57a"
  private let today = "2026-12-03"
  private let snapshot: [FeedItem]

  init() throws {
    snapshot = try FeedFixtures.entries()
  }

  private func entry(_ id: String) throws -> FeedEntry {
    let layout = FeedLayout(snapshot: snapshot, accepted: nil, viewer: alice)
    return try #require(layout.entries.first { $0.id == id })
  }

  private func model(_ api: any ScreenrAPI, _ refreshes: RefreshCounter) -> FeedModel {
    FeedModel(api: api) { await refreshes.refresh() }
  }

  @Test func postsAReplyToACommentAndOpensItsGroup() async throws {
    let api = RecordingAPI(["comment": .success(["id": "10"])])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)
    let entry = try entry(benRecommend)
    let target = ComposerTarget.reply(entry: benRecommend, comment: "2")

    feed.open(target)
    feed.setBody("Adding it to my list.", for: target)
    await feed.post(target, in: entry)

    #expect(
      api.requests == [
        RecordingAPI.Sent(
          method: .post,
          action: "comment",
          query: [:],
          body: [
            "conversation": .string(benRecommend), "body": "Adding it to my list.",
            "spoiler": false, "replyTo": "2",
          ]
        )
      ]
    )
    #expect(refreshes.count == 1)
    #expect(feed.draft(for: target) == CommentDraft())
    #expect(feed.state(of: target) == .idle)
    // The composer closes, and the reply's group opens.
    #expect(!feed.isOpen(target))
    #expect(feed.thread(entry).groups.first { $0.id == "1" }?.disclosure == .expanded)
  }

  @Test func postsADirectCommentMarkedAsASpoiler() async throws {
    let api = RecordingAPI(["comment": .success(["id": "11"])])
    let feed = model(api, RefreshCounter())
    let target = ComposerTarget.entry(alicePost)

    feed.open(target)
    feed.setBody("  The butler did it.  ", for: target)
    feed.setSpoiler(true, for: target)
    await feed.post(target, in: try entry(alicePost))

    #expect(
      api.requests.first?.body == [
        "conversation": .string(alicePost), "body": "  The butler did it.  ", "spoiler": true,
      ]
    )
    #expect(!feed.isOpen(target))
  }

  @Test func keepsTheDraftAndShowsWhyAPostFailed() async throws {
    let api = RecordingAPI(["comment": .failure(.rejected(status: 400))])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)
    let target = ComposerTarget.entry(alicePost)

    feed.open(target)
    feed.setBody("Hello", for: target)
    await feed.post(target, in: try entry(alicePost))

    #expect(feed.isOpen(target))
    #expect(feed.draft(for: target).body == "Hello")
    #expect(feed.state(of: target) == .failed("The comment failed."))
    #expect(refreshes.count == 0)
  }

  // A draft the reader changed while it posted keeps the newer text, so its
  // composer stays open.
  @Test func keepsTheComposerOpenWhenTheDraftChangesWhilePosting() async throws {
    let api = GatedAPI(RecordingAPI(["comment": .success(["id": "13"])]))
    defer { api.open() }
    let feed = FeedModel(api: api) {}
    let target = ComposerTarget.entry(alicePost)
    let entry = try entry(alicePost)

    feed.open(target)
    feed.setBody("First thought", for: target)
    let posting = Task { await feed.post(target, in: entry) }
    try await api.waitForRequests(1)
    feed.setBody("First thought, and a second", for: target)
    api.open()
    await posting.value

    #expect(feed.isOpen(target))
    #expect(feed.draft(for: target).body == "First thought, and a second")
    #expect(feed.state(of: target) == .idle)
  }

  // Posting a reply closes only its own composer, not the one the reader
  // opened beneath another comment while it saved.
  @Test func keepsTheReplyComposerTheReaderMovedToWhilePosting() async throws {
    let item = try FeedFixtures.entry(
      alicePost,
      changing: [
        "comments": [
          FeedFixtures.comment("1", author: "ben"), FeedFixtures.comment("2", author: "cam"),
        ]
      ]
    )
    let entry = try #require(
      FeedLayout(snapshot: [item], accepted: nil, viewer: alice).entries.first
    )
    let api = GatedAPI(RecordingAPI(["comment": .success(["id": "3"])]))
    defer { api.open() }
    let feed = FeedModel(api: api) {}
    let toBen = ComposerTarget.reply(entry: alicePost, comment: "1")
    let toCam = ComposerTarget.reply(entry: alicePost, comment: "2")

    feed.open(toBen)
    feed.setBody("Agreed.", for: toBen)
    let posting = Task { await feed.post(toBen, in: entry) }
    try await api.waitForRequests(1)
    feed.open(toCam)
    api.open()
    await posting.value

    #expect(feed.draft(for: toBen) == CommentDraft())
    #expect(!feed.isOpen(toBen))
    #expect(feed.isOpen(toCam))
  }

  @Test func needsTextAndALiveTargetToPost() async throws {
    let api = RecordingAPI(["comment": .success(["id": "12"])])
    let feed = model(api, RefreshCounter())
    let blank = ComposerTarget.entry(alicePost)
    feed.setBody("   ", for: blank)
    #expect(!feed.canPost(blank, in: try entry(alicePost)))
    await feed.post(blank, in: try entry(alicePost))

    // Comment 1 is unavailable, so it cannot be a reply target.
    let placeholder = ComposerTarget.reply(entry: benRecommend, comment: "1")
    feed.setBody("Hi", for: placeholder)
    #expect(!feed.canPost(placeholder, in: try entry(benRecommend)))
    #expect(feed.replyTarget(placeholder, in: try entry(benRecommend)) == nil)
    await feed.post(placeholder, in: try entry(benRecommend))

    #expect(api.requests.isEmpty)
  }

  @Test func keepsEachDestinationsDraftThroughCancel() throws {
    let feed = model(RecordingAPI(), RefreshCounter())
    let direct = ComposerTarget.entry(aliceComment)
    let reply = ComposerTarget.reply(entry: aliceComment, comment: "3")

    feed.open(direct)
    feed.setBody("To the entry", for: direct)
    feed.open(reply)
    feed.setBody("To Ben", for: reply)
    feed.close(direct)
    feed.close(reply)

    #expect(!feed.isOpen(direct))
    #expect(!feed.isOpen(reply))
    #expect(feed.draft(for: direct).body == "To the entry")
    #expect(feed.draft(for: reply).body == "To Ben")
    #expect(feed.composerLabel(reply, in: try entry(aliceComment)) == "Replying to @ben")
  }

  // A notification's Reply that did not post waits in the shell for the
  // first feed that shows its entry, which opens the reply composer with the
  // text as its draft. A feed without the entry leaves it waiting.
  @Test func opensAReplyComposerWithAKeptReply() throws {
    let shell = ShellModel(api: RecordingAPI(), clock: TestClock())
    let target = ComposerTarget.reply(entry: aliceComment, comment: "3")
    shell.keepReply("Agreed.", for: target)

    let other = model(RecordingAPI(), RefreshCounter())
    other.restoreReplies(from: shell, in: [], viewer: alice)
    #expect(!other.isOpen(target))
    #expect(shell.keptReplies == [target: "Agreed."])

    let feed = model(RecordingAPI(), RefreshCounter())
    feed.restoreReplies(from: shell, in: snapshot, viewer: alice)
    #expect(feed.isOpen(target))
    #expect(feed.draft(for: target).body == "Agreed.")
    #expect(feed.canPost(target, in: try entry(aliceComment)))
    #expect(shell.keptReplies.isEmpty)
  }

  // A kept reply over the limit fits the composer as typing would.
  @Test func limitsAKeptReplyAsTheComposerDoes() {
    let shell = ShellModel(api: RecordingAPI(), clock: TestClock())
    let target = ComposerTarget.reply(entry: aliceComment, comment: "3")
    shell.keepReply(String(repeating: "🎬", count: 1_001), for: target)

    let feed = model(RecordingAPI(), RefreshCounter())
    feed.restoreReplies(from: shell, in: snapshot, viewer: alice)

    #expect(feed.draft(for: target).body == String(repeating: "🎬", count: 1_000))
  }

  // The server counts a comment's length in UTF-16 code units, as JavaScript
  // does, so most emoji count as two, and a cut never splits a character.
  @Test func limitsADraftTo2000CharactersAsTheServerCountsThem() {
    let feed = model(RecordingAPI(), RefreshCounter())
    let target = ComposerTarget.entry(alicePost)
    feed.setBody(String(repeating: "a", count: 2_100), for: target)
    #expect(feed.draft(for: target).body.count == 2_000)

    feed.setBody(String(repeating: "🎬", count: 2_000), for: target)
    #expect(feed.draft(for: target).body == String(repeating: "🎬", count: 1_000))

    feed.setBody(String(repeating: "a", count: 1_999) + "🎬", for: target)
    #expect(feed.draft(for: target).body == String(repeating: "a", count: 1_999))
  }

  @Test func reactsAndRemovesTheChosenReaction() async throws {
    let api = RecordingAPI(["reaction": .success(["ok": true])])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)
    let reply = ReactionTarget(entry: alicePost, reply: "8")
    let item = try entry(benRecommend)

    await feed.react(.care, to: reply, summary: [])
    await feed.react(.love, to: ReactionTarget(entry: benRecommend), summary: item.item.reactions)

    #expect(
      api.requests.map(\.body) == [
        ["item": .string(alicePost), "reply": "8", "kind": "care"],
        ["item": .string(benRecommend), "kind": .null],
      ]
    )
    #expect(refreshes.count == 2)
  }

  @Test func closesTheReactionPickerOnceAReactionSaves() async throws {
    let api = RecordingAPI(sequences: [
      "reaction": [.failure(.offline), .success(["ok": true])]
    ])
    let feed = model(api, RefreshCounter())
    let reply = ReactionTarget(entry: alicePost, reply: "8")

    feed.togglePicker(for: reply)
    #expect(feed.reactionPicker == reply)
    await feed.react(.wow, to: reply, summary: [])
    #expect(feed.reactionPicker == reply)
    #expect(feed.state(of: reply) == .failed("The reaction failed."))
    await feed.react(.wow, to: reply, summary: [])
    #expect(feed.reactionPicker == nil)
    #expect(feed.state(of: reply) == .idle)

    feed.togglePicker(for: reply)
    feed.togglePicker(for: reply)
    #expect(feed.reactionPicker == nil)
  }

  @Test func confirmsBeforeRemovingOnesOwnComment() async throws {
    let api = RecordingAPI(["remove-comment": .success(["ok": true])])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)
    let entry = try entry(aliceComment)
    let own = try #require(entry.comments.first { $0.id == "4" })
    let others = try #require(entry.comments.first { $0.id == "3" })

    #expect(feed.removal(of: own, in: entry.item, viewer: alice) == .delete)
    #expect(feed.removal(of: others, in: entry.item, viewer: alice) == .remove)
    let benEntry = try self.entry(benRecommend)
    let benReply = try #require(benEntry.comments.first { $0.id == "2" })
    #expect(feed.removal(of: benReply, in: benEntry.item, viewer: alice) == nil)

    feed.askToRemove(own, in: entry.item, viewer: alice)
    #expect(feed.confirmation?.message == "Delete this comment? Its text will be erased.")
    #expect(feed.confirmation?.action == "Delete")
    // The comment's Delete presents it, and no other control.
    #expect(feed.confirmation(at: .comment("4")) == feed.confirmation)
    #expect(feed.confirmation(at: .comment("3")) == nil)
    #expect(feed.confirmation(at: .entry(entry.item.id)) == nil)
    #expect(api.requests.isEmpty)
    await feed.confirm(try #require(feed.confirmation))

    #expect(api.requests.map(\.body) == [["id": "4"]])
    #expect(feed.confirmation == nil)
    #expect(refreshes.count == 1)
  }

  @Test func showsWhyARemovalFailed() async throws {
    let api = RecordingAPI(["remove-comment": .failure(.forbidden)])
    let feed = model(api, RefreshCounter())
    let entry = try entry(aliceComment)
    let comment = try #require(entry.comments.first { $0.id == "3" })

    feed.askToRemove(comment, in: entry.item, viewer: alice)
    #expect(feed.confirmation?.message == "Remove this comment? Its text will be erased.")
    await feed.confirm(try #require(feed.confirmation))

    #expect(feed.failure(for: .comment("3")) == "The remove-comment failed.")
  }

  @Test func deletesOnesOwnPost() async throws {
    let api = RecordingAPI(["remove-comment": .success(["ok": true])])
    let feed = model(api, RefreshCounter())
    let post = try entry(alicePost).item

    #expect(feed.canDelete(post, viewer: alice))
    #expect(!feed.canDelete(try entry(benRecommend).item, viewer: alice))
    feed.askToDelete(post)
    #expect(feed.confirmation?.message == "Delete this post? Its text will be erased.")
    #expect(feed.confirmation(at: .entry(alicePost)) == feed.confirmation)
    #expect(feed.confirmation(at: .comment(alicePost)) == nil)
    await feed.confirm(try #require(feed.confirmation))

    #expect(api.requests.map(\.body) == [["id": .string(alicePost)]])
  }

  // Recommend shows on every full entry with a title, the reader's own
  // included, and sends no surface.
  @Test func recommendsFromAFriendsEntryAndTheReadersOwn() async throws {
    let api = RecordingAPI(["activity": .success(["id": "new"])])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)

    await feed.toggleRecommend(try entry(benWantToWatch).item, viewer: alice)
    await feed.toggleRecommend(try entry(aliceLongWinter).item, viewer: alice)
    await feed.toggleRecommend(try entry(alicePost).item, viewer: alice)

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:105", "field": "recommended", "value": true],
        ["title": "tv:202", "field": "recommended", "value": true],
      ]
    )
    #expect(refreshes.count == 2)
    #expect(feed.titleActions.write == .idle)
  }

  // A reply moves its entry up the feed, unless it was first already. A Recommend
  // moves the reader's own entry for the title, whichever entry they gave it from.
  @Test func tellsWhatTheReaderDidFromWhatANewReadMoves() async throws {
    let feed = model(RecordingAPI(["activity": .success(["id": "new"])]), RefreshCounter())
    feed.receive(snapshot, viewer: alice)
    let later = JSONValue.string("2026-10-13T12:05:00Z")
    func change(_ id: String, _ fields: [String: JSONValue]) throws -> FeedChange {
      let changed = try FeedFixtures.entry(id, changing: fields)
      let read = snapshot.map { $0.id == id ? changed : $0 }
      return feed.change(from: snapshot, to: read, viewer: alice)
    }
    let own = FeedScrollTarget.entry(aliceLongWinter)
    #expect(try change(aliceLongWinter, ["activity_at": later]) == .read(moved: [own]))

    await feed.toggleRecommend(try entry(benWantToWatch).item, viewer: alice)

    #expect(
      try change(aliceLongWinter, ["activity_at": later])
        == .read(acted: [.entry(benWantToWatch)], moved: [own])
    )
    let reply = FeedFixtures.comment("20", author: "alice").merging(["created_at": later])
    let replied = FeedScrollTarget.entry(benWantToWatch)
    #expect(
      try change(benWantToWatch, ["comments": [reply]])
        == .read(acted: [replied], moved: [replied])
    )
    #expect(
      try change(benRecommend, ["comments": [reply]]) == .read(acted: [.entry(benRecommend)])
    )
    #expect(try change(benRecommend, ["display_name": "Benjamin"]) == .read())
  }

  // Alice's comment from a title page's Start a conversation, in the read that
  // first brings it, unlike one she posts elsewhere.
  @Test func tellsWhatTheReaderPostedAboveTheEntries() throws {
    let feed = model(RecordingAPI(), RefreshCounter())
    let before = snapshot.filter { $0.id != aliceComment }
    feed.receive(before, viewer: alice)
    func change(from old: [FeedItem], posted: String?) -> FeedChange {
      feed.change(from: old, to: snapshot, viewer: alice, posted: posted)
    }

    #expect(change(from: before, posted: aliceComment) == .post)
    #expect(change(from: before, posted: nil) == .read())
    #expect(change(from: before, posted: "still to come") == .read())
    #expect(change(from: snapshot, posted: aliceComment) == .read())
  }

  // As on the title page, withdrawing a ranked Recommend asks first, and so
  // does switching it to Want to watch or Not interested, inside the status
  // choices.
  @Test func asksBeforeATitleLeavesTheTop10() async throws {
    let api = RecordingAPI([
      "activity": .success(["id": "new"]), "watch-status": .success(["id": "1"]),
    ])
    let feed = model(api, RefreshCounter())
    // Alice recommends Night Crossing at #1.
    let ranked = try entry(benRecommend).item

    await feed.toggleRecommend(ranked, viewer: alice)
    let withdraw = try #require(feed.titleActions.leaving)
    #expect(
      withdraw.message
        == "Remove your recommendation? Night Crossing also leaves your top 10 at #1."
    )
    #expect(api.requests.isEmpty)
    await feed.titleActions.confirm(withdraw, for: try #require(feed.titleActions.header))
    #expect(
      api.requests.map(\.body) == [["title": "movie:101", "field": "recommended", "value": false]]
    )

    feed.openStatus(ranked, viewer: alice)
    let header = try #require(feed.titleActions.header)
    await feed.titleActions.choose(.wantToWatch, for: header, today: today)
    let switching = try #require(feed.titleActions.leaving)
    #expect(switching.action == "Switch to Want to watch")
    #expect(feed.titleActions.sheet == .status)
    await feed.titleActions.confirm(switching, for: header)
    #expect(feed.titleActions.sheet == nil)
    // Ben's entry is a Recommend.
    #expect(
      api.requests.last?.body == [
        "title": "movie:101", "status": "want_to_watch", "surface": "friend_recommendation",
      ]
    )

    // Not interested reports no surface.
    feed.openStatus(ranked, viewer: alice)
    await feed.titleActions.choose(.notInterested, for: header, today: today)
    let ignoring = try #require(feed.titleActions.leaving)
    #expect(ignoring.action == "Switch to Not interested")
    #expect(feed.titleActions.sheet == .status)
    await feed.titleActions.confirm(ignoring, for: header)
    #expect(feed.titleActions.sheet == nil)
    #expect(api.requests.last?.body == ["title": "movie:101", "status": "not_interested"])
  }

  // The status icon opens the title page's choices for the entry's title.
  // Want to watch from a friend's entry reports where it was saved; a card
  // with a friend's Recommend counts as one, whichever entry holds it.
  @Test func setsEachStatusWithTheEntrysSurface() async throws {
    let api = RecordingAPI(["watch-status": .success(["id": "1"])])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)

    let winterGarden = try entry(benWantToWatch).item
    feed.openStatus(winterGarden, viewer: alice)
    #expect(feed.titleActions.sheet == .status)
    let header = try #require(feed.titleActions.header)
    #expect(header.title.id == "movie:105")
    #expect(
      header.statusOptions == [.wantToWatch, .watching, .finished, .stopped, .notInterested]
    )
    await feed.titleActions.choose(.wantToWatch, for: header, today: today)
    #expect(feed.titleActions.sheet == nil)

    // Cam recommends Winter Garden.
    feed.openStatus(try entry(camRecommend).item, viewer: alice)
    await feed.titleActions.choose(.wantToWatch, for: header, today: today)

    // Alice ranks Harbor Lights, so Ben's card asks first.
    let card = try entry(benReviewCard).item
    #expect(card.combined?.map(\.itemType) == [.recommended, .topTen])
    feed.openStatus(card, viewer: alice)
    let harbor = try #require(feed.titleActions.header)
    #expect(harbor.statusOptions.contains(.caughtUp))
    await feed.titleActions.choose(.wantToWatch, for: harbor, today: today)
    await feed.titleActions.confirm(try #require(feed.titleActions.leaving), for: harbor)
    await feed.titleActions.choose(.finished, for: harbor, today: today)

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:105", "status": "want_to_watch", "surface": "friend_entry"],
        ["title": "movie:105", "status": "want_to_watch", "surface": "friend_recommendation"],
        ["title": "tv:201", "status": "want_to_watch", "surface": "friend_recommendation"],
        ["title": "tv:201", "status": "finished", "finishedOn": .string(today)],
      ]
    )
    #expect(refreshes.count == 4)
  }

  // From the reader's own entry, a status sends no surface, and Clear status
  // and the last-finished date work as on the title page.
  @Test func changesAndClearsTheReadersOwnStatusAndDate() async throws {
    let api = RecordingAPI([
      "watch-status": .success(["id": "1"]), "finished-date": .success(["ok": true]),
    ])
    let feed = model(api, RefreshCounter())

    feed.openStatus(try entry(aliceLongWinter).item, viewer: alice)
    let watching = try #require(feed.titleActions.header)
    #expect(watching.status == .watching)
    #expect(watching.showsFinishedDate)
    await feed.titleActions.choose(.wantToWatch, for: watching, today: today)
    await feed.titleActions.choose(nil, for: watching, today: today)

    // Alice finished Paper Lanterns on Sep 20.
    feed.openStatus(try entry(aliceCard).item, viewer: alice)
    let finished = try #require(feed.titleActions.header)
    #expect(finished.finishedOn == "2026-09-20")
    await feed.titleActions.saveFinishedDate("2026-09-21", for: finished)
    await feed.titleActions.saveFinishedDate(nil, for: finished)

    #expect(
      api.requests.map(\.body) == [
        ["title": "tv:202", "status": "want_to_watch"],
        ["title": "tv:202", "status": .null],
        ["title": "movie:102", "date": "2026-09-21"],
        ["title": "movie:102", "date": .null],
      ]
    )
  }

  // The status choices lead with the friends to watch the title with, whose
  // failed change shows on the entry they opened from.
  @Test func picksAFriendFromAnEntrysStatus() async throws {
    let api = RecordingAPI(sequences: [
      "pick": [.success(["ok": true]), .failure(.rejected(status: 404))]
    ])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)
    guard case .feed(let page) = try screen("screen/feed/pick").content else {
      Issue.record("screen/feed/pick is not a feed")
      return
    }
    feed.receive(page.conversations, pickFriends: page.pickFriends, viewer: alice)
    let orchard = try #require(page.conversations.first { $0.titleId == "movie:103" })

    feed.openStatus(orchard, viewer: alice)
    let header = try #require(feed.titleActions.header)
    let cam = try #require(feed.titleActions.statusSheetPicks(header)?.offered)
    #expect(cam.username == "cam")
    await feed.titleActions.changePick(.save, with: cam, for: header)
    #expect(feed.titleActions.sheet == nil)
    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:103", "target": "user-cam", "change": "save"]
      ]
    )
    #expect(refreshes.count == 1)

    feed.openStatus(orchard, viewer: alice)
    await feed.titleActions.changePick(.remove, with: cam, for: header)
    #expect(feed.titleFailure(for: orchard, at: .pick) == "The pick failed.")

    // A read that brings only other friends reaches the open sheet.
    feed.openStatus(orchard, viewer: alice)
    let friends = PickFriends(friends: [cam], lastId: nil)
    feed.receive(page.conversations, pickFriends: friends, viewer: alice)
    #expect(feed.titleActions.header?.picks?.label == "Watch together")
  }

  // A last-finished date exists only alongside a progress status, so a date
  // with none, as a server before issue #789 sends after Clear status, Want to
  // watch, or Not interested, offers no Last finished field.
  @Test func offersTheFinishedDateOnlyWithAProgressStatus() throws {
    for status: JSONValue in [.null, "want_to_watch", "not_interested"] {
      let item = try FeedFixtures.entry(aliceCard, changing: ["viewer_status": status])
      let header = try #require(TitleHeader(item))
      #expect(header.finishedOn == "2026-09-20")
      #expect(!header.showsFinishedDate)
    }
  }

  // Rate or review opens the review form from the reader's saved review of
  // the entry's title, or empty, and saves, edits, and removes it.
  @Test func savesEditsAndRemovesAReview() async throws {
    let api = RecordingAPI([
      "review": .success(["id": "1"]), "remove-review": .success(["ok": true]),
    ])
    let refreshes = RefreshCounter()
    let feed = model(api, refreshes)

    feed.openReview(try entry(aliceCard).item, viewer: alice)
    var editor = feed.titleActions.review
    #expect(feed.titleActions.sheet == .review)
    #expect(editor.draft == ReviewDraft(rating: 3, body: "Lovely score, slow middle."))
    editor.rate(5)
    await feed.titleActions.saveReview(for: try #require(feed.titleActions.header))
    #expect(feed.titleActions.sheet == nil)

    feed.openReview(try entry(benWantToWatch).item, viewer: alice)
    editor = feed.titleActions.review
    #expect(editor.draft == ReviewDraft())
    editor.setText(MentionDraft(body: "Gorgeous."))
    editor.setSpoiler(true)
    await feed.titleActions.saveReview(for: try #require(feed.titleActions.header))

    feed.openReview(try entry(aliceCard).item, viewer: alice)
    await feed.titleActions.removeReview(for: try #require(feed.titleActions.header))
    #expect(feed.titleActions.sheet == nil)

    #expect(
      api.requests.map(\.body) == [
        [
          "title": "movie:102", "rating": 5, "body": "Lovely score, slow middle.",
          "spoiler": false,
        ],
        ["title": "movie:105", "rating": .null, "body": "Gorgeous.", "spoiler": true],
        ["title": "movie:102"],
      ]
    )
    #expect(refreshes.count == 3)
  }

  // A failure shows beneath its control on the entry the actions last acted
  // for, until they act for another, whose controls then present the top 10
  // confirmation.
  @Test func showsWhyATitleActionFailedBeneathItsControl() async throws {
    let api = RecordingAPI([
      "watch-status": .failure(.server(status: 503)), "activity": .failure(.server(status: 503)),
    ])
    let feed = model(api, RefreshCounter())
    let winterGarden = try entry(benWantToWatch).item
    let longWinter = try entry(aliceLongWinter).item

    feed.openStatus(winterGarden, viewer: alice)
    let header = try #require(feed.titleActions.header)
    await feed.titleActions.choose(.watching, for: header, today: today)

    #expect(feed.titleFailure(for: winterGarden, at: .status) == "The watch-status failed.")
    #expect(feed.titleFailure(for: winterGarden, at: .recommend) == nil)
    #expect(feed.titleFailure(for: longWinter, at: .status) == nil)
    #expect(feed.actsForTitle(of: winterGarden))
    #expect(!feed.actsForTitle(of: longWinter))
    #expect(feed.titleActions.write == .idle)
    feed.openStatus(longWinter, viewer: alice)
    #expect(feed.titleFailure(for: winterGarden, at: .status) == nil)
    #expect(feed.titleFailure(for: longWinter, at: .status) == nil)
    #expect(!feed.actsForTitle(of: winterGarden))
    #expect(feed.actsForTitle(of: longWinter))

    await feed.toggleRecommend(winterGarden, viewer: alice)
    #expect(feed.titleFailure(for: winterGarden, at: .recommend) == "The activity failed.")
    #expect(feed.titleFailure(for: winterGarden, at: .status) == nil)
  }

  // A review whose save fails after its form closed says so on its own entry,
  // though the actions have since acted for another.
  @Test func showsWhyAClosedReviewFailedOnItsEntry() async throws {
    let api = GatedAPI(RecordingAPI(["review": .failure(.server(status: 503))]))
    defer { api.open() }
    let feed = model(api, RefreshCounter())
    let paperLanterns = try entry(aliceCard).item
    let winterGarden = try entry(benWantToWatch).item

    feed.openReview(paperLanterns, viewer: alice)
    let header = try #require(feed.titleActions.header)
    let saving = Task { await feed.titleActions.saveReview(for: header) }
    try await api.waitForRequests(1)
    feed.titleActions.sheet = nil
    feed.openReview(winterGarden, viewer: alice)
    api.open()
    await finish(saving)

    #expect(
      feed.titleActions.reviewFailure(for: header, on: paperLanterns.id)
        == "Your review could not be saved. The review failed."
    )
    #expect(feed.titleActions.reviewFailure(for: header, on: winterGarden.id) == nil)
    #expect(feed.titleActions.sheet == .review)
    #expect(feed.titleActions.review.state == .idle)
    feed.titleActions.sheet = nil
    feed.openReview(paperLanterns, viewer: alice)
    #expect(feed.titleActions.reviewFailure(for: header, on: paperLanterns.id) == nil)
  }

  // An open sheet follows the reader's place for its title in each new
  // snapshot, as a title page's does with each read.
  @Test func keepsTheTitlesPlaceCurrentAcrossSnapshots() throws {
    let feed = model(RecordingAPI(), RefreshCounter())
    feed.openStatus(try entry(benWantToWatch).item, viewer: alice)
    #expect(feed.titleActions.header?.status == nil)

    let watching = try FeedFixtures.entry(
      camRecommend,
      changing: ["viewer_status": "watching", "viewer_finished_on": "2026-11-30"]
    )
    feed.receive(snapshot.filter { $0.titleId != "movie:105" } + [watching], viewer: alice)

    #expect(feed.titleActions.header?.status == .watching)
    #expect(feed.titleActions.header?.finishedOn == "2026-11-30")
    #expect(feed.titleActions.sheet == .status)
  }

  @Test func hidesSpoilersUntilRevealed() throws {
    let feed = model(RecordingAPI(), RefreshCounter())
    let review = try entry("f0a222c0-d2f9-45e6-8f45-53413b726eed")
    let comment = try entry(aliceComment)
    let spoilerReply = try #require(comment.comments.first { $0.id == "5" })
    let plainReply = try #require(comment.comments.first { $0.id == "4" })

    #expect(feed.isHidden(review.item))
    #expect(!feed.isHidden(comment.item))
    #expect(feed.isHidden(spoilerReply))
    #expect(!feed.isHidden(plainReply))

    feed.reveal(review.item)
    feed.reveal(spoilerReply)

    #expect(!feed.isHidden(review.item))
    #expect(!feed.isHidden(spoilerReply))
  }

  // More stays open for its own entry as the feed reads again.
  @Test func showsAllOfAnEntrysWordsAfterMore() throws {
    let feed = model(RecordingAPI(), RefreshCounter())
    let comment = try entry(aliceComment).item
    #expect(!feed.showsAllWords(of: comment))

    feed.showAllWords(of: comment)
    feed.receive(snapshot, viewer: alice)

    #expect(feed.showsAllWords(of: comment))
    #expect(!feed.showsAllWords(of: try entry(alicePost).item))
  }

  @Test func showsIncomingActivityWhenTheReaderAsks() throws {
    let feed = model(RecordingAPI(), RefreshCounter())
    let review = "f0a222c0-d2f9-45e6-8f45-53413b726eed"
    feed.receive(snapshot.filter { $0.id != review }, viewer: alice)

    #expect(feed.layout(snapshot, viewer: alice).incoming == 1)
    feed.showIncoming(snapshot, viewer: alice)
    #expect(feed.layout(snapshot, viewer: alice).incoming == 0)
    #expect(feed.layout(snapshot, viewer: alice).entries.contains { $0.id == review })
  }

  @Test func showsEarlierCommentsAndTogglesGroups() throws {
    let base = try FeedFixtures.json(alicePost)
    let item = try FeedFixtures.decode(
      base.merging([
        "comments": .array(
          (1...4).map { FeedFixtures.comment("\($0)", author: "ben") } + [
            FeedFixtures.comment("5", author: "cam", root: "4")
          ]
        )
      ])
    )
    let feed = model(RecordingAPI(), RefreshCounter())
    feed.receive([item], viewer: alice)
    let entry = try #require(feed.layout([item], viewer: alice).entries.first)

    #expect(feed.thread(entry).earlier == .hidden(live: 1))
    feed.showEarlier(in: entry.id)
    #expect(feed.thread(entry).earlier == .allShown)

    feed.toggle(try #require(feed.thread(entry).groups.last), in: entry.id)
    #expect(feed.thread(entry).groups.last?.disclosure == .expanded)
    feed.open(.reply(entry: entry.id, comment: "5"))
    feed.toggle(try #require(feed.thread(entry).groups.last), in: entry.id)
    #expect(feed.thread(entry).groups.last?.disclosure == .collapsed)
    // Hiding the group closes the reply composer within it.
    #expect(!feed.isOpen(.reply(entry: entry.id, comment: "5")))
  }

  @Test func scrollsToALinkedReplyOnceItsDiscussionShows() throws {
    let feed = model(RecordingAPI(), RefreshCounter())
    let layout = feed.layout(snapshot, viewer: alice)
    let reply = LinkTarget(item: aliceComment, reply: "4")
    #expect(feed.scrollTarget(reply, in: layout) == .comment("4"))
    #expect(
      feed.scrollTarget(LinkTarget(item: alicePost, reply: nil), in: layout) == .entry(alicePost)
    )

    // A spoiler entry hides its discussion, so its link reaches the entry first.
    let spoiler = "d5c4b90c-6ca6-40f7-83ca-ce19d41f44cc"
    let hidden = LinkTarget(item: spoiler, reply: "99")
    #expect(feed.scrollTarget(hidden, in: layout) == .entry(spoiler))
    #expect(feed.scrollTarget(LinkTarget(item: "missing", reply: nil), in: layout) == nil)
  }
}
