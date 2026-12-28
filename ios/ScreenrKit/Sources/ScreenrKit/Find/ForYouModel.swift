import Foundation
import Observation

// Find a title's For you tab: what the member's own AI agent recommends to
// them. The screen's read supplies it, and `FindModel` filters it. This model
// keeps what the member does there, which outlives a failed read:
//
// - Visits: showing the tab begins a visit, and leaving it, as for a title
//   page or another list, ends it. What is new as a visit begins, or arrives
//   during it, stays marked New until the visit ends. While the app is
//   active, each visit tells the server the newest one it showed, which
//   clears the tab's count and reads the bell's notification of them.
// - Title actions: each waiting card's status, and every card's Recommend and
//   review, follow the title page's rules, one write at a time, and a Want to
//   watch save reports the `for_you` surface.
// - Notes: one form at a time, which writes the member's note.
// - Dismissals: one at a time, sent as soon as the member asks.
// - Trailers: a waiting card's plays over the list.
@MainActor
@Observable
public final class ForYouModel {
  // The status choices, Recommend, and the review form, with their top 10
  // confirmation, for one card at a time.
  public let titleActions: TitlePageModel
  public var form: RecommendationForm?
  // The trailer that plays over the list.
  public var trailer: CardTrailer?

  // The latest list read, which a failed read keeps.
  private var list: ForYou?
  // The IDs that the visit began with as already seen, or nil between visits
  // and before a visit's first list. The rest are marked New.
  private var seen: Set<String>?
  // The IDs that earlier visits showed. A read from before one of those
  // visits, which shows until the next read answers, still calls them new.
  private var visited: Set<String> = []
  private var dismissal = Dismissal.idle
  // Whether the screen, and the tab on it, show. Both make a visit.
  @ObservationIgnored private var screenShows = false
  @ObservationIgnored private var tabShows = false
  @ObservationIgnored private var appActive = false
  // The newest new ID that the visit last told the server it showed.
  @ObservationIgnored private var reported: String?
  @ObservationIgnored private(set) var reportTask: Task<Void, Never>?
  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void

  private enum Dismissal: Hashable {
    case idle
    case saving
    case failed(id: String, message: String)
  }

  // `refresh` reads the screen again, such as `ScreenModel.refresh()`.
  public init(api: any ScreenrAPI, refresh: @escaping @MainActor () async -> Void) {
    self.api = api
    self.refresh = refresh
    titleActions = TitlePageModel(api: api, surface: .forYou, refresh: refresh)
  }

  // MARK: - Visits

  // The screen appeared, or left for a title page or another app tab.
  public func screenShows(_ shows: Bool) {
    changeVisit { screenShows = shows }
  }

  // The tab was chosen, or left for another list or a search.
  public func tabShows(_ shows: Bool) {
    changeVisit { tabShows = shows }
  }

  // The app became active, or left the foreground or became inactive, as when
  // the phone locks. A visit lasts through it, but tells the server of what a
  // read brings meanwhile, or of a report cut off as it left, on the return.
  public func appActivityChanged(_ isActive: Bool) {
    appActive = isActive
    if !isActive {
      reported = nil
    } else if isVisiting, let list {
      see(list)
    }
  }

  // Takes each read's list, or nil after a failed read. Once a read succeeds
  // after a failed one, the visit tells the server again what is new.
  public func receive(_ list: ForYou?) {
    guard let list else {
      reported = nil
      return
    }
    self.list = list
    if let item = list.waiting.first(where: { $0.id == titleActions.entry }) {
      titleActions.reconcile(with: item.header)
    } else if let item = list.past.first(where: { $0.id == titleActions.entry }) {
      titleActions.reconcile(with: item.header)
    }
    if isVisiting { see(list) }
  }

  // Whether a card is marked New.
  public func isMarkedNew(_ item: WaitingRecommendation) -> Bool {
    guard let seen else { return item.isNew && !visited.contains(item.id) }
    return !seen.contains(item.id)
  }

  private var isVisiting: Bool { screenShows && tabShows }

  private func changeVisit(_ change: () -> Void) {
    let wasVisiting = isVisiting
    change()
    guard isVisiting != wasVisiting else { return }
    if isVisiting {
      if let list { see(list) }
    } else {
      visited.formUnion(list?.waiting.map(\.id) ?? [])
      seen = nil
      reported = nil
    }
  }

  private func see(_ list: ForYou) {
    if seen == nil {
      seen = visited.union(list.waiting.filter { !$0.isNew }.map(\.id))
    }
    guard appActive else { return }
    let newest = list.waiting.last(where: \.isNew)?.id
    defer { reported = newest }
    guard let newest, newest != reported else { return }
    // A failure leaves the count for the next visit, or the next arrival, to
    // clear.
    reportTask = Task {
      do throws(APIError) {
        _ = try await api.send(.openRecommendations(through: newest))
      } catch {
        return
      }
      await refresh()
    }
  }

  // MARK: - Cards

  // Whether a card's title action or a dismissal is saving, which every card's
  // actions wait for.
  public var isSaving: Bool { titleActions.write == .saving || dismissal == .saving }

  // The last title action's or dismissal's failure, on its card.
  public func failure(for item: some Recommendation) -> String? {
    if case .failed(id: item.id, message: let message) = dismissal { return message }
    guard actsForTitle(of: item) else { return nil }
    return titleActions.failure?.message
  }

  // Why a card's review didn't change once its form had closed, on its card.
  public func reviewFailure(for item: some Recommendation) -> String? {
    titleActions.reviewFailure(for: item.header, on: item.id)
  }

  // Dismisses a card's recommendation at once, without asking, since it erases
  // nothing: the read that follows brings it among the past ones, where its
  // note can still change. A failure leaves the card.
  public func dismiss(_ item: WaitingRecommendation) async {
    guard !isSaving else { return }
    titleActions.failure = nil
    dismissal = .saving
    do throws(APIError) {
      _ = try await api.send(.dismissRecommendation(id: item.id))
    } catch {
      dismissal = .failed(id: item.id, message: error.explanation)
      return
    }
    await refresh()
    dismissal = .idle
  }

  // Opens the status choices, with the last-finished date, for a card's title.
  public func openStatus(_ item: WaitingRecommendation) {
    guard act(for: item) != nil else { return }
    titleActions.sheet = .status
  }

  // Recommends a card's title, or withdraws the member's Recommend, asking
  // first when that takes the title out of their top 10. The card stays.
  public func toggleRecommend(_ item: some Recommendation) async {
    guard let header = act(for: item) else { return }
    await titleActions.toggleRecommend(header)
  }

  // Opens the review form for a card's title, from the member's saved review.
  public func openReview(_ item: some Recommendation) {
    guard let header = act(for: item) else { return }
    titleActions.openReview(header)
  }

  // Points the title actions at a card's title, unless something is saving.
  private func act(for item: some Recommendation) -> TitleHeader? {
    guard !isSaving else { return nil }
    dismissal = .idle
    if titleActions.entry != item.id { titleActions.failure = nil }
    titleActions.entry = item.id
    let header = item.header
    titleActions.reconcile(with: header)
    return header
  }

  // Whether the title actions last acted for this card, whose status button and
  // menu present their top 10 confirmation.
  public func actsForTitle(of item: some Recommendation) -> Bool {
    titleActions.entry == item.id
  }

  // MARK: - Trailers

  // Plays a card's trailer over the list. It keeps what it opened with,
  // whatever later reads bring.
  public func playTrailer(of item: WaitingRecommendation) {
    guard let trailer = item.trailer else { return }
    self.trailer = CardTrailer(id: item.id, name: item.header.title.name, trailer: trailer)
  }

  // MARK: - Notes

  public func openNote(_ item: some Recommendation) {
    guard !isSaving else { return }
    dismissal = .idle
    form = RecommendationForm(
      id: item.id,
      name: item.header.title.name,
      note: item.note,
      api: api,
      refresh: refresh
    )
  }

  // Saves the form's note and closes it. A failure keeps it with its text.
  public func send(_ form: RecommendationForm) async {
    guard await form.send() else { return }
    close(form)
  }

  // Erases the saved note, after the confirmation, and closes the form.
  public func removeNote(_ form: RecommendationForm) async {
    guard await form.removeNote() else { return }
    close(form)
  }

  // Only the form that finished, since the member may have opened another.
  private func close(_ form: RecommendationForm) {
    if self.form === form { self.form = nil }
  }
}

extension ForYou {
  // How many the tab counts: those added since the member last opened it.
  public var newCount: Int { waiting.count(where: \.isNew) }
}

// A waiting card's trailer, with its title's name.
public struct CardTrailer: Identifiable, Hashable, Sendable {
  // The recommendation's.
  public let id: String
  public let name: String
  public let trailer: Trailer
}

// The form over For you: the member's note on a recommendation, which their
// agent reads. It starts from the saved note and lasts until it closes.
@MainActor
@Observable
public final class RecommendationForm: Identifiable {
  // In UTF-16 code units, as the server counts it.
  public static let maximumLength = 500

  // The title's name.
  public let name: String
  public private(set) var text: String
  public private(set) var state = WriteState.idle
  // Remove note waits for the member's confirmation.
  public var isConfirmingRemoval = false

  @ObservationIgnored private let recommendation: String
  @ObservationIgnored private let savedNote: String?
  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void

  init(
    id: String,
    name: String,
    note: String?,
    api: any ScreenrAPI,
    refresh: @escaping @MainActor () async -> Void
  ) {
    self.name = name
    self.api = api
    self.refresh = refresh
    recommendation = id
    savedNote = note
    text = note ?? ""
  }

  public func setText(_ text: String) {
    self.text = text.prefix(utf16Limit: Self.maximumLength)
  }

  // A note is saved only once it changes.
  public var canSend: Bool { state != .saving && trimmed != savedNote ?? "" }
  public var canRemoveNote: Bool { savedNote != nil }

  private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  // Saves a changed note, or removes it when the text is blank. Returns
  // whether it saved.
  func send() async -> Bool {
    guard canSend else { return false }
    return await save(trimmed.isEmpty ? nil : trimmed)
  }

  func removeNote() async -> Bool {
    isConfirmingRemoval = false
    guard canRemoveNote, state != .saving else { return false }
    return await save(nil)
  }

  private func save(_ note: String?) async -> Bool {
    state = .saving
    do throws(APIError) {
      _ = try await api.send(.recommendationNote(id: recommendation, note: note))
    } catch {
      state = .failed(error.explanation)
      return false
    }
    await refresh()
    state = .idle
    return true
  }
}
