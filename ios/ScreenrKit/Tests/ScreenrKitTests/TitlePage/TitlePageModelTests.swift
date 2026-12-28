import Foundation
import ScreenrKit
import Testing

// The title page's header actions against scripted writes: what each sends,
// which ask first, and that each reads the page again.
@MainActor
struct TitlePageModelTests {
  // Alice's header on a title fixture.
  static func header(_ fixture: String, viewer: String = "user-alice") throws -> TitleHeader {
    guard case .title(let page) = try screen("screen/title/\(fixture)").content else {
      throw FeedFixtureError(description: "\(fixture) is not a title page")
    }
    return TitleHeader(page, viewer: viewer)
  }

  private func model(
    _ api: any ScreenrAPI,
    surface: SaveSurface = .title,
    refresh: RefreshCounter
  ) -> TitlePageModel {
    TitlePageModel(api: api, surface: surface) { await refresh.refresh() }
  }

  @Test func readsTheViewersPlaceFromThePage() throws {
    let movie = try Self.header("movie")
    #expect(movie.recommended)
    #expect(movie.rank == 1)
    #expect(movie.topTenLabel == "#1 in top 10")
    #expect(movie.topTenShortName == "#1 in top 10")
    #expect(movie.recommendLabel == "Recommended")
    #expect(movie.status == nil)
    #expect(movie.statusLabel == "Want to watch")
    #expect(movie.review == nil)
    #expect(movie.reviewLabel == "Rate or review")
    #expect(movie.reviewShortName == "Rate or review")
    #expect(movie.details == "Movie · 2024")
    #expect(
      movie.statusOptions == [.wantToWatch, .watching, .finished, .stopped, .notInterested]
    )
    #expect(!movie.showsFinishedDate)

    // Alice's Finished entry holds her card, with her review and Recommend.
    let finished = try Self.header("finished-review")
    #expect(finished.recommended)
    #expect(finished.status == .finished)
    #expect(finished.finishedOn == "2026-09-20")
    #expect(finished.showsFinishedDate)
    #expect(
      finished.review
        == ReviewDraft(rating: 3, body: "Lovely score, slow middle.", spoiler: false)
    )
    #expect(finished.reviewLabel == "Edit your review")
    #expect(finished.reviewShortName == "Edit review")

    let tv = try Self.header("tv")
    #expect(
      tv.statusOptions == [
        .wantToWatch, .watching, .caughtUp, .finished, .stopped, .notInterested,
      ]
    )
    #expect(tv.details == "TV show · 2021")

    let full = try Self.header("full-top-ten")
    #expect(!full.recommended)
    #expect(full.rank == nil)
    #expect(full.isTopTenFull)
    #expect(full.topTenLabel == "Add to top 10")
    #expect(full.topTenShortName == "Top 10")
    #expect(full.recommendLabel == "Recommend to friends")
    #expect(full.recommendShortName == "Recommend")

    let unknown = try Self.header("unknown-availability")
    #expect(unknown.status == .wantToWatch)
    #expect(unknown.overview == "No synopsis available.")
    #expect(!unknown.showsFinishedDate)

    // Alice marked Winter Garden Not interested, which has no progress entry
    // to date.
    let notInterested = try Self.header("not-interested")
    #expect(notInterested.status == .notInterested)
    #expect(notInterested.statusLabel == "Not interested")
    #expect(notInterested.statusName == "Watch status: Not interested")
    #expect(notInterested.statusSymbol == "eye.slash")
    #expect(!notInterested.recommended)
    #expect(!notInterested.showsFinishedDate)
  }

  @Test func recommendsWithoutASurface() async throws {
    let api = RecordingAPI(["activity": .success(["id": "1"])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)

    await model.toggleRecommend(try Self.header("full-top-ten"))

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:105", "field": "recommended", "value": true]
      ]
    )
    #expect(refresh.count == 1)
    #expect(model.write == .idle)
  }

  // Withdrawing a ranked Recommend asks first, and confirming withdraws it.
  @Test func asksBeforeARankedRecommendLeavesTheTopTen() async throws {
    let api = RecordingAPI(["activity": .success(["id": "1"])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let movie = try Self.header("movie")

    await model.toggleRecommend(movie)
    #expect(api.requests.isEmpty)
    let leaving = try #require(model.leaving)
    #expect(
      leaving.message
        == "Remove your recommendation? Night Crossing also leaves your top 10 at #1."
    )
    #expect(leaving.action == "Remove recommendation")

    await model.confirm(leaving, for: movie)
    #expect(model.leaving == nil)
    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:101", "field": "recommended", "value": false]
      ]
    )
    #expect(refresh.count == 1)
  }

  @Test func addsToAndRemovesFromTheTopTen() async throws {
    let api = RecordingAPI(["top-ten": .success(["ok": true])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)

    await model.changeTopTen(try Self.header("unknown-availability"))
    await model.changeTopTen(try Self.header("movie"))

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:104", "change": "add"],
        ["title": "movie:101", "change": "remove"],
      ]
    )
    #expect(refresh.count == 2)
  }

  // A full list asks which title to remove; the choice replaces it.
  @Test func replacesATitleWhenTheTopTenIsFull() async throws {
    let api = RecordingAPI(["top-ten": .success(["ok": true])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let full = try Self.header("full-top-ten")

    await model.changeTopTen(full)
    #expect(model.sheet == .replace)
    #expect(api.requests.isEmpty)

    let lanterns = try #require(full.topTen.first { $0.name == "Paper Lanterns" })
    await model.replace(lanterns, for: full)
    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:105", "change": "add", "replace": "movie:102"]
      ]
    )
    #expect(model.sheet == nil)
    #expect(refresh.count == 1)
  }

  @Test func keepsTheChoicesOpenWhenAReplacementFails() async throws {
    let api = RecordingAPI(["top-ten": .failure(.rejected(status: 400))])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let full = try Self.header("full-top-ten")

    await model.changeTopTen(full)
    await model.replace(try #require(full.topTen.first), for: full)

    #expect(model.sheet == .replace)
    #expect(model.replaceFailure == "The top-ten failed.")
    #expect(model.write == .idle)
    #expect(refresh.count == 0)
  }

  // Choosing Want to watch sends the page's surface; Finished sends today.
  @Test func savesStatusesWithTheirSurfaceAndDate() async throws {
    let api = RecordingAPI(["watch-status": .success(["id": "1"])])
    let refresh = RefreshCounter()
    let model = model(api, surface: .suggestion, refresh: refresh)
    let full = try Self.header("full-top-ten")

    model.sheet = .status
    await model.choose(.wantToWatch, for: full, today: "2026-10-14")
    #expect(model.sheet == nil)
    await model.choose(.finished, for: full, today: "2026-10-14")
    await model.choose(.watching, for: full, today: "2026-10-14")
    await model.choose(nil, for: try Self.header("unknown-availability"), today: "2026-10-14")

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:105", "status": "want_to_watch", "surface": "suggestion"],
        ["title": "movie:105", "status": "finished", "finishedOn": "2026-10-14"],
        ["title": "movie:105", "status": "watching"],
        ["title": "movie:104", "status": .null],
      ]
    )
    #expect(refresh.count == 4)
  }

  @Test func choosingTheCurrentStatusChangesNothing() async throws {
    let api = RecordingAPI(["watch-status": .success(["id": "1"])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    model.sheet = .status

    await model.choose(.wantToWatch, for: try Self.header("unknown-availability"), today: "x")

    #expect(api.requests.isEmpty)
    #expect(model.sheet == nil)
  }

  // Switching a ranked Recommend to Want to watch asks first in the sheet.
  @Test func asksBeforeSwitchingARankedRecommendToWantToWatch() async throws {
    let api = RecordingAPI(["watch-status": .success(["id": "1"])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let movie = try Self.header("movie")
    model.sheet = .status

    await model.choose(.wantToWatch, for: movie, today: "2026-10-14")
    #expect(api.requests.isEmpty)
    #expect(model.sheet == .status)
    let leaving = try #require(model.leaving)
    #expect(leaving == .switchToWantToWatch(name: "Night Crossing", rank: 1))

    await model.confirm(leaving, for: movie)
    #expect(model.sheet == nil)
    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:101", "status": "want_to_watch", "surface": "title"]
      ]
    )
  }

  // Not interested withdraws the Recommend, so a ranked one asks first in the
  // sheet, as Want to watch does. It reports no surface, and Clear status
  // ends it.
  @Test func choosesAndClearsNotInterested() async throws {
    let api = RecordingAPI(["watch-status": .success(["id": .null])])
    let refresh = RefreshCounter()
    let model = model(api, surface: .suggestion, refresh: refresh)
    let movie = try Self.header("movie")
    model.sheet = .status

    await model.choose(.notInterested, for: movie, today: "2026-10-14")
    #expect(api.requests.isEmpty)
    #expect(model.sheet == .status)
    let leaving = try #require(model.leaving)
    #expect(leaving == .switchToNotInterested(name: "Night Crossing", rank: 1))
    #expect(leaving.switchesStatus)
    await model.confirm(leaving, for: movie)
    #expect(model.sheet == nil)

    // Without a top 10 place, it saves at once.
    await model.choose(.notInterested, for: try Self.header("full-top-ten"), today: "2026-10-14")
    await model.choose(nil, for: try Self.header("not-interested"), today: "2026-10-14")

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:101", "status": "not_interested"],
        ["title": "movie:105", "status": "not_interested"],
        ["title": "movie:105", "status": .null],
      ]
    )
    #expect(refresh.count == 3)
  }

  @Test func changesAndClearsTheFinishedDate() async throws {
    let api = RecordingAPI(["finished-date": .success(["ok": true])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let finished = try Self.header("finished-review")

    await model.saveFinishedDate("2026-09-21", for: finished)
    await model.saveFinishedDate(nil, for: finished)

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:102", "date": "2026-09-21"],
        ["title": "movie:102", "date": .null],
      ]
    )
  }

  @Test func showsAFailureBeneathItsControl() async throws {
    let api = RecordingAPI(["watch-status": .failure(.server(status: 503))])
    let model = model(api, refresh: RefreshCounter())

    await model.choose(.watching, for: try Self.header("movie"), today: "2026-10-14")

    #expect(model.failure(for: .status) == "The watch-status failed.")
    #expect(model.failure(for: .recommend) == nil)

    // The page scrolls to each new failure, so the same one again is new.
    let first = model.failure
    await model.choose(.watching, for: try Self.header("movie"), today: "2026-10-14")
    #expect(model.failure(for: .status) == "The watch-status failed.")
    #expect(model.failure != first)
  }

  // A prompt closes once another change makes it moot.
  @Test func closesPromptsTheirTitleNoLongerNeeds() async throws {
    let model = model(RecordingAPI(), refresh: RefreshCounter())
    model.sheet = .replace
    model.reconcile(with: try Self.header("movie"))
    #expect(model.sheet == nil)

    model.leaving = .withdraw(name: "Paper Lanterns", rank: 2)
    model.reconcile(with: try Self.header("full-top-ten"))
    #expect(model.leaving == nil)
  }

  // MARK: - Review

  @Test func editsTheSavedReview() async throws {
    let api = RecordingAPI(["review": .success(["id": "1"])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let finished = try Self.header("finished-review")

    model.openReview(finished)
    #expect(model.sheet == .review)
    #expect(model.review.draft.rating == 3)
    model.review.rate(5)
    model.review.setText(MentionDraft(body: "Lovely score."))
    model.review.setSpoiler(true)
    await model.saveReview(for: finished)

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:102", "rating": 5, "body": "Lovely score.", "spoiler": true]
      ]
    )
    #expect(model.sheet == nil)
    #expect(refresh.count == 1)
  }

  // A review needs a rating or text; text alone sends no rating.
  @Test func savesAReviewWithOnlyText() async throws {
    let api = RecordingAPI(["review": .success(["id": "1"])])
    let model = model(api, refresh: RefreshCounter())
    let movie = try Self.header("movie")

    model.openReview(movie)
    #expect(model.review.draft == ReviewDraft())
    #expect(!model.review.canSave)
    model.review.setText(MentionDraft(body: "   "))
    #expect(!model.review.canSave)
    model.review.setText(MentionDraft(body: "Gorgeous."))
    #expect(model.review.canSave)
    await model.saveReview(for: movie)

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:101", "rating": .null, "body": "Gorgeous.", "spoiler": false]
      ]
    )
  }

  @Test func keepsTheFormAndDraftWhenASaveFails() async throws {
    let api = RecordingAPI(["review": .failure(.rejected(status: 400))])
    let model = model(api, refresh: RefreshCounter())
    let movie = try Self.header("movie")

    model.openReview(movie)
    model.review.rate(4)
    await model.saveReview(for: movie)

    #expect(model.sheet == .review)
    #expect(model.review.draft.rating == 4)
    #expect(model.review.state == .failed("The review failed."))
  }

  // A successful save or removal closes the form, which would lose a change made
  // while it was pending. A failed one leaves the form open to change again.
  @Test(arguments: [ReviewWrite.save, .removal])
  func refusesChangesWhileAReviewSaves(write: ReviewWrite) async throws {
    let api = GatedAPI(write.api(.failure(.rejected(status: 400))))
    defer { api.open() }
    let model = model(api, refresh: RefreshCounter())
    let finished = try Self.header("finished-review")
    model.openReview(finished)
    let sent = model.review.draft

    let saving = Task { await write.send(model, for: finished) }
    try await api.waitForRequests(1)
    model.review.rate(5)
    #expect(model.review.draft == sent)
    model.review.rate(nil)
    #expect(model.review.draft == sent)
    model.review.setText(MentionDraft(body: "Better the second time."))
    #expect(model.review.draft == sent)
    model.review.setSpoiler(true)
    #expect(model.review.draft == sent)
    api.open()
    await finish(saving)

    #expect(model.sheet == .review)
    #expect(model.review.state == .failed(write.failure))
    #expect(model.reviewFailure(for: finished) == nil)
    model.review.rate(5)
    model.review.setText(MentionDraft(body: "Better the second time."))
    model.review.setSpoiler(true)
    #expect(
      model.review.draft
        == ReviewDraft(rating: 5, body: "Better the second time.", spoiler: true)
    )
  }

  // A save or removal that ends after its form closed leaves the next form,
  // which a feed can open for another title, as it is. A failure shows with the
  // title's actions instead, as the review's, until its form opens again.
  @Test(arguments: [ReviewWrite.save, .removal], [true, false])
  func leavesAnotherTitlesFormAsItIs(write: ReviewWrite, succeeds: Bool) async throws {
    let api = GatedAPI(write.api(succeeds ? write.success : .failure(.rejected(status: 400))))
    defer { api.open() }
    let model = model(api, refresh: RefreshCounter())
    let finished = try Self.header("finished-review")
    model.openReview(finished)
    let saving = Task { await write.send(model, for: finished) }
    try await api.waitForRequests(1)

    model.sheet = nil
    model.openReview(try Self.header("movie"))
    model.review.rate(4)
    api.open()
    await finish(saving)

    #expect(model.sheet == .review)
    #expect(model.review.draft == ReviewDraft(rating: 4))
    #expect(model.review.state == .idle)
    #expect(model.reviewFailure(for: finished) == (succeeds ? nil : write.lateFailure))
  }

  @Test(arguments: [ReviewWrite.save, .removal])
  func showsAFailureThatComesAfterTheFormClosed(write: ReviewWrite) async throws {
    let api = GatedAPI(write.api(.failure(.rejected(status: 400))))
    defer { api.open() }
    let model = model(api, refresh: RefreshCounter())
    let finished = try Self.header("finished-review")
    model.openReview(finished)
    let saving = Task { await write.send(model, for: finished) }
    try await api.waitForRequests(1)

    model.sheet = nil
    api.open()
    await finish(saving)

    #expect(model.sheet == nil)
    #expect(model.reviewFailure(for: finished) == write.lateFailure)
    model.openReview(finished)
    #expect(model.reviewFailure(for: finished) == nil)
    #expect(model.review.state == .idle)
    #expect(model.review.draft == finished.review)
  }

  // A late failure replaces no other change's failure, and a later change
  // leaves it, since the member may not have seen it beneath another sheet.
  @Test(arguments: [ReviewWrite.save, .removal])
  func keepsALateFailureApartFromOtherChanges(write: ReviewWrite) async throws {
    let api = GatedAPI(
      RecordingAPI(sequences: [
        write.action: [.failure(.rejected(status: 400))],
        "watch-status": [.failure(.rejected(status: 400)), .success(["id": "1"])],
      ]),
      holding: [1]
    )
    defer { api.open() }
    let model = model(api, refresh: RefreshCounter())
    let finished = try Self.header("finished-review")
    model.openReview(finished)
    let saving = Task { await write.send(model, for: finished) }
    try await api.waitForRequests(1)
    model.sheet = nil
    await model.choose(.watching, for: finished, today: "2026-12-28")
    model.sheet = .status
    api.open()
    await finish(saving)

    #expect(model.failure(for: .status) == "The watch-status failed.")
    #expect(model.reviewFailure(for: finished) == write.lateFailure)
    await model.choose(.watching, for: finished, today: "2026-12-28")
    #expect(model.failure == nil)
    #expect(model.reviewFailure(for: finished) == write.lateFailure)
  }

  // Opening a title's review again while it saves shows the form still saving,
  // not the review from before the save, which could then be saved over it.
  @Test(arguments: [true, false])
  func opensAPendingReviewAgain(succeeds: Bool) async throws {
    let write = ReviewWrite.save
    let api = GatedAPI(write.api(succeeds ? write.success : .failure(.rejected(status: 400))))
    defer { api.open() }
    let model = model(api, refresh: RefreshCounter())
    let finished = try Self.header("finished-review")
    model.openReview(finished)
    model.review.rate(5)
    let sent = model.review.draft
    let saving = Task { await model.saveReview(for: finished) }
    try await api.waitForRequests(1)

    model.sheet = nil
    model.openReview(try Self.header("movie"))
    model.sheet = nil
    model.openReview(finished)
    #expect(model.review.draft == sent)
    #expect(model.review.state == .saving)
    let again = Task { await model.saveReview(for: finished) }
    api.open()
    await finish(saving)
    await finish(again)

    #expect(api.requests.count == 1)
    #expect(model.sheet == (succeeds ? nil : .review))
    #expect(model.review.draft == sent)
    #expect(model.review.state == (succeeds ? .idle : .failed(write.failure)))
    #expect(model.reviewFailure(for: finished) == nil)
  }

  // The draft lasts until the form closes, so opening Review again before then
  // keeps it. The sheets show the page's last header, which a failed read
  // leaves in place.
  @Test func keepsTheDraftUntilTheFormCloses() async throws {
    let model = model(RecordingAPI(), refresh: RefreshCounter())
    let finished = try Self.header("finished-review")
    model.reconcile(with: finished)
    let typed = ReviewDraft(rating: 5, body: "Better the second time.", spoiler: false)

    model.openReview(finished)
    model.review.rate(5)
    model.review.setText(MentionDraft(body: "Better the second time."))
    model.openReview(finished)

    #expect(model.sheet == .review)
    #expect(model.review.draft == typed)
    #expect(model.header == finished)

    model.sheet = nil
    model.openReview(finished)
    #expect(model.review.draft == finished.review)
  }

  @Test func removesTheReviewAfterConfirming() async throws {
    let api = RecordingAPI(["remove-review": .success(["ok": true])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let finished = try Self.header("finished-review")

    model.openReview(finished)
    model.review.step = .confirmingRemoval
    await model.removeReview(for: finished)

    #expect(api.requests.map(\.body) == [["title": "movie:102"]])
    #expect(model.review.step == .editing)
    #expect(model.sheet == nil)
    #expect(refresh.count == 1)
  }

  @Test func limitsAReviewToItsLength() throws {
    let model = model(RecordingAPI(), refresh: RefreshCounter())
    model.openReview(try Self.header("movie"))
    model.review.setText(MentionDraft(body: String(repeating: "a", count: 2_100)))
    #expect(model.review.draft.body.count == 2_000)
    // As the server counts it, in UTF-16 code units: most emoji count as two.
    model.review.setText(MentionDraft(body: String(repeating: "🎬", count: 2_000)))
    #expect(model.review.draft.body == String(repeating: "🎬", count: 1_000))
    model.review.rate(9)
    #expect(model.review.draft.rating == 5)
    model.review.rate(nil)
    #expect(model.review.draft.rating == nil)
  }
}

// The review form's two writes, which end the same way.
enum ReviewWrite: Sendable {
  case save
  case removal

  var success: RecordingAPI.Reply {
    switch self {
    case .save: .success(["id": "1"])
    case .removal: .success(["ok": true])
    }
  }

  var failure: String { "The \(action) failed." }

  // What shows once the form has closed.
  var lateFailure: String {
    switch self {
    case .save: "Your review could not be saved. \(failure)"
    case .removal: "Your review could not be removed. \(failure)"
    }
  }

  var action: String {
    switch self {
    case .save: "review"
    case .removal: "remove-review"
    }
  }

  func api(_ reply: RecordingAPI.Reply) -> RecordingAPI { RecordingAPI([action: reply]) }

  @MainActor
  func send(_ model: TitlePageModel, for header: TitleHeader) async {
    switch self {
    case .save: await model.saveReview(for: header)
    case .removal: await model.removeReview(for: header)
    }
  }
}
