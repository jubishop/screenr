import ScreenrKit
import SwiftUI

// A title page, `/titles/<kind>/<TMDB ID>`: the title's details with the
// viewer's actions and friends' activity, its trailer, where it streams in the
// US, its cast and crew, and the discussion around it. Its destination can
// name an entry and reply to show, which the screen's `target` confirms.
struct TitleView: View {
  let model: ScreenModel
  let destination: Destination
  // A test gives its own.
  var player = TrailerPlayer()
  @Environment(\.screenrAPI) private var api

  var body: some View {
    TitleScreen(
      model: model,
      player: player,
      page: TitlePageModel(api: api, surface: destination.saveSurface ?? .title) {
        await model.refresh()
      },
      feed: FeedModel(api: api) { await model.refresh() },
      starter: ConversationStarter(subject: subject, api: api) { await model.refresh() }
    )
  }

  private var subject: ConversationStarter.Subject {
    guard case .title(let id, _, _, _) = destination else { return .post }
    return .title(id: id, kind: id.hasPrefix("tv:") ? .tv : .movie)
  }
}

// The models, the trailer's player, the sheets, and the synopsis's More live
// here, outside the screen's content, so drafts, the reader's place, and an
// open sheet or synopsis survive reads, including failed ones. An open player
// survives reads until nothing on screen could stop it: once a failed read,
// another screen or tab, or the bell's sheet hides the page, or a read brings
// another trailer or none, it closes.
private struct TitleScreen: View {
  // The space around the sections above the feed.
  private static let margin = 16.0

  let model: ScreenModel
  @State private var page: TitlePageModel
  @State private var feed: FeedModel
  @State private var starter: ConversationStarter
  @State private var player: TrailerPlayer
  @State private var entryRequest: EntryRequest?
  @State private var isSynopsisOpen = false
  @Environment(ShellModel.self) private var shell

  init(
    model: ScreenModel,
    player: TrailerPlayer,
    page: TitlePageModel,
    feed: FeedModel,
    starter: ConversationStarter
  ) {
    self.model = model
    _player = State(initialValue: player)
    _page = State(initialValue: page)
    _feed = State(initialValue: feed)
    _starter = State(initialValue: starter)
  }

  var body: some View {
    ScreenContent(model: model) { screen in
      if case .title(let title) = screen.content {
        let header = TitleHeader(title, viewer: screen.user.userId)
        FeedList(
          feed: feed,
          snapshot: title.conversations,
          viewer: screen.user,
          target: title.target,
          targetUnavailable: title.targetUnavailable,
          style: .compact,
          emptyMessage: "Your entries and friends’ discussions will appear here.",
          posted: starter.posted,
          entryRequest: entryRequest,
          mentionedIn: title.mentionedIn.map { MentionedIn(title: title.title.name, cards: $0) }
        ) {
          VStack(alignment: .leading, spacing: 28) {
            TitleHeaderView(
              friends: title.friends,
              header: header,
              contentRating: title.contentRating,
              score: title.tmdbScore,
              rottenTomatoes: title.rottenTomatoesURL,
              trailer: title.trailer,
              player: player,
              model: page,
              isSynopsisOpen: $isSynopsisOpen
            ) { friend in
              entryRequest = EntryRequest(entry: friend.item)
            }
            AvailabilitySection(
              availability: title.availability,
              release: title.release,
              kind: title.title.kind
            )
            if let people = title.credits, !people.isEmpty {
              CreditsSection(people: people, margin: Self.margin)
            }
            ConversationSection(starter: starter)
          }
          .padding(Self.margin)
        }
        .onChange(of: header, initial: true) { _, header in page.reconcile(with: header) }
        .onChange(of: title.trailer, initial: true) { _, trailer in player.keep(only: trailer) }
        .onChange(of: failureHidesPlayer) { _, hides in if hides { player.close() } }
        .onChange(of: shell.router.sheet) { _, sheet in if sheet != nil { player.close() } }
        .onDisappear { player.close() }
        .toolbar {
          ToolbarItem(placement: .topBarTrailing) {
            ShareButton(destination: .title(id: title.title.id), subject: title.title.name)
          }
        }
      }
    }
    // A failed read hides the content, so the sheets show the last header.
    .titleSheets(page)
    .feedPrompts(feed)
    .reporting(feed.reports)
    // The header names the title, so the bar's title stays small.
    .toolbarTitleDisplayMode(.inline)
  }

  // Full-screen video shows over a failed read's error, and has controls of
  // its own.
  private var failureHidesPlayer: Bool { model.value == nil && !player.isFullScreen }
}

// Start a conversation, with its composer beneath.
private struct ConversationSection: View {
  let starter: ConversationStarter

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Button {
        Task { await starter.open() }
      } label: {
        Label("Start a conversation", systemImage: "square.and.pencil")
      }
      .buttonStyle(.feedAction)
      if starter.visibility == .open {
        StartConversationComposer(starter: starter)
      }
    }
  }
}
