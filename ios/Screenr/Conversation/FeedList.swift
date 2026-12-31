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
  @State private var scrolled: FeedScrollTarget?
  @State private var pendingReply: String?
  // The entry at the top of the screen once the reader scrolls, or the row that
  // New activity named, which stays where it is when New activity, or any other
  // change, adds or moves entries above it.
  @State private var position = ScrollPosition(idType: FeedScrollTarget.self)
  @State private var report = ScrollReport()
  // The read the feed shows, or nil before the first. Each new one shows once
  // `position` names the reader's place, since the reader's own entries and
  // cards show at once, without New activity.
  @State private var shown: FeedRead?
  @State private var top = TopPost()

  var body: some View {
    let latest = FeedRead(entries: snapshot, cards: mentionedIn?.cards)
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
          // Entries and cards are the only scroll targets, so the place the
          // scroll position keeps is never the header.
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
                .modifier(RowMeasure(row: .entry(entry.id), report: report))
                .id(FeedScrollTarget.entry(entry.id))
              case .card(let card):
                VStack(alignment: .leading, spacing: 0) {
                  MentionCardView(feed: feed, card: card, title: mentionedIn?.title ?? "")
                  Divider()
                }
                .modifier(RowMeasure(row: .card(card.id), report: report))
                .id(FeedScrollTarget.card(card.id))
              }
            }
          }
          .scrollTargetLayout()
          .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .named(FeedContent())).minY }) {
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
      .scrollPosition($position, anchor: .top)
      .scrollDismissesKeyboard(.interactively)
      .onScrollGeometryChange(for: FeedRoom.self, of: FeedRoom.init) { old, new in
        report.room = new.height
        // The keyboard rose, or grew.
        if new.bottomInset > old.bottomInset { report.revealComposer(proxy) }
      }
      .onScrollPhaseChange { _, phase in
        report.phase = phase
        switch phase {
        case .idle: if report.reveal == .waiting { report.revealComposer(proxy) }
        // The reader's own scroll goes where they take it.
        case .tracking, .interacting: report.reveal = .done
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
        // A scroll the feed itself makes, such as to a friend's entry, already
        // names the reader's place while the header still shows.
        if report.phase != .animating { keepPlace() }
        shown = latest
      }
      .onChange(of: snapshot, initial: true) { _, snapshot in
        feed.receive(snapshot, pickFriends: pickFriends, viewer: viewer.userId)
        feed.restoreReplies(from: shell, in: snapshot, viewer: viewer.userId)
      }
      // They can change alone, such as with a new friend.
      .onChange(of: pickFriends) { _, friends in
        feed.receive(snapshot, pickFriends: friends, viewer: viewer.userId)
      }
      .onChange(of: mentionedIn?.cards, initial: true) { _, cards in
        if let cards { feed.receive(cards: cards) }
      }
      .onChange(of: scrollTarget, initial: true) { _, target in
        scroll(to: target, in: layout, proxy)
      }
      .onChange(of: headerRequests) {
        // The header, rather than an entry, is now the reader's place.
        position = ScrollPosition(idType: FeedScrollTarget.self)
        withAnimation { proxy.scrollTo(Top(), anchor: .top) }
      }
      .onChange(of: entryRequest) { _, request in
        guard let request else { return }
        feed.show(entry: request.entry, in: snapshot, viewer: viewer.userId)
        // The entry may join the list only as it renders again.
        Task {
          withAnimation {
            position.scrollTo(id: FeedScrollTarget.entry(request.entry), anchor: .top)
          }
        }
      }
    }
  }

  // Shows what waits behind New activity, with the reader's place still. It
  // lays out the new rows and puts the place back in one turn of the main
  // actor, so nothing draws between the two. That turn is a task's, since
  // within a button's action, SwiftUI reports the rows' new places only once
  // the action ends.
  private func showIncoming() {
    let place = report.readerPlace(named: position.viewID(type: FeedScrollTarget.self))
    keepPlace(pinning: place?.pin)
    feed.showIncoming(snapshot, cards: mentionedIn?.cards, viewer: viewer.userId)
    guard let place else { return }
    report.layOut()
    putBack(place)
  }

  // Names the reader's place in `position` just before a new read shows, or
  // before New activity shows what waits, which can pin a row.
  private func keepPlace(pinning pin: FeedPin? = nil) {
    let anchor = FeedAnchor(
      named: position.viewID(type: FeedScrollTarget.self),
      pin: pin,
      showing: report.showing
    )
    switch anchor {
    case .kept: break
    case .pin(let pin):
      position.scrollTo(id: pin.row, anchor: UnitPoint(x: 0, y: pin.point))
    case .release: position = ScrollPosition(idType: FeedScrollTarget.self)
    }
  }

  // Scrolls the feed back where New activity still moved the reader's place: a
  // new reply above a composer pushes it down, its row's first pin can be only
  // near its place, and SwiftUI pulls back a page that it had scrolled past its
  // end for a link. A row that New activity pinned takes a new pin, now exact,
  // since SwiftUI undoes any other scroll until it has drawn that one.
  // Otherwise UIKit's own offset moves the feed, since only that can go past
  // the end again.
  private func putBack(_ place: ReaderPlace) {
    guard let distance = report.distance(from: place) else { return }
    if let pinned = place.pin {
      guard let pin = report.pin(pinned.row, scrolling: distance) else { return }
      position.scrollTo(id: pin.row, anchor: UnitPoint(x: 0, y: pin.point))
    } else {
      report.scroll(by: distance)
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
    case .entry, .card:
      withAnimation { position.scrollTo(id: target, anchor: .top) }
    case .comment(let comment):
      if first,
        let entry = layout.entries.first(where: { $0.comments.contains { $0.id == comment } })
      {
        proxy.scrollTo(FeedScrollTarget.entry(entry.id), anchor: .top)
      }
      pendingReply = comment
      withAnimation { position.scrollTo(id: target, anchor: .center) }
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

// What one read of the screen brings the feed: its entries, and a title page's
// mentioned-in cards.
private struct FeedRead: Equatable {
  let entries: [FeedItem]
  let cards: [MentionCard]?
}

// The coordinate space of the feed's content, header and all.
nonisolated struct FeedContent: Hashable, Sendable {}

// What New activity leaves where it is on the screen, and where that was.
private struct ReaderPlace {
  enum Kept {
    case composer(ComposerPlace)
    case row(FeedScrollTarget)
  }

  let kept: Kept
  // Where it started in the feed's content, and the part that showed.
  let start: Double
  let window: FeedWindow
  // Its row, for the scroll position to name, or nil where the position
  // already names one, or the place is a composer in the header.
  let pin: FeedPin?
}

// Tells the feed where a row is in its content while the list has it loaded.
private struct RowMeasure: ViewModifier {
  let row: FeedScrollTarget
  let report: ScrollReport

  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .named(FeedContent())) }) {
        report.rows[row] = $0
      }
      .onAppear { report.loaded.insert(row) }
      .onDisappear { report.loaded.remove(row) }
  }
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
  var rows: [FeedScrollTarget: CGRect] = [:]
  var loaded: Set<FeedScrollTarget> = []
  var openComposers: [ComposerPlace] = []
  var phase = ScrollPhase.idle
  // The height between the bars and the keyboard.
  var room = 0.0
  var composer: ComposerPlace?
  var reveal = Reveal.done

  private var scrollView: UIScrollView? {
    sequence(first: marker, next: \.?.superview).lazy.compactMap { $0 as? UIScrollView }.first
  }

  private var window: FeedWindow? {
    guard let scrollView else { return nil }
    let insets = scrollView.adjustedContentInset
    return FeedWindow(
      top: scrollView.contentOffset.y + insets.top,
      height: scrollView.bounds.height - insets.top - insets.bottom,
      contentHeight: scrollView.contentSize.height
    )
  }

  // An open composer is the reader's place wherever it is, even at the page's
  // top.
  var showing: FeedShowing {
    guard let window else { return .entries }
    if let composer = shownComposer(in: window) {
      return composer.frame.minY < headerHeight ? .header : .entries
    }
    return FeedShowing(
      entriesTop: headerHeight - window.top,
      height: window.height,
      headerHeight: headerHeight
    )
  }

  // The open composer that is the reader's place: the one with focus while any
  // of it shows, or else one whose top shows.
  private func shownComposer(in window: FeedWindow) -> ComposerPlace? {
    if let composer, composer.frame.maxY > window.top, composer.frame.minY < window.bottom {
      return composer
    }
    return openComposers.first { $0.frame.minY >= window.top && $0.frame.minY < window.bottom }
  }

  // What New activity should keep still: a composer that shows, or else the
  // row that the scroll position names, or without one, the row at the top of
  // the screen. Nil while the header is the reader's place, and for a reply
  // that a link scrolled to, since the scroll view keeps both.
  func readerPlace(named: FeedScrollTarget?) -> ReaderPlace? {
    guard let window else { return nil }
    let kept: ReaderPlace.Kept
    if let composer = shownComposer(in: window) {
      kept = .composer(composer)
    } else if showing != .header, let row = named ?? row(at: window.top + 1) {
      kept = .row(row)
    } else {
      return nil
    }
    guard let start = start(of: kept) else { return nil }
    var pin: FeedPin?
    if named == nil, let row = row(at: start), let frame = rows[row] {
      pin = window.hold(row, from: frame.minY, height: frame.height)
    }
    return ReaderPlace(kept: kept, start: start, window: window, pin: pin)
  }

  // How far to scroll the feed to bring back what New activity should have
  // kept still, or nil when it did, or the feed is moving.
  func distance(from place: ReaderPlace) -> Double? {
    guard phase == .idle, let window, let start = start(of: place.kept) else { return nil }
    let moved = (start - window.top) - (place.start - place.window.top)
    return abs(moved) < 0.5 ? nil : window.scroll(undoing: moved, since: place.window)
  }

  // Names a row where it is once the feed scrolls down by `distance`.
  func pin(_ row: FeedScrollTarget, scrolling distance: Double) -> FeedPin? {
    guard let window, let frame = rows[row] else { return nil }
    return window.pin(row, from: frame.minY - distance, height: frame.height)
  }

  // Lays out what the feed's state has just changed, without drawing it.
  func layOut() {
    scrollView?.window?.layoutIfNeeded()
  }

  func scroll(by distance: Double) {
    scrollView?.contentOffset.y += distance
  }

  private func row(at y: Double) -> FeedScrollTarget? {
    loaded.first { row in
      guard let frame = rows[row] else { return false }
      return frame.minY <= y && frame.maxY > y
    }
  }

  // Where it starts in the feed's content, or nil once the feed no longer
  // shows it.
  private func start(of kept: ReaderPlace.Kept) -> Double? {
    switch kept {
    case .composer(let composer):
      guard openComposers.contains(where: { $0 === composer }) else { return nil }
      return composer.frame.minY
    case .row(let row):
      guard loaded.contains(row), let frame = rows[row] else { return nil }
      return frame.minY
    }
  }

  // Shows the composer with focus above the keyboard once SwiftUI's current
  // update ends, when the composer has its new place and height. The update
  // that reports a rising keyboard can end by undoing a scroll that SwiftUI
  // itself made for the keyboard, so within it the composer can seem to show
  // already.
  func revealComposer(_ proxy: ScrollViewProxy) {
    Task { showComposer(proxy) }
  }

  // Scrolls the composer with focus into view above the keyboard, or its
  // field when the whole composer does not fit, once neither the reader nor
  // an animation is moving the feed. The scroll has no animation: SwiftUI
  // animating while the keyboard works for a field in a scroll view can
  // deadlock the app (see `keyboardSafeSheet(item:content:)`).
  private func showComposer(_ proxy: ScrollViewProxy) {
    reveal = .done
    guard let composer else { return }
    guard phase == .idle else {
      reveal = .waiting
      return
    }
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
          closed: { composer in report.openComposers.removeAll { $0 === composer } },
          took: { composer in
            report.composer = composer
            // The keyboard may already be up.
            report.revealComposer(proxy)
          },
          changed: { composer in
            if report.composer === composer { report.revealComposer(proxy) }
          },
          lost: { composer in
            if report.composer === composer { report.composer = nil }
          }
        )
      )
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
          withAnimation {
            position.scrollTo(id: FeedScrollTarget.comment(comment), anchor: .center)
          }
        }
      )
  }
}

// Whether showing a composer waits for the feed to stop moving.
private enum Reveal {
  case done
  case waiting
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
}
