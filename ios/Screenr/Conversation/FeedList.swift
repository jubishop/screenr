import ScreenrKit
import SwiftUI
import UIKit

// The interactive feed that the friends feed, title pages, and profiles
// share: a scrolling list of entries with their discussions, and a title
// page's mentioned-in cards among them, beneath the screen's own header.
// Other people's new activity and cards wait behind New activity, which shows
// them without moving an open composer, or else the entry at the top of the
// screen; a permalink's entry or reply scrolls into view highlighted; a reply
// that a notification's Reply did not post opens in its composer; destructive
// actions ask first, at the control that asked, in `feedConfirmation(_:at:)`;
// title actions open their sheets, in `feedPrompts(_:)`; and a composer with
// focus shows whole above the keyboard. The screen keeps `feed` and presents
// its sheets across reads. In Circle, each entry is a post built around its
// title's poster, and the bar above takes the top post's colors.
struct FeedList<Header: View>: View {
  let feed: FeedModel
  let snapshot: [FeedItem]
  let viewer: Person
  // The entry, and optionally reply, a permalink opened, as the screen
  // confirmed it.
  var target: LinkTarget?
  var targetUnavailable = false
  var style = EntryStyle.full
  // Shown while no entry is, or nil for nothing.
  var emptyMessage: String?
  // Scrolls back to the header each time it changes, such as when Start a
  // conversation opens its composer there.
  var headerRequests = 0
  // The entry the reader last posted from a composer in the header, which takes
  // the composer's place.
  var posted: String?
  // Shows and scrolls to an entry the screen names, such as a friend on a
  // title page's friend line, accepting waiting activity if it needs to.
  var entryRequest: EntryRequest?
  // A paged feed's or profile's window, whose older entries Show older
  // reads beneath the entries.
  var history: HistoryPage?
  // A title page's mentioned-in cards, or nil elsewhere.
  var mentionedIn: MentionedIn?
  // The friends a full entry's title can be saved to watch with.
  var pickFriends: PickFriends?
  @ViewBuilder var header: () -> Header

  @Environment(ShellModel.self) private var shell
  @Environment(\.dynamicTypeSize) private var textSize
  @State private var scrolled: FeedScrollTarget?
  @State private var pendingReply: String?
  // Names a row only within `keepPlace(during:through:)`. SwiftUI goes on
  // holding what a scroll position names, or a scroll last went to, and can move
  // the feed far to do so as rows change, so the feed lets go of each.
  @State private var position = ScrollPosition(idType: FeedScrollTarget.self)
  @State private var report = ScrollReport()
  // The read the feed shows, or nil before the first. Each new one shows with
  // the reader's place still, since the reader's own entries and cards show at
  // once, without New activity.
  @State private var shown: FeedRead?
  @State private var top = TopPost()

  private var latest: FeedRead {
    FeedRead(entries: snapshot, cards: mentionedIn?.cards, pickFriends: pickFriends)
  }

  var body: some View {
    let read = shown ?? latest
    let layout = feed.layout(read.entries, viewer: viewer.userId)
    let rows = feed.rows(layout, cards: read.cards ?? [], viewer: viewer.userId)
    let scrollTarget = feed.scrollTarget(target, in: layout)
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          ScrollMarker(report: report)
            .frame(height: 0)
            .id(Top())
          header()
          if targetUnavailable {
            Label("This activity is unavailable.", systemImage: "exclamationmark.circle")
              .foregroundStyle(.muted)
              .padding()
          }
          // Without a scroll target layout, so `position` never names the row
          // that the reader scrolled to.
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(rows.rows) { row in
              switch row {
              case .entry(let entry):
                let targetReply = target?.item == entry.id ? target?.reply : nil
                let highlighted = target?.item == entry.id && target?.reply == nil
                VStack(alignment: .leading, spacing: 0) {
                  if style == .circle {
                    CirclePost(
                      feed: feed,
                      entry: entry,
                      viewer: viewer.userId,
                      top: top,
                      targetReply: targetReply,
                      highlighted: highlighted
                    )
                  } else {
                    EntryView(
                      feed: feed,
                      entry: entry,
                      viewer: viewer.userId,
                      style: style,
                      targetReply: targetReply,
                      highlighted: highlighted
                    )
                    Divider()
                  }
                }
                .modifier(RowMeasure(row: .entry(entry.row)))
                .id(FeedScrollTarget.entry(entry.row))
              case .card(let card):
                VStack(alignment: .leading, spacing: 0) {
                  MentionCardView(feed: feed, card: card, title: mentionedIn?.title ?? "")
                  Divider()
                }
                .modifier(RowMeasure(row: .card(card.id)))
                .id(FeedScrollTarget.card(card.id))
              }
            }
          }
          .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .named(FeedContent())).minY }) {
            resize()
            report.headerHeight = $0
          }
          if let history, history.older {
            Button {
              Task { await feed.showOlder(history) }
            } label: {
              Text("Show older")
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(feed.older == .reading)
            .padding()
          }
          if rows.rows.isEmpty, let emptyMessage {
            Text(emptyMessage)
              .foregroundStyle(.muted)
              .frame(maxWidth: .infinity)
              .multilineTextAlignment(.center)
              .padding(32)
          }
        }
        .coordinateSpace(.named(FeedContent()))
      }
      // The bar covers what scrolls beneath it, so it needs no blur there.
      .scrollEdgeEffectHidden(style == .circle, for: .top)
      .overlay(alignment: .top) {
        if style == .circle { CircleBar(top: top) }
      }
      .onChange(of: rows.rows.isEmpty) { _, isEmpty in
        if isEmpty { top.clear() }
      }
      .scrollPosition($position)
      .scrollDismissesKeyboard(.interactively)
      .onScrollGeometryChange(for: FeedRoom.self, of: FeedRoom.init) { old, new in
        report.room = new.height
        // The keyboard rose, or grew.
        if new.bottomInset > old.bottomInset { report.revealComposer(proxy) }
      }
      .onScrollPhaseChange { old, phase in
        switch phase {
        case .idle: if old == .animating { letGo() }
        // The reader's own scroll goes where they take it.
        case .tracking, .interacting:
          report.revealing?.cancel()
          report.bringing?.cancel()
        default: break
        }
      }
      .modifier(
        FeedScrolling(
          report: report,
          proxy: proxy,
          pendingReply: $pendingReply,
          position: $position
        )
      )
      .incomingActivity(.activity, count: layout.incoming + rows.incoming) {
        Task { showIncoming() }
      }
      .onChange(of: latest, initial: true) { _, latest in
        if shown == nil { receive(latest) } else { show(latest) }
      }
      .onChange(of: textSize) { resize() }
      .onChange(of: scrollTarget, initial: true) { _, target in
        scroll(to: target, in: layout, proxy)
      }
      .onChange(of: headerRequests) {
        withAnimation { proxy.scrollTo(Top(), anchor: .top) }
      }
      .onChange(of: entryRequest) { _, request in
        guard let request else { return }
        receive(latest)
        let row = feed.show(entry: request.entry, in: snapshot, viewer: viewer.userId)
        // The entry may join the list only as it renders again.
        Task { bring(row, proxy) }
      }
    }
  }

  // Shows what waits behind New activity.
  private func showIncoming() {
    keepPlace(during: .newActivity) {
      receive(latest)
      feed.showIncoming(snapshot, cards: mentionedIn?.cards, viewer: viewer.userId)
    }
  }

  // Shows a new read, in place of any that still waits, once the feed stands
  // still: one that moved the feed as it scrolls would stop that scroll.
  private func show(_ read: FeedRead) {
    report.showing?.cancel()
    report.showing = Task {
      await report.standStill()
      guard !Task.isCancelled, let shown, shown != read else { return }
      let change = feed.change(
        from: shown.entries,
        to: read.entries,
        viewer: viewer.userId,
        posted: posted
      )
      keepPlace(during: change) { receive(read) }
    }
  }

  private func receive(_ read: FeedRead) {
    feed.receive(read.entries, pickFriends: read.pickFriends, viewer: viewer.userId)
    if let cards = read.cards { feed.receive(cards: cards) }
    feed.restoreReplies(from: shell, in: read.entries, viewer: viewer.userId)
    shown = read
  }

  // Changes the feed's rows with the reader's place still. It lays out the new
  // rows and scrolls the place back in one turn of the main actor, so nothing
  // draws between the two. That turn must be a task's, since within a button's
  // action, or another update, SwiftUI reports the rows' new places only once
  // that ends.
  private func keepPlace(during change: FeedChange, through show: () -> Void) {
    let place = hold(during: change)
    show()
    if let place { putBack(place) }
  }

  // Keeps the reader's place still as the text, or what shows above the entries,
  // takes a new size. The feed and its rows still have their old places here,
  // and their new ones once this update ends.
  private func resize() {
    guard !report.isMoving, let place = hold(during: .resize) else { return }
    Task {
      putBack(place)
      report.resized = place
    }
  }

  // Notes the reader's place, and has the list load its row wherever the change
  // takes it, so that a composer in it stays open.
  private func hold(during change: FeedChange) -> KeptPlace? {
    guard let place = report.hold(during: change) else { return nil }
    if let row = place.row { position.scrollTo(id: row, anchor: .top) }
    return place
  }

  // Scrolls the place back, which also lets go of its row. After a large change
  // of text size, the list can take more than one pass to load the row.
  private func putBack(_ place: KeptPlace) {
    report.layOut()
    if let row = place.row {
      for _ in 0..<3 where !report.loaded.contains(row) {
        position.scrollTo(id: row, anchor: .top)
        report.layOut()
      }
    }
    if let old = report.top, let top = report.top(for: place),
      place.row != nil || abs(top - old) >= 0.5
    {
      position.scrollTo(y: top)
      report.ask(for: top)
    }
    report.letGo()
    if place.row != nil { confirm(place) }
  }

  // Scrolls the place back again if SwiftUI undoes that. After this turn, it can
  // repeat its scroll to the row, and then leave the feed there if its own scroll
  // to the caret had already reached the place, so that `putBack(_:)` moved nothing.
  // This task runs after that repeat, which SwiftUI queued first.
  private func confirm(_ place: KeptPlace) {
    report.confirming = Task {
      guard !Task.isCancelled, !report.isMoving, let old = report.top,
        let top = report.top(for: place), abs(top - old) >= 0.5
      else { return }
      position.scrollTo(y: top)
      report.ask(for: top)
    }
  }

  // Leaves the feed where it is, for the reader's next scroll or change.
  private func letGo() {
    if let top = report.top { position.scrollTo(y: top) }
  }

  // Scrolls a row to the top of the screen, unless the reader scrolls meanwhile.
  // SwiftUI's scroll to a row that the list hasn't loaded can end far from it, so
  // this then puts the row there.
  private func bring(_ row: FeedScrollTarget, _ proxy: ScrollViewProxy) {
    withAnimation { proxy.scrollTo(row, anchor: .top) }
    report.bringing?.cancel()
    report.bringing = Task {
      // SwiftUI starts the scroll as it lays out the feed.
      report.layOut()
      await report.standStill()
      if !Task.isCancelled { await reach(row) }
      if !Task.isCancelled { putBack(report.hold(atTop: row)) }
    }
  }

  // Scrolls on to a row as the list loads what's around it. The list guesses the
  // height of the rows it hasn't loaded, so its content can end too soon for the row
  // to reach the top of the screen, and grows over the next frames as each scroll
  // loads more. Gives up once ten frames change nothing, as when the feed ends just
  // beneath the row.
  private func reach(_ row: FeedScrollTarget) async {
    var (last, still) = (report.window, 0)
    await report.eachFrame {
      report.layOut()
      let start = report.start(of: .place(.row(row)))
      if let start, let top = report.top, abs(start - top) < 1 { return false }
      still = report.window == last ? still + 1 : 0
      last = report.window
      if let start {
        position.scrollTo(y: start)
      } else {
        position.scrollTo(id: row, anchor: .top)
      }
      report.layOut()
      return still < 10
    }
  }

  // Moves to a permalink's entry once, and then to its reply when the reply
  // shows, such as after the reader reveals a spoiler discussion. A reply in
  // an entry the list has not loaded yet scrolls once its row appears.
  private func scroll(
    to target: FeedScrollTarget?,
    in layout: FeedLayout,
    _ proxy: ScrollViewProxy
  ) {
    guard let target, target != scrolled else { return }
    let first = scrolled == nil
    scrolled = target
    switch target {
    case .entry, .card: bring(target, proxy)
    case .comment(let comment):
      if first,
        let entry = layout.entries.first(where: { $0.comments.contains { $0.id == comment } })
      {
        proxy.scrollTo(FeedScrollTarget.entry(entry.row), anchor: .top)
      }
      pendingReply = comment
      report.show(reply: target, proxy)
    }
  }
}

extension FeedList where Header == EmptyView {
  init(
    feed: FeedModel,
    snapshot: [FeedItem],
    viewer: Person,
    target: LinkTarget? = nil,
    targetUnavailable: Bool = false,
    style: EntryStyle = .full,
    emptyMessage: String? = nil
  ) {
    self.init(
      feed: feed,
      snapshot: snapshot,
      viewer: viewer,
      target: target,
      targetUnavailable: targetUnavailable,
      style: style,
      emptyMessage: emptyMessage,
      headerRequests: 0
    ) { EmptyView() }
  }
}

extension View {
  // A full entry's title sheets, and the one of everyone who reacted, in the
  // screen's look. A screen presents them outside its content.
  func feedPrompts(_ feed: FeedModel, look: ConversationLook = .standard) -> some View {
    titleSheets(feed.titleActions)
      .reactorSheet(feed, look: look)
  }

  // The confirmation of a destructive action, at the control that asked,
  // `place`. A failed read keeps the feed beneath the error, so it stays
  // open.
  func feedConfirmation(_ feed: FeedModel, at place: FeedPlace) -> some View {
    confirmationDialog(
      feed.confirmation(at: place)?.message ?? "",
      isPresented: Binding(
        get: { feed.confirmation(at: place) != nil },
        set: { presented in
          if !presented, feed.confirmation(at: place) != nil { feed.confirmation = nil }
        }
      ),
      titleVisibility: .visible,
      presenting: feed.confirmation(at: place)
    ) { confirmation in
      Button(confirmation.action, role: .destructive) {
        Task { await feed.confirm(confirmation) }
      }
      Button("Cancel", role: .cancel) {}
    }
  }
}

// The header's place in the scroll view.
private struct Top: Hashable {}

// What one read of the screen brings the feed: its entries, a title page's
// mentioned-in cards, and the friends whom titles can be saved to watch with.
private struct FeedRead: Equatable {
  let entries: [FeedItem]
  let cards: [MentionCard]?
  let pickFriends: PickFriends?
}

// The coordinate space of the feed's content, header and all.
nonisolated struct FeedContent: Hashable, Sendable {}

// What a change to the feed leaves where it is on the screen.
private struct KeptPlace {
  enum Kept {
    // An open composer that shows, wherever it is.
    case composer(ComposerPlace)
    case place(ReaderPlace)
  }

  // Each with how far down the screen it starts, from beneath the bar. The feed
  // keeps the first that it still shows, since the change can close a composer or
  // remove a comment.
  let kept: [(Kept, distance: Double)]
  // The first one's row, or nil above the entries.
  let row: FeedScrollTarget?
}

// Tells the feed where a row, or a comment in one, is in its content while the
// list has it loaded.
struct RowMeasure: ViewModifier {
  let row: FeedScrollTarget
  @Environment(\.feedRows) private var rows

  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .named(FeedContent())) }) {
        rows?.report.rows[row] = $0
      }
      .onAppear { rows?.report.loaded.insert(row) }
      .onDisappear { rows?.report.loaded.remove(row) }
  }
}

// Where the feed's rows and their comments note their places.
struct FeedRows {
  fileprivate let report: ScrollReport
}

// An empty view in the feed's content, which finds the feed's scroll view.
private struct ScrollMarker: UIViewRepresentable {
  let report: ScrollReport

  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    report.marker = view
    return view
  }

  func updateUIView(_ view: UIView, context: Context) {}
}

// What the scroll view reports as the reader scrolls, held outside the view's
// state so that scrolling does not render the feed again, with its open
// composers and the one with focus. Where the feed is comes from UIKit's
// scroll view as it's asked for: when SwiftUI scrolls, undoes that, and
// scrolls again within one update, as while the keyboard rises, its own
// reports can end with the place it undid. Rows, the header, and composers
// report their places in the content, which scrolling doesn't change.
private final class ScrollReport {
  weak var marker: UIView?
  var headerHeight = 0.0
  // Where the rows, and the comments in them, were last.
  var rows: [FeedScrollTarget: CGRect] = [:]
  var loaded: Set<FeedScrollTarget> = []
  var openComposers: [ComposerPlace] = []
  // The place that changes under way keep, and how many they are.
  private var held: KeptPlace?
  private var holds = 0
  // The composer that had focus as the first of them began.
  private var heldComposer: ComposerPlace?
  // The scroll view's offset once SwiftUI makes a scroll the feed asked for,
  // which it does as it next lays out the feed. Kept until the offset changes.
  private var asked: (offset: Double, change: NSKeyValueObservation)?
  // The place that the last new size kept.
  var resized: KeptPlace?
  // The height between the bars and the keyboard.
  var room = 0.0
  var composer: ComposerPlace?
  // Sees that the place the last change kept stays, until another scroll or change.
  var confirming: Task<Void, Never>?
  // The new read, the composer, and the row a scroll goes to, that wait for the
  // feed to stand still.
  var showing: Task<Void, Never>?
  var revealing: Task<Void, Never>?
  var bringing: Task<Void, Never>?

  private var scrollView: UIScrollView? {
    sequence(first: marker, next: \.?.superview).lazy.compactMap { $0 as? UIScrollView }.first
  }

  // Nil while the feed is off the screen.
  var window: FeedWindow? {
    guard let scrollView, scrollView.window != nil else { return nil }
    let insets = scrollView.adjustedContentInset
    return FeedWindow(
      top: (asked?.offset ?? scrollView.contentOffset.y) + insets.top,
      height: scrollView.bounds.height - insets.top - insets.bottom,
      contentHeight: scrollView.contentSize.height
    )
  }

  // Where the part of the feed that shows starts in its content.
  var top: Double? { window?.top }

  // Scrolls a linked reply to the middle of the screen, or to the top when it's too
  // tall to show whole, so that its author and first lines show. An update that adds
  // the reply lays it out only as it ends, so this scrolls after that.
  func show(reply: FeedScrollTarget, _ proxy: ScrollViewProxy) {
    Task {
      let isTall =
        if let frame = rows[reply], let window { frame.height > window.height } else { false }
      withAnimation { proxy.scrollTo(reply, anchor: isTall ? .top : .center) }
    }
  }

  // Whether a finger is on the feed, or the feed scrolls.
  var isMoving: Bool {
    guard let scrollView else { return false }
    return scrollView.isTracking || scrollView.isDecelerating || scrollView.isScrollAnimating
  }

  // Waits until nothing moves the feed. SwiftUI's scroll phase can't tell: it
  // never starts for a finger that only rests on the feed, nor for a tap on the
  // status bar, ends before UIKit's own animation does, and doesn't end at all
  // after an animated scroll to where the feed already is, or when the feed
  // leaves the screen as it scrolls. UIKit announces no end that covers them
  // all, so this checks as each frame is drawn.
  func standStill() async {
    await eachFrame { isMoving }
  }

  // Runs `step` at once, and then as each frame is drawn, until it gives false.
  func eachFrame(while step: () -> Bool) async {
    guard step(), let scene = scrollView?.window?.windowScene else { return }
    let (frames, frame) = AsyncStream.makeStream(
      of: Void.self,
      bufferingPolicy: .bufferingNewest(1)
    )
    let link = UIUpdateLink(windowScene: scene) { _, _ in frame.yield() }
    link.requiresContinuousUpdates = true
    link.isEnabled = true
    defer { link.isEnabled = false }
    for await _ in frames where !step() { return }
  }

  // The open composer that is the reader's place: the one with focus while any
  // of it shows, or else one whose top shows.
  private func shownComposer(in window: FeedWindow) -> ComposerPlace? {
    if let composer, composer.frame.maxY > window.top, composer.frame.minY < window.bottom {
      return composer
    }
    return openComposers.first { $0.frame.minY >= window.top && $0.frame.minY < window.bottom }
  }

  // Notes what a change should leave where it is, until `letGo()`. A change can
  // come while another is under way, even as that one's rows are laid out, when
  // the feed isn't at the reader's place, so it keeps the first one's. A new size
  // also keeps the last one's while that is still in place, so that the feed
  // comes back to it as the text does to its old size.
  func hold(during change: FeedChange) -> KeptPlace? {
    let last = change == .resize ? resized.flatMap { isInPlace($0) ? $0 : nil } : nil
    guard let place = held ?? last ?? place(during: change) else { return nil }
    hold(place)
    return place
  }

  // The place of a row that starts at the top of the screen, wherever it is now.
  func hold(atTop row: FeedScrollTarget) -> KeptPlace {
    let place = KeptPlace(kept: [(.place(.row(row)), distance: 0)], row: row)
    hold(place)
    return place
  }

  private func hold(_ place: KeptPlace) {
    if holds == 0 { heldComposer = composer }
    confirming?.cancel()
    held = place
    holds += 1
  }

  func letGo() {
    holds -= 1
    if holds == 0 { (held, heldComposer) = (nil, nil) }
  }

  private func isInPlace(_ place: KeptPlace) -> Bool {
    guard let window, let (kept, distance) = place.kept.first, let start = start(of: kept)
    else { return false }
    return abs(window.top(showing: start, at: distance) - window.top) < 1
  }

  // An open composer that shows, or else what `ReaderPlace` says.
  private func place(during change: FeedChange) -> KeptPlace? {
    guard let window else { return nil }
    var rows: [FeedScrollTarget: ClosedRange<Double>] = [:]
    var comments = rows
    for (row, frame) in self.rows where loaded.contains(row) {
      let place: ClosedRange<Double> = frame.minY...frame.maxY
      if case .comment = row { comments[row] = place } else { rows[row] = place }
    }
    let place = ReaderPlace(
      during: change,
      rows: rows,
      headerHeight: headerHeight,
      window: window
    )
    var kept = [KeptPlace.Kept.place(place)]
    var row: FeedScrollTarget? = if case .row(let row, _) = place { row } else { nil }
    if change != .resize, let entry = row.flatMap({ rows[$0] }),
      let comment = ReaderPlace.comment(in: entry, among: comments, window: window)
    {
      kept.insert(.place(.row(comment)), at: 0)
    }
    if let composer = shownComposer(in: window) {
      let start = composer.frame.minY
      kept.insert(.composer(composer), at: 0)
      row = rows.first { $0.value.lowerBound <= start && $0.value.upperBound > start }?.key
    }
    return KeptPlace(
      kept: kept.compactMap { kept in start(of: kept).map { (kept, $0 - window.top) } },
      row: row
    )
  }

  // Where the feed's top goes to bring the place back, or stays when the feed
  // no longer shows it.
  func top(for place: KeptPlace) -> Double? {
    guard let window else { return nil }
    for (kept, distance) in place.kept {
      if let start = start(of: kept) { return window.top(showing: start, at: distance) }
      if case .composer(let composer) = kept, distance < 0 {
        return window.top(closing: composer.frame.minY, height: composer.frame.height, at: distance)
      }
    }
    return window.top
  }

  // Notes that a composer closed. Gives where the feed's top goes if the composer
  // began above the screen, unless a change under way sees to that, as when what
  // shows above the entries shrinks with it.
  func close(_ composer: ComposerPlace) -> Double? {
    openComposers.removeAll { $0 === composer }
    guard held == nil, let window, composer.frame.minY < window.top,
      composer.frame.maxY > window.top
    else { return nil }
    let (start, height) = (composer.frame.minY, composer.frame.height)
    return window.top(closing: start, height: height, at: start - window.top)
  }

  // Lays out what the feed's state has just changed, without drawing it.
  func layOut() {
    scrollView?.window?.layoutIfNeeded()
    asked = nil
  }

  // Notes that the feed asked SwiftUI to scroll its top there. Another change can
  // come in the same turn, before SwiftUI does, and keeps the place from there.
  func ask(for top: Double) {
    guard let scrollView else { return }
    // SwiftUI also sets the offset it has again.
    let from = scrollView.contentOffset
    let change = scrollView.observe(\.contentOffset) { [weak self] scrollView, _ in
      MainActor.assumeIsolated {
        if scrollView.contentOffset != from { self?.asked = nil }
      }
    }
    asked = (top - scrollView.adjustedContentInset.top, change)
  }

  // Where it starts in the feed's content, or nil once the feed no longer
  // shows it.
  func start(of kept: KeptPlace.Kept) -> Double? {
    switch kept {
    case .composer(let composer):
      guard openComposers.contains(where: { $0 === composer }) else { return nil }
      return composer.frame.minY
    case .place(.top): return 0
    case .place(.row(let row, let part)):
      guard loaded.contains(row), let frame = rows[row] else { return nil }
      return frame.minY + part * frame.height
    }
  }

  // Notes that a composer took focus, and shows it, since the keyboard may already
  // be up. As a change moves a row, the list can take the composer in it out and
  // put it back, which gives it focus again. The reader didn't, so the feed stays
  // at the place that the change keeps.
  func took(_ composer: ComposerPlace, _ proxy: ScrollViewProxy) {
    self.composer = composer
    if composer !== heldComposer { revealComposer(proxy) }
  }

  // Shows the composer with focus above the keyboard once SwiftUI's current
  // update ends, when the composer has its new place and height, and the feed
  // stands still. The update that reports a rising keyboard can end by undoing a
  // scroll that SwiftUI itself made for the keyboard, so within it the composer
  // can seem to show already.
  func revealComposer(_ proxy: ScrollViewProxy) {
    revealing?.cancel()
    revealing = Task {
      await standStill()
      if !Task.isCancelled { showComposer(proxy) }
    }
  }

  // Scrolls the composer with focus into view above the keyboard, or its field
  // when the whole composer does not fit. The scroll has no animation: SwiftUI
  // animating while the keyboard works for a field in a scroll view can
  // deadlock the app (see `keyboardSafeSheet(item:content:)`).
  private func showComposer(_ proxy: ScrollViewProxy) {
    guard let composer else { return }
    let target: ComposerScrollID? =
      switch ComposerReveal(
        composer: composer.frame.height,
        field: composer.fieldHeight,
        room: room
      ) {
      case .composer: composer.composer
      case .field: composer.field
      case .caret: nil
      }
    guard let target else { return }
    confirming?.cancel()
    var transaction = Transaction()
    transaction.disablesAnimations = true
    withTransaction(transaction) { proxy.scrollTo(target) }
  }
}

// How the feed's entries and header scroll it. SwiftUI can't tell that two
// closures do the same, so making these each time the feed renders would
// change the environment, and with it render every entry's menu again, an
// open one included. As a modifier whose own values stay the same, they last.
private struct FeedScrolling: ViewModifier {
  let report: ScrollReport
  let proxy: ScrollViewProxy
  @Binding var pendingReply: String?
  @Binding var position: ScrollPosition

  func body(content: Content) -> some View {
    content
      .environment(
        \.composerFocus,
        ComposerFocus(
          opened: { report.openComposers.append($0) },
          closed: { composer in
            if let top = report.close(composer) { position.scrollTo(y: top) }
          },
          took: { report.took($0, proxy) },
          changed: { composer in
            if report.composer === composer { report.revealComposer(proxy) }
          },
          lost: { composer in
            if report.composer === composer { report.composer = nil }
          }
        )
      )
      .environment(\.feedRows, FeedRows(report: report))
      .environment(
        \.feedReveal,
        FeedReveal { id in
          // The view may join the header only as it renders again.
          Task { withAnimation { proxy.scrollTo(id) } }
        }
      )
      .environment(
        \.pendingReplyScroll,
        PendingReplyScroll(comment: pendingReply) { comment in
          pendingReply = nil
          report.show(reply: .comment(comment), proxy)
        }
      )
  }
}

// The feed's bottom inset, which includes the keyboard while it's up, and its
// height inside its insets, between the bars and the keyboard.
private nonisolated struct FeedRoom: Equatable {
  let bottomInset: CGFloat
  let height: CGFloat

  init(_ geometry: ScrollGeometry) {
    bottomInset = geometry.contentInsets.bottom
    height = geometry.containerSize.height
  }
}

// How a composer in the feed tells it that it opened or closed, that its field
// took or lost focus, or that its text or its post's state changed while its
// field has focus.
struct ComposerFocus {
  let opened: (ComposerPlace) -> Void
  let closed: (ComposerPlace) -> Void
  let took: (ComposerPlace) -> Void
  let changed: (ComposerPlace) -> Void
  let lost: (ComposerPlace) -> Void
}

// A screen's request to show one entry. Each request scrolls, even to the
// entry the last one showed.
struct EntryRequest: Hashable {
  let entry: String
  private let request = UUID()

  init(entry: String) {
    self.entry = entry
  }
}

// Scrolls the feed just far enough to show the whole view with an ID in its
// header, and not at all where it already shows.
struct FeedReveal {
  let show: (AnyHashable) -> Void
}

// The reply a permalink names, which the list scrolls to when its row
// appears, since a lazily loaded entry's replies are unknown until then.
struct PendingReplyScroll {
  let comment: String?
  let scroll: (String) -> Void
}

extension EnvironmentValues {
  @Entry var pendingReplyScroll: PendingReplyScroll?
  @Entry var composerFocus: ComposerFocus?
  @Entry var feedReveal: FeedReveal?
  @Entry var feedRows: FeedRows?
}
