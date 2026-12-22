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
// - Watch status: each card's status menu follows the title page's rules, and
//   a Want to watch save reports the `for_you` surface.
// - Notes and dismissals: one form at a time, which writes the member's note
//   or confirms a dismissal.
@MainActor
@Observable
public final class ForYouModel {
  // The status choices and their top 10 confirmation, for one card at a time.
  public let titleActions: TitlePageModel
  public var form: RecommendationForm?

  // The latest list read, which a failed read keeps.
  private var list: ForYou?
  // The IDs that the visit began with as already seen, or nil between visits
  // and before a visit's first list. The rest are marked New.
  private var seen: Set<String>?
  // The IDs that earlier visits showed. A read from before one of those
  // visits, which shows until the next read answers, still calls them new.
  private var visited: Set<String> = []
  // The card the title actions last acted for.
  private var titleEntry: String?
  // Whether the screen, and the tab on it, show. Both make a visit.
  @ObservationIgnored private var screenShows = false
  @ObservationIgnored private var tabShows = false
  @ObservationIgnored private var appActive = false
  // The newest new ID that the visit last told the server it showed.
  @ObservationIgnored private var reported: String?
  @ObservationIgnored private(set) var reportTask: Task<Void, Never>?
  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void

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
    if let item = list.waiting.first(where: { $0.id == titleEntry }) {
      titleActions.reconcile(with: TitleHeader(item))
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

  // MARK: - Watch status

  // Opens the status choices, with the last-finished date, for a card's title.
  public func openStatus(_ item: WaitingRecommendation) {
    guard titleActions.write == .idle else { return }
    if titleEntry != item.id { titleActions.failure = nil }
    titleEntry = item.id
    titleActions.reconcile(with: TitleHeader(item))
    titleActions.sheet = .status
  }

  // Whether the title actions last acted for this card, whose status button
  // presents their top 10 confirmation.
  public func actsForTitle(of item: WaitingRecommendation) -> Bool {
    titleEntry == item.id
  }

  // The title actions' failure, beneath the card they last acted for.
  public func titleFailure(for item: WaitingRecommendation) -> String? {
    guard actsForTitle(of: item) else { return nil }
    return titleActions.failure?.message
  }

  // MARK: - Notes and dismissals

  public func openNote(_ item: WaitingRecommendation) {
    open(.note, id: item.id, name: item.title.title.name, note: item.note)
  }

  public func openNote(_ item: PastRecommendation) {
    open(.note, id: item.id, name: item.title.name, note: item.note)
  }

  // Asks before dismissing, since a dismissal can't be undone, with the note
  // that the member can leave for their agent.
  public func openDismissal(_ item: WaitingRecommendation) {
    open(.dismissal, id: item.id, name: item.title.title.name, note: item.note)
  }

  private func open(_ purpose: RecommendationForm.Purpose, id: String, name: String, note: String?)
  {
    form = RecommendationForm(purpose, id: id, name: name, note: note, api: api, refresh: refresh)
  }

  // Saves the form's note, or dismisses its recommendation, and closes it. A
  // failure keeps it with its text.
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

// The form over For you: the member's note on a recommendation, which their
// agent reads, or a dismissal with that note. It starts from the saved note
// and lasts until it closes. A dismissal saves a changed note first, so
// trying again after only the dismissal failed doesn't save it twice.
@MainActor
@Observable
public final class RecommendationForm: Identifiable {
  public enum Purpose: Hashable, Sendable {
    case note
    case dismissal
  }

  // In UTF-16 code units, as the server counts it.
  public static let maximumLength = 500

  public let purpose: Purpose
  // The title's name.
  public let name: String
  public private(set) var text: String
  public private(set) var state = WriteState.idle
  // Remove note waits for the member's confirmation.
  public var isConfirmingRemoval = false

  @ObservationIgnored private let recommendation: String
  private var savedNote: String?
  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void

  init(
    _ purpose: Purpose,
    id: String,
    name: String,
    note: String?,
    api: any ScreenrAPI,
    refresh: @escaping @MainActor () async -> Void
  ) {
    self.purpose = purpose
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

  // A dismissal needs no note, and a note is saved only once it changes.
  public var canSend: Bool {
    guard state != .saving else { return false }
    return purpose == .dismissal || isChanged
  }

  public var canRemoveNote: Bool { purpose == .note && savedNote != nil }

  private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var isChanged: Bool { trimmed != savedNote ?? "" }

  // Saves a changed note, or removes it when the text is blank, then dismisses
  // for a dismissal. Returns whether everything was saved.
  func send() async -> Bool {
    guard canSend else { return false }
    if isChanged {
      guard await saveNote(trimmed.isEmpty ? nil : trimmed) else { return false }
    }
    if purpose == .dismissal {
      guard await write(.dismissRecommendation(id: recommendation)) else { return false }
    }
    await finish()
    return true
  }

  func removeNote() async -> Bool {
    isConfirmingRemoval = false
    guard canRemoveNote, state != .saving, await saveNote(nil) else { return false }
    await finish()
    return true
  }

  private func saveNote(_ note: String?) async -> Bool {
    guard await write(.recommendationNote(id: recommendation, note: note)) else { return false }
    savedNote = note
    return true
  }

  private func write(_ request: APIRequest<Acknowledgement>) async -> Bool {
    state = .saving
    do throws(APIError) {
      _ = try await api.send(request)
      return true
    } catch {
      state = .failed(error.explanation)
      return false
    }
  }

  private func finish() async {
    await refresh()
    state = .idle
  }
}
