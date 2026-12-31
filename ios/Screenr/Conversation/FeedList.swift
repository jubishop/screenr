import ScreenrKit
import SwiftUI

// The interactive feed that the friends feed, title pages, and profiles
// share: a scrolling list of entries with their discussions, and a title
// page's mentioned-in cards among them, beneath the screen's own header.
// Other people's new activity and cards wait behind New activity,
// which shows it without moving the entry at the top of the screen; a
// permalink's entry or reply scrolls into view highlighted; a reply that a
// notification's Reply did not post opens in its composer; destructive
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
  // The entry at the top of the screen once the reader scrolls, which stays
  // where it is when New activity, or any other change, adds or moves entries
  // above it.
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
          Color.clear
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
                .id(FeedScrollTarget.entry(entry.id))
              case .card(let card):
                VStack(alignment: .leading, spacing: 0) {
                  MentionCardView(feed: feed, card: card, title: mentionedIn?.title ?? "")
                  Divider()
                }
                .id(FeedScrollTarget.card(card.id))
              }
            }
          }
          .scrollTargetLayout()
          .onGeometryChange(for: FeedShowing.self, of: FeedShowing.init) {
            report.showing = $0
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
        keepPlace(in: rows)
        feed.showIncoming(snapshot, cards: mentionedIn?.cards, viewer: viewer.userId)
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

  // Names the reader's place in `position` just before a new read shows, or
  // before New activity shows what waits, above the first of `rows`.
  private func keepPlace(in rows: MentionCardLayout? = nil) {
    var first: FeedScrollTarget?
    switch rows?.rows.first {
    case .entry(let entry): first = .entry(entry.id)
    case .card(let card): first = .card(card.id)
    case nil: break
    }
    let anchor = FeedAnchor(
      named: position.viewID(type: FeedScrollTarget.self),
      first: first,
      showing: report.showing
    )
    switch anchor {
    case .kept: break
    case .pin(let entry): position.scrollTo(id: entry, anchor: .top)
    case .release: position = ScrollPosition(idType: FeedScrollTarget.self)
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
private nonisolated struct FeedContent: Hashable, Sendable {}

extension FeedShowing {
  // Reads the place of the feed's entries, all of them together.
  fileprivate nonisolated init(_ entries: GeometryProxy) {
    let height: CGFloat = entries.bounds(of: .scrollView)?.height ?? .infinity
    self.init(
      entriesTop: entries.frame(in: .scrollView).minY,
      height: height,
      headerHeight: entries.frame(in: .named(FeedContent())).minY
    )
  }
}

// What the scroll view reports as the reader scrolls, held outside the view's
// state so that scrolling does not render the feed again, and the composer
// with focus. What the screen shows comes from the entries' geometry, which
// follows every change of layout. `onScrollTargetVisibilityChange` can name
// entries off screen after the text size changes without a scroll.
private final class ScrollReport {
  var showing = FeedShowing.start
  var phase = ScrollPhase.idle
  // The height between the bars and the keyboard.
  var room = 0.0
  var composer: ComposerPlace?
  var reveal = Reveal.done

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
        composer: composer.height,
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

// How a composer in the feed tells it that its field took or lost focus,
// or that its text or its post's state changed while its field has focus.
struct ComposerFocus {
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
