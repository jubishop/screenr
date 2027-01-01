import Foundation
import Observation

// A comment composer's destination: the Comment composer at the bottom of an
// entry's discussion, or the reply composer beneath one of its comments.
public enum ComposerTarget: Hashable, Sendable {
  case entry(String)
  case reply(entry: String, comment: String)

  public var entry: String {
    switch self {
    case .entry(let entry), .reply(let entry, _): entry
    }
  }

  // The same place in the discussion of another entry, which took over its card.
  func moved(to entry: String) -> ComposerTarget {
    switch self {
    case .entry: .entry(entry)
    case .reply(_, let comment): .reply(entry: entry, comment: comment)
    }
  }
}

public struct CommentDraft: Hashable, Sendable {
  // In UTF-16 code units, as the server counts it.
  public static let maximumLength = 2_000

  public var body = ""
  public var spoiler = false
  // The friends the text mentions.
  public var mentions: [Mention] = []

  public init(body: String = "", spoiler: Bool = false, mentions: [Mention] = []) {
    self.body = body
    self.spoiler = spoiler
    self.mentions = mentions
  }

  // The text and its mentions, for the composer's field.
  public var text: MentionDraft { MentionDraft(body: body, mentions: mentions) }

  // Comments need 1 to 2,000 characters after trimming outer whitespace.
  public var isPostable: Bool { !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

// A write in one place on the page, such as a composer or a reaction line.
public enum WriteState: Hashable, Sendable {
  case idle
  case saving
  // The failure, in the server's words when it sent them, shown beneath the
  // control until the next write there.
  case failed(String)
}

// The reactions to an entry, or to one of its replies.
public struct ReactionTarget: Hashable, Sendable {
  public let entry: String
  public let reply: String?

  public init(entry: String, reply: String? = nil) {
    self.entry = entry
    self.reply = reply
  }
}

// A removal's control, which asks first and reports a failure beneath it.
public enum FeedPlace: Hashable, Sendable {
  case entry(String)
  case comment(String)
}

// What the scroll view moves to for a permalink, and the rows whose place
// New activity keeps: entries, by their `FeedEntry.row`, replies, and a title
// page's mentioned-in cards.
public enum FeedScrollTarget: Hashable, Sendable {
  case entry(String)
  case comment(String)
  case card(String)
}

// Members delete their own comments; an entry's author removes others'.
public enum Removal: Hashable, Sendable {
  case delete
  case remove

  public var label: String {
    switch self {
    case .delete: "Delete"
    case .remove: "Remove"
    }
  }
}

// A destructive action waiting for the member's confirmation.
public enum FeedConfirmation: Hashable, Sendable, Identifiable {
  case deleteEntry(FeedItem)
  case removeComment(Comment, Removal)

  public var id: String {
    switch self {
    case .deleteEntry(let item): "delete-\(item.id)"
    case .removeComment(let comment, _): "remove-\(comment.id)"
    }
  }

  public var message: String {
    switch self {
    case .deleteEntry(let item):
      "Delete this \(item.itemType == .post ? "post" : "comment")? Its text will be erased."
    case .removeComment(_, let removal): "\(removal.label) this comment? Its text will be erased."
    }
  }

  public var action: String {
    switch self {
    case .deleteEntry: "Delete"
    case .removeComment(_, let removal): removal.label
    }
  }

  // The control that asked, which presents the confirmation.
  public var place: FeedPlace {
    switch self {
    case .deleteEntry(let item): .entry(item.id)
    case .removeComment(let comment, _): .comment(comment.id)
    }
  }
}

// The interactive feed that the friends feed, title pages, and profiles
// share. The screen's `ScreenModel` supplies each snapshot; this model holds
// what the reader did on the page, which outlives failed reads: accepted
// activity, revealed spoilers, open discussions and composers with their
// drafts, and the state of each write. After a write it asks the screen to
// read again, and the reader's own activity shows at once.
@MainActor
@Observable
public final class FeedModel {
  public enum OlderEntries: Hashable, Sendable {
    case idle
    // Show older's read is in flight.
    case reading
  }

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void
  @ObservationIgnored private let readOlder: @MainActor () async -> Void

  private var accepted: AcceptedActivity?
  private var cardRows = CardRows()
  // The IDs of the title page's mentioned-in cards the reader accepted, or
  // nil before its first cards.
  private var acceptedCards: Set<String>?
  // Entries no newer than this came through Show older, not as new
  // activity, so they show at once.
  private var olderThan: Date?
  public private(set) var older = OlderEntries.idle
  private var revealedEntries: Set<String> = []
  private var revealedComments: Set<String> = []
  private var revealedCards: Set<String> = []
  // The entries whose More the reader tapped.
  private var openedWords: Set<String> = []
  private var threads: [String: ThreadState] = [:]
  private var drafts: [ComposerTarget: CommentDraft] = [:]
  // Each composer's @ suggestions, made as it first shows.
  @ObservationIgnored private var pickers: [ComposerTarget: MentionPicker] = [:]
  private var composerStates: [ComposerTarget: WriteState] = [:]
  private var reactionStates: [ReactionTarget: WriteState] = [:]
  // The reactions whose picker is open beneath their action line.
  public private(set) var reactionPicker: ReactionTarget?
  // Everyone who reacted, once the reader taps the line that names some of
  // them, which the screen presents.
  public var reactors: ReactorList?
  private var failures: [FeedPlace: String] = [:]
  // A full entry's title actions, the title page's own without the top 10:
  // Recommend, the status choices with the last-finished date, the friends to
  // watch it with, and the review, one write at a time. They act for the entry
  // the reader last used them on, which shows their failure beneath the
  // control that failed and presents their top 10 confirmation at the control
  // that asked. A review's failure shows on the entry its form opened from. The
  // screen presents their sheets.
  public let titleActions: TitlePageModel
  // The friends the screen's titles can be saved to watch with.
  private var pickFriends: PickFriends?
  // The action waiting for confirmation, which the control that asked
  // presents.
  public var confirmation: FeedConfirmation?
  // The reader's reports of the page's entries and replies, and of a
  // profile's person, whose form and offer the screen presents.
  public let reports: ReportModel

  // `refresh` reads the screen again, such as `ScreenModel.refresh()`, and
  // `showOlder` reads a paged screen's older entries, such as
  // `ScreenModel.showOlder()`. Without `reports`, the feed reports through
  // the same API and reads again with `refresh`.
  public init(
    api: any ScreenrAPI,
    refresh: @escaping @MainActor () async -> Void,
    showOlder: @escaping @MainActor () async -> Void = {},
    reports: ReportModel? = nil
  ) {
    self.api = api
    self.refresh = refresh
    readOlder = showOlder
    self.reports = reports ?? ReportModel(api: api, refresh: refresh)
    titleActions = TitlePageModel(
      api: api,
      surface: nil,
      pickPlacement: .statusSheet,
      refresh: refresh
    )
  }

  // MARK: - Snapshots

  // What the feed shows of a snapshot. `viewer` is the reader's user ID.
  public func layout(_ snapshot: [FeedItem], viewer: String) -> FeedLayout {
    FeedLayout(
      snapshot: snapshot,
      accepted: shown(snapshot),
      rows: cardRows.following(snapshot, acted: titleActions.entry),
      viewer: viewer
    )
  }

  // A title page's rows: the layout's entries with the mentioned-in `cards`
  // among them, and how many cards wait behind New activity.
  public func rows(_ layout: FeedLayout, cards: [MentionCard], viewer: String) -> MentionCardLayout
  {
    MentionCardLayout(
      entries: layout.entries,
      cards: cards,
      accepted: acceptedCards,
      viewer: viewer
    )
  }

  // Notes a title page's mentioned-in cards: the first are accepted as a
  // whole.
  public func receive(cards: [MentionCard]) {
    if acceptedCards == nil { acceptedCards = Set(cards.map(\.id)) }
  }

  // Notes each new snapshot: the first is accepted as a whole, and each
  // discussion keeps the preview it first showed. `pickFriends` comes with
  // the snapshot's screen, or is nil for one whose entries offer no picks.
  public func receive(
    _ snapshot: [FeedItem],
    pickFriends: PickFriends? = nil,
    viewer: String
  ) {
    self.pickFriends = pickFriends
    accepted = shown(snapshot) ?? AcceptedActivity(snapshot)
    followCards(to: snapshot)
    keepPreviews(snapshot, viewer: viewer)
    reconcileTitle(with: snapshot)
  }

  // Notes the rows of the snapshot's cards. What the reader has open in a card,
  // and the title actions they used there, go with it to the entry that holds it
  // now, unless a comment is posting, which ends with the entry it went to, or the
  // one that held it holds another card now, which has its discussion.
  private func followCards(to snapshot: [FeedItem]) {
    let old = cardRows
    cardRows = old.following(snapshot, acted: titleActions.entry)
    let holders = Set(snapshot.map(\.id))
    for item in snapshot {
      guard let holder = old.holder(in: cardRows.row(of: item.id)), !holders.contains(holder)
      else { continue }
      if titleActions.entry == holder { titleActions.entry = item.id }
      let targets = Set(drafts.keys).union(composerStates.keys).filter { $0.entry == holder }
      guard !targets.contains(where: { state(of: $0) == .saving }) else { continue }
      if let thread = threads.removeValue(forKey: holder) { threads[item.id] = thread }
      for target in targets {
        let new = target.moved(to: item.id)
        // An empty draft doesn't replace one that the reader started there.
        if let draft = drafts.removeValue(forKey: target), draft.isPostable || drafts[new] == nil {
          drafts[new] = draft
        }
        if let state = composerStates.removeValue(forKey: target) { composerStates[new] = state }
      }
    }
  }

  // How a new read, before `receive`, changes the feed for its reader. What makes
  // an entry newer without a reply is something they did about its title, here
  // perhaps from another entry. `posted` is the entry they last posted above the feed's.
  public func change(
    from old: [FeedItem],
    to new: [FeedItem],
    viewer: String,
    posted: String? = nil
  ) -> FeedChange {
    if let posted, !old.contains(where: { $0.id == posted }),
      new.contains(where: { $0.id == posted })
    {
      return .post
    }
    let newer = layout(new, viewer: viewer).newer(than: layout(old, viewer: viewer))
    var acted = newer.replied
    if acted.isEmpty, !newer.all.isEmpty, let entry = titleActions.entry {
      acted = [cardRows.row(of: entry)]
    }
    return .read(
      acted: Set(acted.map(FeedScrollTarget.entry)),
      moved: Set(newer.moved.map(FeedScrollTarget.entry))
    )
  }

  // The accepted activity, with the entries Show older brought.
  private func shown(_ snapshot: [FeedItem]) -> AcceptedActivity? {
    guard let accepted, let olderThan else { return accepted }
    return accepted.including(snapshot, through: olderThan)
  }

  // Show older, beneath a paged feed's entries while `page` has older ones.
  public func showOlder(_ page: HistoryPage) async {
    guard page.older, let start = page.start, older == .idle else { return }
    olderThan = min(olderThan ?? start, start)
    older = .reading
    await readOlder()
    older = .idle
  }

  // New activity: everything in the snapshot shows, with a title page's
  // `cards`.
  public func showIncoming(_ snapshot: [FeedItem], cards: [MentionCard]? = nil, viewer: String) {
    accepted = AcceptedActivity(snapshot)
    if let cards { acceptedCards = Set(cards.map(\.id)) }
    keepPreviews(snapshot, viewer: viewer)
  }

  // Shows an entry the reader chose elsewhere on the page, such as a title
  // page's friend line, accepting waiting activity as New activity would. Gives
  // where the feed scrolls to it.
  public func show(
    entry: String,
    in snapshot: [FeedItem],
    viewer: String
  ) -> FeedScrollTarget {
    let shown = layout(snapshot, viewer: viewer).entries.contains { $0.id == entry }
    if !shown, snapshot.contains(where: { $0.id == entry }) {
      showIncoming(snapshot, viewer: viewer)
    }
    return .entry(cardRows.row(of: entry))
  }

  private func keepPreviews(_ snapshot: [FeedItem], viewer: String) {
    for entry in layout(snapshot, viewer: viewer).entries
    where threads[entry.id]?.previewIDs == nil {
      guard let preview = ThreadLayout.preview(of: entry.comments) else { continue }
      threads[entry.id, default: ThreadState()].previewIDs = preview
    }
  }

  // Where a permalink scrolls: the linked reply once its discussion shows,
  // otherwise its entry, or nil while the entry is not shown.
  public func scrollTarget(_ target: LinkTarget?, in layout: FeedLayout) -> FeedScrollTarget? {
    guard let target, let entry = layout.entries.first(where: { $0.id == target.item }) else {
      return nil
    }
    if let reply = target.reply, !isHidden(entry.item),
      entry.comments.contains(where: { $0.id == reply })
    {
      return .comment(reply)
    }
    return .entry(entry.row)
  }

  // MARK: - Spoilers

  // A spoiler entry hides its text, reactions, and whole discussion.
  public func isHidden(_ item: FeedItem) -> Bool {
    item.spoiler && !revealedEntries.contains(item.id)
  }

  public func reveal(_ item: FeedItem) {
    revealedEntries.insert(item.id)
  }

  // Whether an entry's reactions show, open or not, with the icon that opens
  // them. A read can bring a cover or a removal while they are open.
  public func showsReactions(of item: FeedItem) -> Bool {
    !isHidden(item) && !item.isErased
  }

  // A reply's own spoiler flag hides its text and reactions.
  public func isHidden(_ comment: Comment) -> Bool {
    comment.spoiler && !revealedComments.contains(comment.id)
  }

  public func reveal(_ comment: Comment) {
    revealedComments.insert(comment.id)
  }

  // A mentioned-in card's spoiler flag covers its excerpt.
  public func isHidden(_ card: MentionCard) -> Bool {
    card.spoiler && !revealedCards.contains(card.id)
  }

  public func reveal(_ card: MentionCard) {
    revealedCards.insert(card.id)
  }

  // MARK: - Long words

  // Whether an entry's words show whole, after its More, where Circle would
  // cut them off.
  public func showsAllWords(of item: FeedItem) -> Bool { openedWords.contains(item.id) }

  public func showAllWords(of item: FeedItem) {
    openedWords.insert(item.id)
  }

  // MARK: - Discussions

  // `targetReply` is the reply a permalink names in this entry.
  public func thread(_ entry: FeedEntry, targetReply: String? = nil) -> ThreadLayout {
    ThreadLayout(
      comments: entry.comments,
      state: threads[entry.id] ?? ThreadState(),
      targetReply: targetReply
    )
  }

  // The open reply composer in an entry's discussion, if any.
  public func openReply(in entry: String) -> ComposerTarget? {
    guard let comment = threads[entry]?.replyTo else { return nil }
    return .reply(entry: entry, comment: comment)
  }

  public func showEarlier(in entry: String) {
    threads[entry, default: ThreadState()].extent = .all
  }

  // Opens or closes a direct comment's nested replies. Closing them closes a
  // reply composer within the group.
  public func toggle(_ group: ThreadLayout.Group, in entry: String) {
    var thread = threads[entry] ?? ThreadState()
    thread.groups[group.id] = group.disclosure == .expanded ? .collapsed : .expanded
    if group.disclosure == .expanded, group.replies.contains(where: { $0.id == thread.replyTo }) {
      thread.replyTo = nil
    }
    threads[entry] = thread
  }

  // MARK: - Composers

  public func isOpen(_ target: ComposerTarget) -> Bool {
    let thread = threads[target.entry]
    switch target {
    case .entry: return thread?.directComposer == .open
    case .reply(_, let comment): return thread?.replyTo == comment
    }
  }

  // Opens a composer. An entry's discussion has one reply composer at a time.
  public func open(_ target: ComposerTarget) {
    switch target {
    case .entry(let entry): threads[entry, default: ThreadState()].directComposer = .open
    case .reply(let entry, let comment): threads[entry, default: ThreadState()].replyTo = comment
    }
  }

  // Cancel, or a successful post, closes the composer. Cancel keeps its draft
  // for later.
  public func close(_ target: ComposerTarget) {
    switch target {
    case .entry(let entry): threads[entry, default: ThreadState()].directComposer = .closed
    case .reply(let entry, let comment):
      if threads[entry]?.replyTo == comment { threads[entry]?.replyTo = nil }
    }
  }

  public func draft(for target: ComposerTarget) -> CommentDraft {
    drafts[target] ?? CommentDraft()
  }

  public func setBody(_ body: String, for target: ComposerTarget) {
    setText(MentionDraft(body: body), for: target)
  }

  public func setText(_ text: MentionDraft, for target: ComposerTarget) {
    let kept = text.prefix(utf16Limit: CommentDraft.maximumLength)
    drafts[target, default: CommentDraft()].body = kept.body
    drafts[target, default: CommentDraft()].mentions = kept.mentions
  }

  // The composer's @ suggestions. A reply can mention the reader's friends
  // who can read its entry.
  public func mentionPicker(for target: ComposerTarget) -> MentionPicker {
    if let picker = pickers[target] { return picker }
    let picker = MentionPicker(api: api, conversation: target.entry)
    pickers[target] = picker
    return picker
  }

  // Opens the reply composers whose replies the shell kept for entries this
  // snapshot shows, such as a notification's Reply that did not post, with
  // the text as each one's draft, cut to the limit as typing would. A draft
  // the reader already started there stays.
  public func restoreReplies(from shell: ShellModel, in snapshot: [FeedItem], viewer: String) {
    guard !shell.keptReplies.isEmpty else { return }
    let shown = Set(layout(snapshot, viewer: viewer).entries.map(\.id))
    for target in shell.keptReplies.keys where shown.contains(target.entry) {
      guard let text = shell.takeReply(for: target) else { continue }
      if !draft(for: target).isPostable { setBody(text, for: target) }
      open(target)
    }
  }

  public func setSpoiler(_ spoiler: Bool, for target: ComposerTarget) {
    drafts[target, default: CommentDraft()].spoiler = spoiler
  }

  public func state(of target: ComposerTarget) -> WriteState {
    composerStates[target] ?? .idle
  }

  // The live comment a reply composer answers, or nil once it is gone.
  public func replyTarget(_ target: ComposerTarget, in entry: FeedEntry) -> Comment? {
    guard case .reply(_, let id) = target else { return nil }
    return entry.comments.first { $0.id == id && $0.isLive }
  }

  // "Replying to @ben" above a reply's composer, or that the comment is no
  // longer there. A comment on the entry itself has none.
  public func composerLabel(_ target: ComposerTarget, in entry: FeedEntry) -> String? {
    guard case .reply = target else { return nil }
    guard let comment = replyTarget(target, in: entry), let username = comment.username else {
      return "Reply target unavailable."
    }
    return "Replying to @\(username)"
  }

  public func canPost(_ target: ComposerTarget, in entry: FeedEntry) -> Bool {
    guard draft(for: target).isPostable, state(of: target) != .saving else { return false }
    if case .reply = target { return replyTarget(target, in: entry) != nil }
    return true
  }

  // Posts the draft, clears it and closes its composer unless the member
  // changed it meanwhile, and reads the screen again. A posted reply opens its
  // group.
  public func post(_ target: ComposerTarget, in entry: FeedEntry) async {
    guard canPost(target, in: entry) else { return }
    let draft = draft(for: target)
    let replyTo = replyTarget(target, in: entry)
    composerStates[target] = .saving
    do throws(APIError) {
      _ = try await api.send(
        .comment(
          conversation: entry.id,
          body: draft.body,
          spoiler: draft.spoiler,
          replyTo: replyTo?.id,
          mentions: draft.mentions
        )
      )
    } catch {
      composerStates[target] = .failed(error.explanation)
      return
    }
    if let replyTo {
      threads[entry.id, default: ThreadState()].groups[replyTo.rootId ?? replyTo.id] = .expanded
    }
    if drafts[target] == draft {
      drafts[target] = CommentDraft()
      close(target)
    }
    composerStates[target] = .idle
    await refresh()
  }

  // MARK: - Reactions

  public func state(of target: ReactionTarget) -> WriteState {
    reactionStates[target] ?? .idle
  }

  // React opens or closes the seven reactions beneath its line.
  public func togglePicker(for target: ReactionTarget) {
    reactionPicker = reactionPicker == target ? nil : target
  }

  // Sets the reader's one reaction, or removes it when they choose the one
  // they already chose.
  public func react(
    _ kind: ReactionKind,
    to target: ReactionTarget,
    summary: [ReactionSummary]
  ) async {
    guard state(of: target) != .saving else { return }
    let chosen = summary.contains { $0.kind == kind && $0.reacted }
    reactionStates[target] = .saving
    do throws(APIError) {
      _ = try await api.send(
        .reaction(item: target.entry, reply: target.reply, kind: chosen ? nil : kind)
      )
    } catch {
      reactionStates[target] = .failed(error.explanation)
      return
    }
    reactionStates[target] = .idle
    if reactionPicker == target { reactionPicker = nil }
    await refresh()
  }

  // MARK: - Removals

  public func failure(for place: FeedPlace) -> String? { failures[place] }

  // Whether the reader can delete their own live comment, or remove another
  // member's from their own entry.
  public func removal(of comment: Comment, in item: FeedItem, viewer: String) -> Removal? {
    guard comment.isLive else { return nil }
    if comment.authorId == viewer { return .delete }
    return item.ownerId == viewer ? .remove : nil
  }

  public func askToRemove(_ comment: Comment, in item: FeedItem, viewer: String) {
    guard let removal = removal(of: comment, in: item, viewer: viewer) else { return }
    confirmation = .removeComment(comment, removal)
  }

  // An author deletes their own live comment or post entry.
  public func canDelete(_ item: FeedItem, viewer: String) -> Bool {
    item.isDeletable && item.active && item.ownerId == viewer
  }

  public func askToDelete(_ item: FeedItem) {
    confirmation = .deleteEntry(item)
  }

  // Runs the confirmed action, which the dialog passes since dismissing it
  // clears `confirmation`. A failure shows beneath the control that asked.
  public func confirm(_ confirmation: FeedConfirmation) async {
    if self.confirmation == confirmation { self.confirmation = nil }
    switch confirmation {
    case .deleteEntry(let item):
      await remove(id: item.id, place: confirmation.place)
    case .removeComment(let comment, _):
      await remove(id: comment.id, place: confirmation.place)
    }
  }

  // The confirmation waiting at a control, which presents it.
  public func confirmation(at place: FeedPlace) -> FeedConfirmation? {
    confirmation?.place == place ? confirmation : nil
  }

  private func remove(id: String, place: FeedPlace) async {
    failures[place] = nil
    do throws(APIError) {
      _ = try await api.send(.removeComment(id: id))
    } catch {
      failures[place] = error.explanation
      return
    }
    await refresh()
  }

  // MARK: - Title actions

  // Recommends the entry's title, or withdraws the reader's Recommend, asking
  // first when that takes the title out of their top 10.
  public func toggleRecommend(_ item: FeedItem, viewer: String) async {
    guard let header = act(for: item, viewer: viewer) else { return }
    await titleActions.toggleRecommend(header)
  }

  // Opens the status choices, with the last-finished date, for the entry's
  // title.
  public func openStatus(_ item: FeedItem, viewer: String) {
    guard act(for: item, viewer: viewer) != nil else { return }
    titleActions.sheet = .status
  }

  // Opens the review form for the entry's title, from the reader's saved
  // review.
  public func openReview(_ item: FeedItem, viewer: String) {
    guard let header = act(for: item, viewer: viewer) else { return }
    titleActions.openReview(header)
  }

  // The title actions' failure for a control of the entry they last acted
  // for, which shows it beneath.
  public func titleFailure(
    for item: FeedItem,
    at control: TitlePageModel.Control
  ) -> String? {
    guard actsForTitle(of: item) else { return nil }
    return titleActions.failure(for: control)
  }

  // Whether the title actions last acted for this entry, whose controls
  // present their top 10 confirmation.
  public func actsForTitle(of item: FeedItem) -> Bool {
    titleActions.entry == item.id
  }

  // Points the title actions at an entry's title, unless a write is running
  // or the entry is a post without a title. A Want to watch save from a
  // friend's entry reports where it was saved: a card with an active
  // Recommend counts as one, whichever entry holds it. The reader's own
  // entry reports none.
  private func act(for item: FeedItem, viewer: String) -> TitleHeader? {
    guard titleActions.write == .idle,
      let header = TitleHeader(item, pickFriends: pickFriends)
    else { return nil }
    if titleActions.entry != item.id { titleActions.failure = nil }
    titleActions.entry = item.id
    titleActions.surface =
      item.ownerId == viewer ? nil : item.recommended ? .friendRecommendation : .friendEntry
    titleActions.reconcile(with: header)
    return header
  }

  // Keeps the title actions' header current, as a title page does with each
  // read, while any entry for its title shows. Every entry carries the
  // reader's own place for its title.
  private func reconcileTitle(with snapshot: [FeedItem]) {
    guard let title = titleActions.header?.title.id,
      let item = snapshot.first(where: { $0.titleId == title }),
      let header = TitleHeader(item, pickFriends: pickFriends)
    else { return }
    titleActions.reconcile(with: header)
  }
}
