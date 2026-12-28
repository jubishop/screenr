import ScreenrKit
import SwiftUI
import UIKit

// What the member's own AI agent recommends to them, oldest first, with the
// Movies/TV filter and how many the filters hide, then the past ones. Before
// the first, it says how to set the agent up.
struct ForYouView: View {
  @Bindable var find: FindModel
  let model: ForYouModel
  let list: ForYou

  var body: some View {
    if !list.waiting.isEmpty {
      Section {
        KindFilterPicker(filter: $find.kindFilter)
        if let note = find.hiddenNote(list) {
          Text(note)
        }
      }
      ForEach(find.waiting(list)) { item in
        WaitingCard(model: model, item: item)
      }
    } else if list.pastCount > 0 {
      Section {
        EmptyListMessage(
          title: "Nothing waiting.",
          message:
            "Every recommendation has been dismissed or withdrawn. New ones from your agent will appear here."
        )
      }
    } else {
      ForYouSetup(prompt: list.setupPrompt)
    }
    if list.pastCount > 0 {
      PastSection(find: find, model: model, list: list)
    }
  }
}

// One waiting recommendation, which opens its title: whether it is new, the
// agent's reason, when it was added, and the member's note, above the
// member's status and Dismiss, with a menu in its upper corner. Its poster
// plays the title's trailer, if it has one. A swipe offers Dismiss too, which
// acts at once either way.
private struct WaitingCard: View {
  let model: ForYouModel
  let item: WaitingRecommendation

  var body: some View {
    let header = item.header
    let name = header.title.name
    Section {
      TitleRowLayout {
        if item.trailer != nil {
          CardTrailerPoster(title: header.title) { model.playTrailer(of: item) }
        }
        NavigationLink(value: item.destination) {
          TitleRow(
            title: header.title,
            viewing: item.title.viewing,
            release: item.title.release,
            matchingServiceIds: item.title.matchingServiceIds,
            comingServices: item.title.comingServices,
            mark: model.isMarkedNew(item) ? "New" : nil,
            nameInset: MoreActionsLabel.width,
            poster: item.trailer == nil ? .shown : .apart
          ) {
            RecommendationLines(
              reason: item.reason,
              day: "Added \(RecommendationDay.text(item.createdAt))",
              note: item.note
            )
          }
        }
      }
      .cardMenu(model, for: item)
      if item.viewerRecommended {
        NavigationLink(value: item.destination) {
          SymbolText("Recommended", systemImage: "checkmark")
        }
        .accessibilityLabel("Recommended, \(name)")
      }
      VStack(alignment: .leading, spacing: 6) {
        FlowLayout {
          WatchStatusButton(
            header: header,
            model: model.titleActions,
            look: .card,
            asking: model.actsForTitle(of: item)
          ) {
            model.openStatus(item)
          }
          .accessibilityLabel("\(header.statusLabel), \(name)")
          DismissButton(model: model, item: item)
            .buttonStyle(.feedAction)
            .accessibilityLabel("Dismiss, \(name)")
        }
        WriteFailure(message: model.failure(for: item))
        WriteFailure(message: model.reviewFailure(for: item))
      }
      .labelStyle(CardLabelStyle())
      .disabled(model.isSaving)
    }
    .swipeActions(edge: .trailing) {
      // Without the destructive role, which would take the row away before
      // the server answers, though a failure keeps the card, but in its red,
      // which its white symbol needs in dark mode too.
      DismissButton(model: model, item: item)
        .tint(.red)
    }
  }
}

// The poster of a card whose title has a trailer, which plays it. It is beside
// the row's link, not in it, so a tap on it never opens the title.
private struct CardTrailerPoster: View {
  let title: Title
  let play: () -> Void

  var body: some View {
    Button(action: play) {
      PosterImage(path: title.posterPath, name: title.name, width: TitleRowPoster.width)
        .overlay(alignment: .bottomTrailing) { PosterBadge(symbol: "play.fill", size: 24) }
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .padding(.top, 4)
    .accessibilityLabel("Play trailer, \(title.name)")
  }
}

private struct DismissButton: View {
  let model: ForYouModel
  let item: WaitingRecommendation

  var body: some View {
    Button {
      Task { await model.dismiss(item) }
    } label: {
      Label("Dismiss", systemImage: "xmark")
    }
  }
}

// A card's ⋯ menu: Recommend and Rate or review for its title, which show the
// member's choices and follow the title page's rules, their note for their
// agent, which reads it from past cards too, and sharing the title page. The
// link names the title alone, not where the member found it. Its button asks
// before a top 10 title's Recommend is withdrawn. Rendering it again replaces
// its open list, which loses a tap in progress, so it's equal while what it
// shows and acts on is, whatever else a read changes.
private struct CardMenu<Item: Recommendation>: View, Equatable {
  let model: ForYouModel
  let item: Item

  static func == (old: Self, new: Self) -> Bool {
    old.model === new.model && old.item.id == new.item.id && old.item.note == new.item.note
      && old.item.header == new.item.header
  }

  var body: some View {
    let header = item.header
    Menu {
      Group {
        TitleMenuItems(header: header) {
          Task { await model.toggleRecommend(item) }
        } openReview: {
          model.openReview(item)
        }
        Button {
          model.openNote(item)
        } label: {
          Label(item.note == nil ? "Add a note" : "Edit note", systemImage: "square.and.pencil")
        }
      }
      .disabled(model.isSaving)
      ShareButton(destination: .title(id: header.title.id), subject: header.title.name)
    } label: {
      MoreActionsLabel()
    }
    .menuStyle(.button)
    .buttonStyle(.plain)
    .accessibilityLabel("More actions, \(header.title.name)")
    .leavingConfirmation(
      model.titleActions,
      at: .recommend,
      asking: model.actsForTitle(of: item)
    )
  }
}

extension View {
  // Puts a card's menu in the row's upper trailing corner, its ⋯ level with the
  // title's name. It is over the row's link, not in it, so a tap on it never
  // opens the title.
  fileprivate func cardMenu(_ model: ForYouModel, for item: some Recommendation) -> some View {
    modifier(CardMenuCorner(menu: CardMenu(model: model, item: item)))
  }
}

private struct CardMenuCorner<Item: Recommendation>: ViewModifier {
  let menu: CardMenu<Item>
  // From the row's top to the middle of the name's first line.
  @ScaledMetric(relativeTo: .headline) private var nameMiddle: CGFloat = 15

  func body(content: Content) -> some View {
    content.overlay(alignment: .topTrailing) {
      menu
        .equatable()
        .alignmentGuide(.top) { [nameMiddle] in $0[VerticalAlignment.center] - nameMiddle }
    }
  }
}

// The dismissed and withdrawn ones, closed at first, each opening its title,
// with the same menu.
private struct PastSection: View {
  let find: FindModel
  let model: ForYouModel
  let list: ForYou

  var body: some View {
    let past = find.past(list)
    Section {
      Button {
        find.togglePast()
      } label: {
        HStack {
          Text("Past recommendations (\(list.pastCount))")
            .font(.headline)
            .foregroundStyle(Color.primary)
          Spacer()
          Image(systemName: past == .closed ? "chevron.down" : "chevron.up")
        }
        .contentShape(Rectangle())
      }
      if past == .loading {
        ProgressView("Loading")
          .frame(maxWidth: .infinity)
      }
    }
    if case .listed(let items, let more) = past {
      ForEach(items) { item in
        PastCard(model: model, item: item)
      }
      if more != .none {
        Section {
          Button("Show more") { find.showMorePast() }
            .disabled(more == .loading)
        }
      }
    }
  }
}

private struct PastCard: View {
  let model: ForYouModel
  let item: PastRecommendation

  var body: some View {
    Section {
      NavigationLink(value: item.destination) {
        TitleRow(
          title: item.title,
          viewing: nil,
          release: nil,
          matchingServiceIds: [],
          comingServices: [],
          mark: item.viewerStatus.map { "✓ \($0.label)" },
          nameInset: MoreActionsLabel.width
        ) {
          RecommendationLines(
            reason: item.reason,
            day: "\(item.state.label) \(RecommendationDay.text(item.endedAt))",
            note: item.note
          )
        }
      }
      .cardMenu(model, for: item)
      if let failure = model.failure(for: item) {
        WriteFailure(message: failure)
      }
      if let failure = model.reviewFailure(for: item) {
        WriteFailure(message: failure)
      }
    }
  }
}

// The agent's reason, the day, and the member's note, as plain text.
private struct RecommendationLines: View {
  let reason: String?
  let day: String
  let note: String?

  var body: some View {
    if let reason {
      Text(reason)
        .font(.subheadline)
    }
    Text(day)
      .font(.footnote)
      .foregroundStyle(.muted)
    if let note {
      Text("\(Text("Your note:").bold()) \(note)")
        .font(.subheadline)
    }
  }
}

private enum RecommendationDay {
  // Such as "Dec 21, 2026".
  static func text(_ date: Date) -> String {
    date.formatted(date: .abbreviated, time: .omitted)
  }
}

// The symbol beside the words, as outside a list, whose own label style gives
// the symbol a wide column that leaves a small button's words no room.
private struct CardLabelStyle: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 6) {
      configuration.icon
      configuration.title
    }
  }
}

// What the tab says until the first recommendation: what it is for, and the
// prompt that sets the member's agent up.
private struct ForYouSetup: View {
  let prompt: String
  @State private var copied = false
  @Environment(ShellModel.self) private var shell

  var body: some View {
    Section {
      EmptyListMessage(
        title: "Recommendations from your AI agent",
        message:
          "Your own AI agent can recommend movies and shows to you here, each with its reason. It learns what you like from you and from what you and your friends share in Screenr, and only you see what it recommends."
      )
    }
    Section {
      Text("To start, generate an API key in Settings and give your agent this prompt:")
      Button("Open Settings") {
        shell.router.sheet = .settings
      }
      Text(prompt)
        .font(.footnote.monospaced())
        .textSelection(.enabled)
        .accessibilityIdentifier("setup-prompt")
      Button {
        UIPasteboard.general.string = prompt
        copied = true
      } label: {
        Label("Copy prompt", systemImage: "doc.on.doc")
      }
      if copied {
        Text("Prompt copied.")
          .foregroundStyle(.muted)
      }
      Link(destination: APIKeyModel.recommendationsGuide) {
        Label("Read the guide", systemImage: "book")
      }
    }
  }
}
