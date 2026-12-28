import Foundation
import Observation

// The title page's own actions: Recommend, the top 10 with its replacement
// when the list is full, the watch status and last-finished date, the review,
// and the friends to watch it with. One write runs at a time. A write that
// would take the title out of the viewer's top 10 asks first, and each write
// reads the page again. The screen's `ScreenModel` supplies the page; this
// model keeps what the reader is doing, which outlives a failed read. A feed's
// full entries offer the same actions, without the top 10, through
// `FeedModel.titleActions`.
@MainActor
@Observable
public final class TitlePageModel {
  // The header control a failure came from. The title page shows every failure
  // beneath all of its actions, and a feed's entry places it by the control.
  public enum Control: Hashable, Sendable {
    case recommend
    case topTen
    case status
    case pick
  }

  // Where the title's pick button shows: among a title page's buttons, or at
  // the top of a feed entry's status sheet.
  public enum PickPlacement: Hashable, Sendable {
    case page
    case statusSheet
  }

  // Each failure is a new one, even with the last one's message, so a page can
  // tell that a change failed again.
  public struct Failure: Hashable, Sendable {
    public let control: Control
    public let message: String
    private let attempt = UUID()

    init(control: Control, message: String) {
      self.control = control
      self.message = message
    }
  }

  // A review whose save or removal failed after its form closed.
  private struct ReviewFailure {
    let message: String
    // The entry the form opened from.
    let entry: String?
    // The saved review it would have changed.
    let saved: ReviewDraft?
  }

  // What shows over the page: the status choices with the finished date, the
  // review form, the full top 10's replacement choice, or the friends the
  // title is saved with or can be.
  public enum Sheet: String, Hashable, Sendable, Identifiable {
    case status
    case review
    case replace
    case picks

    public var id: String { rawValue }
  }

  public enum Write: Hashable, Sendable {
    case idle
    case saving
  }

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void

  // The surface a Want to watch save reports, or nil for none, as from the
  // reader's own feed entry. A feed sets it for each entry it acts for.
  public internal(set) var surface: SaveSurface?
  public let pickPlacement: PickPlacement
  // The feed entry or card it acts for, or nil on a title page. A feed sets it.
  // Only a review can still be saving when it acts for another.
  var entry: String?
  // The review form, a new one each time it opens, unless the title's last one
  // is still saving.
  public private(set) var review: ReviewEditor
  // The review forms still saving, open or closed, by title.
  @ObservationIgnored private var savingReviews: [String: ReviewEditor] = [:]
  public private(set) var write = Write.idle
  // A feed clears it once it acts for another entry.
  public internal(set) var failure: Failure?
  // By title. The member may not have seen one, as beneath another sheet, so
  // no other change clears it.
  private var reviewFailures: [String: ReviewFailure] = [:]
  // Closing the review form, however it closes, ends its draft.
  public var sheet: Sheet?
  // Withdrawing a ranked Recommend, or switching it to Want to watch or Not
  // interested, waiting for the member's confirmation.
  public var leaving: TopTenLeaving?
  // A failed replacement, shown with the choices until they close.
  public private(set) var replaceFailure: String?
  // The page's latest header, which the sheets show, so they stay open
  // through a failed read.
  public private(set) var header: TitleHeader?

  // `refresh` reads the page again, such as `ScreenModel.refresh()`.
  public init(
    api: any ScreenrAPI,
    surface: SaveSurface? = .title,
    pickPlacement: PickPlacement = .page,
    refresh: @escaping @MainActor () async -> Void
  ) {
    self.api = api
    self.surface = surface
    self.pickPlacement = pickPlacement
    self.refresh = refresh
    review = ReviewEditor(from: nil, api: api, refresh: refresh)
  }

  public func failure(for control: Control) -> String? {
    guard let failure, failure.control == control else { return nil }
    return failure.message
  }

  // Why the title's review didn't change once its form had closed, on the
  // entry it opened from, until the form opens again or the saved review does
  // change. An open form shows its own failure.
  public func reviewFailure(for header: TitleHeader, on entry: String? = nil) -> String? {
    guard let failure = reviewFailures[header.title.id], failure.entry == entry,
      failure.saved == header.review
    else { return nil }
    return failure.message
  }

  // Takes each header the page reads. A prompt closes once the page no longer
  // needs it, such as after a change on another device or through the API: the
  // replacement once the title is listed, the picks once the member has no
  // friends, and a confirmation once the title has no ranked Recommend to
  // lose.
  public func reconcile(with header: TitleHeader) {
    self.header = header
    if sheet == .replace, header.rank != nil { sheet = nil }
    if sheet == .picks, header.picks == nil { sheet = nil }
    if leaving != nil, !header.recommended || header.rank == nil { leaving = nil }
  }

  // MARK: - Recommend and the top 10

  // Recommends the title, or withdraws the Recommend, asking first when that
  // takes the title out of the top 10.
  public func toggleRecommend(_ header: TitleHeader) async {
    if header.recommended, let rank = header.rank {
      failure = nil
      leaving = .withdraw(name: header.title.name, rank: rank)
      return
    }
    await run(
      .recommend,
      .activity(title: header.title.id, .recommended, value: !header.recommended)
    )
  }

  // Adds the title, which also recommends it, or removes it from the top 10,
  // which keeps the Recommend. A full list asks which title to remove.
  public func changeTopTen(_ header: TitleHeader) async {
    if header.rank != nil {
      await run(.topTen, .topTen(title: header.title.id, .remove))
    } else if header.isTopTenFull {
      failure = nil
      replaceFailure = nil
      sheet = .replace
    } else {
      await run(.topTen, .topTen(title: header.title.id, .add()))
    }
  }

  // The full list's choice: `entry` leaves the list and stays recommended,
  // the titles below it move up, and this title joins at #10.
  public func replace(_ entry: TopTenEntry, for header: TitleHeader) async {
    guard write == .idle else { return }
    write = .saving
    replaceFailure = nil
    do throws(APIError) {
      _ = try await api.send(.topTen(title: header.title.id, .add(replacing: entry.id)))
    } catch {
      write = .idle
      replaceFailure = error.explanation
      return
    }
    if sheet == .replace { sheet = nil }
    await refresh()
    write = .idle
  }

  // MARK: - Status

  // Saves a status chosen in the status sheet, or clears it with nil.
  // Finished records `today`, `YYYY-MM-DD`. Switching a ranked Recommend to
  // Want to watch or Not interested, which withdraw it, asks first, in the
  // sheet.
  public func choose(_ status: WatchStatus?, for header: TitleHeader, today: String) async {
    guard status != header.status else {
      sheet = nil
      return
    }
    if header.recommended, let rank = header.rank,
      let switching = TopTenLeaving.switching(to: status, name: header.title.name, rank: rank)
    {
      failure = nil
      leaving = switching
      return
    }
    sheet = nil
    await run(
      .status,
      .watchStatus(
        title: header.title.id,
        status,
        finishedOn: status == .finished ? today : nil,
        surface: status == .wantToWatch ? surface : nil
      )
    )
  }

  // Changes the last-finished date, `YYYY-MM-DD`, or clears it with nil.
  public func saveFinishedDate(_ date: String?, for header: TitleHeader) async {
    sheet = nil
    await run(.status, .finishedDate(title: header.title.id, date: date))
  }

  // Runs a confirmed withdrawal or switch, which the confirmation passes
  // since dismissing it clears `leaving`.
  public func confirm(_ leaving: TopTenLeaving, for header: TitleHeader) async {
    if self.leaving == leaving { self.leaving = nil }
    switch leaving {
    case .withdraw:
      await run(.recommend, .activity(title: header.title.id, .recommended, value: false))
    case .switchToWantToWatch:
      sheet = nil
      await run(
        .status,
        .watchStatus(title: header.title.id, .wantToWatch, surface: surface)
      )
    case .switchToNotInterested:
      sheet = nil
      await run(.status, .watchStatus(title: header.title.id, .notInterested))
    }
  }

  // MARK: - Review

  // Opens the review form from the saved review, or empty, unless it is open
  // already. While the title's review still saves, the form opens as it was
  // sent, since the saved review is about to change.
  public func openReview(_ header: TitleHeader) {
    guard sheet != .review else { return }
    failure = nil
    reviewFailures[header.title.id] = nil
    review =
      savingReviews[header.title.id]
      ?? ReviewEditor(from: header.review, api: api, refresh: refresh)
    sheet = .review
  }

  public func saveReview(for header: TitleHeader) async {
    await send(review, for: header, failed: "Your review could not be saved.") {
      await $0.save(title: header.title.id)
    }
  }

  public func removeReview(for header: TitleHeader) async {
    await send(review, for: header, failed: "Your review could not be removed.") {
      await $0.remove(title: header.title.id)
    }
  }

  // Closes the form once its write succeeds. A form that closed first leaves
  // any other open, and its failure shows with the title's actions, after
  // `outcome`, since nothing there says it was the review's.
  private func send(
    _ form: ReviewEditor,
    for header: TitleHeader,
    failed outcome: String,
    _ write: @MainActor (ReviewEditor) async -> Bool
  ) async {
    guard form.state != .saving else { return }
    let entry = self.entry
    savingReviews[header.title.id] = form
    let succeeded = await write(form)
    savingReviews[header.title.id] = nil
    if sheet == .review, review === form {
      if succeeded { sheet = nil }
    } else if case .failed(let message) = form.state {
      reviewFailures[header.title.id] = ReviewFailure(
        message: "\(outcome) \(message)",
        entry: entry,
        saved: header.review
      )
    }
  }

  // MARK: - Our picks

  // What the status sheet offers above its choices, or nil where the title
  // page's own buttons have it or there is no one to pick.
  public func statusSheetPicks(_ header: TitleHeader) -> TitlePicks? {
    pickPlacement == .statusSheet ? header.picks : nil
  }

  // Saves the title to watch with a friend, takes it off the list they share,
  // or marks it watched together, which also finishes it for the member. The
  // sheet that offered the change closes first.
  public func changePick(
    _ change: PickChange,
    with friend: Person,
    for header: TitleHeader
  ) async {
    sheet = nil
    await run(.pick, .pick(title: header.title.id, target: friend.userId, change))
  }

  // MARK: - Writes

  private func run<Response>(_ control: Control, _ request: APIRequest<Response>) async {
    guard write == .idle else { return }
    write = .saving
    failure = nil
    defer { write = .idle }
    do throws(APIError) {
      _ = try await api.send(request)
    } catch {
      failure = Failure(control: control, message: error.explanation)
      return
    }
    await refresh()
  }
}

// One opening of the review form: its draft, which starts from the saved
// review, and its save and removal. The draft takes no changes while a save or
// removal is pending, since its success closes the form. A failure keeps the
// form and its draft.
@MainActor
@Observable
public final class ReviewEditor {
  public enum Step: Hashable, Sendable {
    case editing
    // Remove review waits for the member's confirmation.
    case confirmingRemoval
  }

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void

  public private(set) var draft: ReviewDraft
  public private(set) var state = WriteState.idle
  public var step = Step.editing
  // The review is the member's own, so @ can mention any friend.
  public let mentions: MentionPicker

  init(
    from saved: ReviewDraft?,
    api: any ScreenrAPI,
    refresh: @escaping @MainActor () async -> Void
  ) {
    draft = saved ?? ReviewDraft()
    self.api = api
    self.refresh = refresh
    mentions = MentionPicker(api: api, conversation: nil)
  }

  public var canSave: Bool { !draft.isEmpty && state != .saving }

  // Chooses a rating from 1 to 5 stars, or clears it with nil.
  public func rate(_ rating: Int?) {
    guard state != .saving else { return }
    guard let rating else {
      draft.rating = nil
      return
    }
    draft.rating = min(max(rating, 1), 5)
  }

  public func setText(_ text: MentionDraft) {
    guard state != .saving else { return }
    let kept = text.prefix(utf16Limit: ReviewDraft.maximumLength)
    draft.body = kept.body
    draft.mentions = kept.mentions
  }

  public func setSpoiler(_ spoiler: Bool) {
    guard state != .saving else { return }
    draft.spoiler = spoiler
  }

  // Saves the draft and reads the page again. Returns whether it saved.
  func save(title: String) async -> Bool {
    guard canSave else { return false }
    return await send(
      .review(
        title: title,
        rating: draft.rating,
        body: draft.body,
        spoiler: draft.spoiler,
        mentions: draft.mentions
      )
    )
  }

  // Erases the rating and text, after the confirmation. Returns whether it did.
  func remove(title: String) async -> Bool {
    step = .editing
    guard state != .saving else { return false }
    return await send(.removeReview(title: title))
  }

  private func send<Response>(_ request: APIRequest<Response>) async -> Bool {
    state = .saving
    do throws(APIError) {
      _ = try await api.send(request)
    } catch {
      state = .failed(error.explanation)
      return false
    }
    await refresh()
    state = .idle
    return true
  }
}
