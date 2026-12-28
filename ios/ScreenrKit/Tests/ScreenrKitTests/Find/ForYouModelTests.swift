import Foundation
import Testing

@testable import ScreenrKit

// For you's visits, with their New marks and count, its cards' watch status,
// Recommend, and review, and its notes and dismissals, including the writes
// that fail.
@MainActor
struct ForYouModelTests {
  private let refreshes = RefreshCounter()

  private func model(_ api: any ScreenrAPI) -> ForYouModel {
    ForYouModel(api: api, refresh: refreshes.refresh)
  }

  // An API whose writes all succeed.
  private func api() -> RecordingAPI {
    RecordingAPI([
      "open-recommendations": Self.done, "recommendation-note": Self.done,
      "dismiss-recommendation": Self.done, "watch-status": Self.done,
      "activity": Self.done, "review": .success(["id": "1"]),
    ])
  }

  private static let done = RecordingAPI.Reply.success(["ok": true])

  private func list(_ waiting: JSONValue..., past: [JSONValue] = []) throws -> ForYou {
    try FindData.decode(FindData.forYou(waiting: waiting, pastCount: past.count, past: past))
  }

  private func marked(_ model: ForYouModel, in list: ForYou) -> [String] {
    list.waiting.filter(model.isMarkedNew).map(\.id)
  }

  private func opens(_ api: RecordingAPI) -> Int {
    api.requests.count { $0.action == "open-recommendations" }
  }

  // What each visit told the server it had shown.
  private func shown(_ api: RecordingAPI) -> [JSONValue?] {
    api.requests.filter { $0.action == "open-recommendations" }.map(\.body)
  }

  // Shows the tab, as choosing it on the screen does.
  private func visit(_ model: ForYouModel) {
    model.appActivityChanged(true)
    model.screenShows(true)
    model.tabShows(true)
  }

  // Waits for the visit's report, if it sent one.
  private func reported(_ model: ForYouModel) async {
    if let task = model.reportTask { await finish(task) }
  }

  // MARK: - Trailers

  // The player keeps the trailer it opened with, though a read then fails or
  // the card leaves the list.
  @Test func playsAWaitingCardsTrailer() throws {
    let list = try FindData.page("screen/search/for-you").forYou
    let model = model(api())
    model.receive(list)
    let night = try #require(list.waiting.first { $0.title.id == "movie:101" })
    let trailer = Trailer(key: "nightCross1", name: "Official Trailer")

    model.playTrailer(of: night)

    let playing = CardTrailer(id: night.id, name: "Night Crossing", trailer: trailer)
    #expect(model.trailer == playing)
    model.receive(nil)
    model.receive(try self.list())
    #expect(model.trailer == playing)
  }

  // A title without a trailer has none to play, and neither does a card from a
  // server without the field.
  @Test func playsNothingWithoutATrailer() throws {
    let list = try FindData.page("screen/search/for-you").forYou
    let winter = try #require(list.waiting.first { $0.title.id == "tv:202" })
    let earlier = try #require(try self.list(FindData.waiting("1")).waiting.first)
    let model = model(api())
    for card in [winter, earlier] {
      #expect(card.trailer == nil)
      model.playTrailer(of: card)
      #expect(model.trailer == nil)
    }
  }

  // MARK: - Visits

  @Test func countsWhatIsNew() throws {
    let fixture = try FindData.page("screen/search/for-you")
    let answered = try FindData.page("screen/search/for-you-answered")
    #expect(fixture.forYou.newCount == 3)
    #expect(answered.forYou.newCount == 0)
    #expect(try FindData.page("screen/search/default").forYou.newCount == 0)
  }

  // The read brings the tab with every list, so only showing it counts as a
  // visit.
  @Test func clearsTheCountOnceTheTabShows() async throws {
    let api = api()
    let model = model(api)
    let list = try list(FindData.waiting("1"), FindData.waiting("2", isNew: true))

    model.appActivityChanged(true)
    model.receive(list)
    model.screenShows(true)
    #expect(model.reportTask == nil)

    model.tabShows(true)
    await reported(model)
    #expect(shown(api) == [["through": "2"]])
    #expect(refreshes.count == 1)
  }

  // A read that a write or a pull began can answer after the phone locks. The
  // member sees what it brings only on the return, still marked New.
  @Test func countsAnArrivalOnlyOnceTheAppIsActive() async throws {
    let api = api()
    let model = model(api)
    let list = try list(FindData.waiting("1"), FindData.waiting("2", isNew: true))
    visit(model)
    model.receive(try self.list(FindData.waiting("1")))
    model.appActivityChanged(false)
    model.receive(list)
    #expect(model.reportTask == nil)

    model.appActivityChanged(true)
    await reported(model)
    #expect(shown(api) == [["through": "2"]])
    #expect(marked(model, in: list) == ["2"])
  }

  // Locking the phone can cut a report off, so a return sends it again while
  // the list still calls something new.
  @Test func reportsAgainOnAReturn() async throws {
    let api = RecordingAPI(["open-recommendations": .failure(.server(status: 500))])
    let model = model(api)
    visit(model)
    model.receive(try list(FindData.waiting("1", isNew: true)))
    await reported(model)
    model.appActivityChanged(false)
    model.appActivityChanged(true)
    await reported(model)
    #expect(opens(api) == 2)

    model.receive(try list(FindData.waiting("1")))
    model.appActivityChanged(false)
    model.appActivityChanged(true)
    await reported(model)
    #expect(opens(api) == 2)
  }

  @Test func tellsTheServerNothingWithoutAnythingNew() throws {
    let api = api()
    let model = model(api)
    visit(model)
    model.receive(try list(FindData.waiting("1")))
    model.receive(try list())
    #expect(model.reportTask == nil)
  }

  // The visit also reads the bell's notification of what is new, so the read
  // that follows brings the lower count, with no poll between.
  @Test func updatesTheBellsCountWithTheVisit() async throws {
    let reads = try ["for-you", "for-you-answered"]
      .map { name in
        let body = try TestFixtures.body("screen/search/\(name)")
        return RecordingAPI.Reply.success(try JSONDecoder().decode(JSONValue.self, from: body))
      }
    let api = RecordingAPI(sequences: ["screen": reads, "open-recommendations": [Self.done]])
    let shell = ShellModel(api: api, clock: TestClock())
    let screen = try #require(shell.screenModel(for: .search()))
    let model = ForYouModel(api: api) { await screen.refresh() }
    await screen.refresh()
    guard case .search(let page)? = screen.screen?.content else {
      Issue.record("Find a title did not load")
      return
    }
    #expect(shell.unreadNotifications == 10)

    visit(model)
    model.receive(page.forYou)
    await reported(model)
    #expect(api.requests.map(\.action) == ["screen", "open-recommendations", "screen"])
    #expect(shell.unreadNotifications == 9)
  }

  // The read after the visit began calls none of them new, and its marks
  // last until the member leaves the tab.
  @Test func keepsTheNewMarksThroughTheVisit() async throws {
    let model = model(api())
    let before = try list(FindData.waiting("1"), FindData.waiting("2", isNew: true))
    let after = try list(FindData.waiting("1"), FindData.waiting("2"))
    visit(model)
    model.receive(before)
    await reported(model)
    model.receive(after)
    #expect(marked(model, in: after) == ["2"])

    // A failed read hides the tab for a moment and ends nothing.
    model.receive(nil)
    model.receive(after)
    #expect(marked(model, in: after) == ["2"])

    model.tabShows(false)
    model.tabShows(true)
    #expect(marked(model, in: after) == [])
  }

  // Coming back from a title page, the list shows the read from before it
  // opened until the next one answers.
  @Test func marksNothingNewAgainFromAnOldRead() async throws {
    let model = model(api())
    let stale = try list(FindData.waiting("1", isNew: true))
    visit(model)
    model.receive(stale)
    await reported(model)
    #expect(marked(model, in: stale) == ["1"])

    model.screenShows(false)
    #expect(marked(model, in: stale) == [])
    model.screenShows(true)
    #expect(marked(model, in: stale) == [])

    let arrived = try list(FindData.waiting("1"), FindData.waiting("2", isNew: true))
    model.receive(arrived)
    #expect(marked(model, in: arrived) == ["2"])
  }

  // The count is still 1 after the read, but of another recommendation.
  @Test func clearsTheCountAgainForAnArrivalAsItClears() async throws {
    let api = api()
    let model = model(api)
    visit(model)
    model.receive(try list(FindData.waiting("1", isNew: true)))
    await reported(model)
    let arrived = try list(FindData.waiting("1"), FindData.waiting("2", isNew: true))
    model.receive(arrived)
    await reported(model)
    #expect(opens(api) == 2)
    #expect(marked(model, in: arrived) == ["1", "2"])

    // Polls that repeat what the server was told send nothing more.
    model.receive(arrived)
    await reported(model)
    #expect(opens(api) == 2)
  }

  // A failure keeps the count for the next visit, or the next read after a
  // failed one, to clear, and says nothing.
  @Test func triesTheCountAgainAfterAFailure() async throws {
    let api = RecordingAPI(["open-recommendations": .failure(.server(status: 500))])
    let model = model(api)
    let list = try list(FindData.waiting("1", isNew: true))
    visit(model)
    model.receive(list)
    await reported(model)
    model.receive(list)
    await reported(model)
    #expect(opens(api) == 1)
    #expect(refreshes.count == 0)

    model.receive(nil)
    model.receive(list)
    await reported(model)
    #expect(opens(api) == 2)

    model.tabShows(false)
    model.tabShows(true)
    await reported(model)
    #expect(opens(api) == 3)
  }

  // MARK: - Watch status

  @Test func savesWantToWatchFromTheTab() async throws {
    let api = api()
    let model = model(api)
    let list = try list(FindData.waiting("1"), FindData.waiting("2"))
    model.receive(list)

    model.openStatus(list.waiting[0])
    #expect(model.titleActions.sheet == .status)
    let header = try #require(model.titleActions.header)
    await model.titleActions.choose(.wantToWatch, for: header, today: "2026-10-13")

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:1", "status": "want_to_watch", "surface": "for_you"]
      ]
    )
    #expect(refreshes.count == 1)
  }

  // A title leaves the top 10 with its Recommend, so the card asks first, and
  // stops asking once a read shows the title has left it.
  @Test func asksBeforeATopTenTitleLeaves() async throws {
    let api = api()
    let model = model(api)
    let ranked = try list(FindData.waiting("1", recommended: true, rank: 3))
    model.receive(ranked)
    model.openStatus(ranked.waiting[0])
    let header = try #require(model.titleActions.header)
    await model.titleActions.choose(.notInterested, for: header, today: "2026-10-13")
    #expect(model.titleActions.leaving != nil)
    #expect(api.requests.isEmpty)

    model.receive(try list(FindData.waiting("1")))
    #expect(model.titleActions.leaving == nil)

    // A rank without the Recommend that keeps it counts for nothing.
    let unranked = try list(FindData.waiting("1", rank: 3))
    #expect(TitleHeader(unranked.waiting[0]).rank == nil)
  }

  @Test func reportsAFailedStatusBeneathItsCard() async throws {
    let model = model(RecordingAPI(["watch-status": .failure(.server(status: 500))]))
    let list = try list(FindData.waiting("1"), FindData.waiting("2"))
    model.receive(list)
    model.openStatus(list.waiting[0])
    let header = try #require(model.titleActions.header)
    await model.titleActions.choose(.watching, for: header, today: "2026-10-13")

    #expect(model.failure(for: list.waiting[0]) == "The watch-status failed.")
    #expect(model.failure(for: list.waiting[1]) == nil)
    model.openStatus(list.waiting[1])
    #expect(model.failure(for: list.waiting[1]) == nil)
    #expect(model.actsForTitle(of: list.waiting[1]))
    #expect(!model.actsForTitle(of: list.waiting[0]))
  }

  // MARK: - Recommend and review

  // Neither kind of card leaves its list for it, and the read that follows
  // shows the choice.
  @Test func recommendsAWaitingAndAPastTitle() async throws {
    let api = api()
    let model = model(api)
    let list = try list(
      FindData.waiting("1"),
      past: [FindData.past("4"), FindData.past("5", recommended: true)]
    )
    model.receive(list)
    await model.toggleRecommend(list.waiting[0])
    await model.toggleRecommend(list.past[0])
    await model.toggleRecommend(list.past[1])
    #expect(api.requests.map(\.action) == ["activity", "activity", "activity"])
    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:1", "field": "recommended", "value": true],
        ["title": "movie:4", "field": "recommended", "value": true],
        ["title": "movie:5", "field": "recommended", "value": false],
      ]
    )
    #expect(refreshes.count == 3)
  }

  // Withdrawing a top 10 title's Recommend asks first, at its own card, and
  // stops asking once a read shows the title has left the top 10.
  @Test func asksBeforeAPastTopTenTitleIsWithdrawn() async throws {
    let api = api()
    let model = model(api)
    let ranked = try list(
      FindData.waiting("1"),
      past: [FindData.past("4", recommended: true, rank: 2), FindData.past("5")]
    )
    model.receive(ranked)
    await model.toggleRecommend(ranked.past[0])
    #expect(model.titleActions.leaving == .withdraw(name: "Title 4", rank: 2))
    #expect(model.actsForTitle(of: ranked.past[0]))
    #expect(!model.actsForTitle(of: ranked.past[1]))
    #expect(!model.actsForTitle(of: ranked.waiting[0]))
    #expect(api.requests.isEmpty)

    model.receive(try list(FindData.waiting("1"), past: [FindData.past("4"), FindData.past("5")]))
    #expect(model.titleActions.leaving == nil)
  }

  // The form starts from the saved review of either kind of card's title, and
  // empty without one.
  @Test func opensTheSavedReview() async throws {
    let api = api()
    let model = model(api)
    let list = try list(
      FindData.waiting("1", review: FindData.review("Quiet.", rating: 4, spoiler: true)),
      FindData.waiting("2"),
      past: [FindData.past("4", review: FindData.review("Too long."))]
    )
    model.receive(list)
    model.openReview(list.waiting[0])
    #expect(model.titleActions.sheet == .review)
    #expect(
      model.titleActions.review.draft == ReviewDraft(rating: 4, body: "Quiet.", spoiler: true)
    )
    model.titleActions.sheet = nil

    model.openReview(list.past[0])
    #expect(model.titleActions.review.draft == ReviewDraft(body: "Too long."))
    model.titleActions.sheet = nil

    model.openReview(list.waiting[1])
    #expect(model.titleActions.review.draft == ReviewDraft())
    model.titleActions.review.rate(5)
    let header = try #require(model.titleActions.header)
    await model.titleActions.saveReview(for: header)
    #expect(model.titleActions.sheet == nil)
    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:2", "rating": 5, "body": "", "spoiler": false]
      ]
    )
  }

  @Test func reportsAFailedRecommendOnItsCard() async throws {
    let model = model(RecordingAPI(["activity": .failure(.server(status: 500))]))
    let list = try list(FindData.waiting("1"), past: [FindData.past("4"), FindData.past("5")])
    model.receive(list)
    await model.toggleRecommend(list.past[0])
    #expect(model.failure(for: list.past[0]) == "The activity failed.")
    #expect(model.failure(for: list.past[1]) == nil)
    #expect(model.failure(for: list.waiting[0]) == nil)

    await model.toggleRecommend(list.waiting[0])
    #expect(model.failure(for: list.waiting[0]) == "The activity failed.")
    #expect(model.failure(for: list.past[0]) == nil)
  }

  // A server without them sends a past recommendation none of the member's
  // Recommend, rank, and review.
  @Test func readsAPastRecommendationFromAnOlderServer() throws {
    guard case .object(var item) = FindData.past("4") else {
      Issue.record("Expected an object")
      return
    }
    for field in ["viewerRecommended", "viewerTopTenRank", "viewerReview"] { item[field] = nil }
    let past: PastRecommendation = try FindData.decode(.object(item))
    #expect(!past.header.recommended)
    #expect(past.header.review == nil)
  }

  // The link names the title alone, since only the member may know that their
  // agent recommended it. The title page opened from the card still reports
  // where it was.
  @Test func sharesOnlyTheTitle() throws {
    let list = try list(FindData.waiting("1"), past: [FindData.past("4")])
    let waiting = list.waiting[0].destination
    let past = list.past[0].destination
    #expect(waiting.saveSurface == .forYou)
    #expect(past.saveSurface == .forYou)
    #expect(waiting.shareURL.absoluteString == "https://screenr.club/titles/movie/1")
    #expect(past.shareURL.absoluteString == "https://screenr.club/titles/movie/4")
  }

  // MARK: - Dismissals

  // It opens no form and leaves the saved note as it is.
  @Test func dismissesAtOnce() async throws {
    let api = api()
    let model = model(api)
    await model.dismiss(try list(FindData.waiting("1", note: "Later.")).waiting[0])
    #expect(model.form == nil)
    #expect(api.requests.map(\.action) == ["dismiss-recommendation"])
    #expect(api.requests.map(\.body) == [["id": "1"]])
    #expect(refreshes.count == 1)
    #expect(!model.isSaving)
  }

  // The failure lasts through reads until the member acts on a card again.
  @Test func reportsAFailedDismissalBeneathItsCard() async throws {
    let failed = RecordingAPI.Reply.failure(.server(status: 500))
    let api = RecordingAPI(sequences: [
      "watch-status": [failed], "dismiss-recommendation": [failed, failed, Self.done],
    ])
    let model = model(api)
    let list = try list(FindData.waiting("1"), FindData.waiting("2"))
    let item = list.waiting[0]
    let message = "The dismiss-recommendation failed."
    model.receive(list)
    model.openStatus(item)
    let header = try #require(model.titleActions.header)
    await model.titleActions.choose(.watching, for: header, today: "2026-10-13")

    await model.dismiss(item)
    model.receive(nil)
    model.receive(list)
    #expect(model.failure(for: item) == message)
    #expect(model.failure(for: list.waiting[1]) == nil)
    #expect(!model.isSaving)
    model.openStatus(item)
    #expect(model.failure(for: item) == nil)

    await model.dismiss(item)
    #expect(model.failure(for: item) == message)
    model.openNote(item)
    #expect(model.failure(for: item) == nil)
    #expect(refreshes.count == 0)

    await model.dismiss(item)
    #expect(model.failure(for: item) == nil)
    #expect(refreshes.count == 1)
  }

  // Reviews whose saves fail after their forms closed say so on their own
  // cards, though the actions have since acted for another, until the review
  // opens again or a read brings another saved one.
  @Test func showsWhyClosedReviewsFailedOnTheirCards() async throws {
    let api = GatedAPI(RecordingAPI(["review": .failure(.server(status: 503))]))
    defer { api.open() }
    let model = model(api)
    let waiting = try list(
      FindData.waiting("1"),
      FindData.waiting("2"),
      FindData.waiting("3")
    )
    .waiting
    var saves: [Task<Void, Never>] = []
    for item in waiting.prefix(2) {
      model.openReview(item)
      model.titleActions.review.rate(4)
      let header = try #require(model.titleActions.header)
      saves.append(Task { await model.titleActions.saveReview(for: header) })
      try await api.waitForRequests(saves.count)
      model.titleActions.sheet = nil
    }
    model.openStatus(waiting[2])
    api.open()
    for save in saves { await finish(save) }

    let message = "Your review could not be saved. The review failed."
    #expect(waiting.map { model.reviewFailure(for: $0) } == [message, message, nil])
    #expect(waiting.map { model.failure(for: $0) } == [nil, nil, nil])
    #expect(model.titleActions.sheet == .status)

    let saved = FindData.waiting("1", review: FindData.review("Quiet."))
    #expect(model.reviewFailure(for: try list(saved).waiting[0]) == nil)
    model.openReview(waiting[1])
    #expect(model.reviewFailure(for: waiting[1]) == nil)
  }

  // Until the first answers, a second tap sends nothing, on any card.
  @Test func dismissesOneAtATime() async throws {
    let api = GatedAPI(api())
    let model = model(api)
    let waiting = try list(FindData.waiting("1"), FindData.waiting("2")).waiting
    let dismissing = Task { await model.dismiss(waiting[0]) }
    try await api.waitForRequests(1)
    #expect(model.isSaving)
    await model.dismiss(waiting[0])
    await model.dismiss(waiting[1])
    model.openStatus(waiting[1])
    #expect(model.titleActions.sheet == nil)
    model.openNote(waiting[1])
    #expect(model.form == nil)
    model.openReview(waiting[1])
    #expect(model.titleActions.sheet == nil)
    await model.toggleRecommend(waiting[1])

    api.open()
    await finish(dismissing)
    #expect(api.requests.map(\.body) == [["id": "1"]])
    #expect(!model.isSaving)
  }

  // A swipe still reaches Dismiss while a card's status saves.
  @Test func dismissesNothingWhileAStatusSaves() async throws {
    let api = GatedAPI(api())
    let model = model(api)
    let list = try list(FindData.waiting("1"))
    model.receive(list)
    model.openStatus(list.waiting[0])
    let header = try #require(model.titleActions.header)
    let choosing = Task {
      await model.titleActions.choose(.watching, for: header, today: "2026-10-13")
    }
    try await api.waitForRequests(1)
    #expect(model.isSaving)
    await model.dismiss(list.waiting[0])

    api.open()
    await finish(choosing)
    #expect(api.requests.map(\.action) == ["watch-status"])
  }

  // MARK: - Notes

  @Test func savesAChangedNote() async throws {
    let api = api()
    let model = model(api)
    model.openNote(try list(FindData.waiting("1", note: "Later.")).waiting[0])
    let form = try #require(model.form)
    #expect(form.name == "Title 1")
    #expect(form.text == "Later.")
    #expect(!form.canSend)
    form.setText(" Later. ")
    #expect(!form.canSend)

    form.setText("  This weekend. ")
    await model.send(form)
    #expect(model.form == nil)
    #expect(api.requests.map(\.action) == ["recommendation-note"])
    #expect(api.requests.map(\.body) == [["id": "1", "note": "This weekend."]])
    #expect(refreshes.count == 1)
  }

  // Blank text removes the note, as Remove note does after its confirmation.
  @Test func removesANote() async throws {
    let api = api()
    let model = model(api)
    let item = try list(FindData.waiting("1", note: "Later.")).waiting[0]
    model.openNote(item)
    let blank = try #require(model.form)
    blank.setText(" ")
    await model.send(blank)
    #expect(model.form == nil)

    model.openNote(item)
    let form = try #require(model.form)
    #expect(form.canRemoveNote)
    form.isConfirmingRemoval = true
    await model.removeNote(form)
    #expect(model.form == nil)
    #expect(!form.isConfirmingRemoval)
    #expect(
      api.requests.map(\.body) == Array(repeating: ["id": "1", "note": .null], count: 2)
    )

    model.openNote(try list(FindData.waiting("1")).waiting[0])
    #expect(model.form?.canRemoveNote == false)
  }

  @Test func changesAPastRecommendationsNote() async throws {
    let api = api()
    let model = model(api)
    let past: PastRecommendation = try FindData.decode(FindData.past("4", note: "Not for me."))
    model.openNote(past)
    let form = try #require(model.form)
    #expect(form.text == "Not for me.")
    form.setText("Maybe one day.")
    await model.send(form)
    #expect(api.requests.map(\.body) == [["id": "4", "note": "Maybe one day."]])
  }

  // A failure keeps the form open with its text and the server's words, and a
  // read that brings the list again leaves both.
  @Test func keepsTheTextAfterAFailedNote() async throws {
    let api = RecordingAPI(sequences: [
      "recommendation-note": [.failure(.server(status: 500)), Self.done]
    ])
    let model = model(api)
    let list = try list(FindData.waiting("1"))
    model.receive(list)
    model.openNote(list.waiting[0])
    let form = try #require(model.form)
    form.setText("This weekend.")
    await model.send(form)
    #expect(model.form === form)
    #expect(form.state == .failed("The recommendation-note failed."))

    model.receive(nil)
    model.receive(list)
    #expect(model.form === form)
    #expect(form.text == "This weekend.")
    #expect(refreshes.count == 0)

    await model.send(form)
    #expect(model.form == nil)
    #expect(refreshes.count == 1)
  }

  // The server counts a note in UTF-16 code units, as the form does, and a
  // form sends one write at a time.
  @Test func limitsTheNoteAndItsWrites() async throws {
    let api = GatedAPI(api())
    let model = model(api)
    model.openNote(try list(FindData.waiting("1")).waiting[0])
    let form = try #require(model.form)
    form.setText(String(repeating: "🍿", count: 251))
    #expect(form.text == String(repeating: "🍿", count: 250))

    let sending = Task { await model.send(form) }
    try await api.waitForRequests(1)
    #expect(form.state == .saving)
    #expect(!form.canSend)
    await model.send(form)
    api.open()
    await finish(sending)
    #expect(api.requests.map(\.action) == ["recommendation-note"])
    #expect(model.form == nil)
  }
}
