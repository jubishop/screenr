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
// member's status and answers. A swipe offers Dismiss too, which acts at once
// either way.
private struct WaitingCard: View {
  let model: ForYouModel
  let item: WaitingRecommendation

  var body: some View {
    let header = TitleHeader(item)
    let name = header.title.name
    Section {
      NavigationLink(value: item.destination) {
        TitleRow(
          title: header.title,
          viewing: item.title.viewing,
          release: item.title.release,
          score: item.title.tmdbScore,
          matchingServiceIds: item.title.matchingServiceIds,
          comingServices: item.title.comingServices,
          mark: model.isMarkedNew(item) ? "New" : nil
        ) {
          RecommendationLines(
            reason: item.reason,
            day: "Added \(RecommendationDay.text(item.createdAt))",
            note: item.note
          )
        }
      }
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
          NoteButton(name: name, note: item.note) { model.openNote(item) }
          DismissButton(model: model, item: item)
            .buttonStyle(.feedAction)
            .accessibilityLabel("Dismiss, \(name)")
        }
        WriteFailure(message: model.failure(for: item))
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

// The dismissed and withdrawn ones, closed at first, each opening its title,
// with a note the member can still change.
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
          score: nil,
          matchingServiceIds: [],
          comingServices: [],
          mark: item.viewerStatus.map { "✓ \($0.label)" }
        ) {
          RecommendationLines(
            reason: item.reason,
            day: "\(item.state.label) \(RecommendationDay.text(item.endedAt))",
            note: item.note
          )
        }
      }
      NoteButton(name: item.title.name, note: item.note) { model.openNote(item) }
        .labelStyle(CardLabelStyle())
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

private struct NoteButton: View {
  let name: String
  let note: String?
  let open: () -> Void

  var body: some View {
    let label = note == nil ? "Add a note" : "Edit note"
    Button(action: open) {
      Label(label, systemImage: "square.and.pencil")
    }
    .buttonStyle(.feedAction)
    .accessibilityLabel("\(label), \(name)")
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
