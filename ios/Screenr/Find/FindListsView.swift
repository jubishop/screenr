import ScreenrKit
import SwiftUI

// Suggestions, Friends recommend, and For you, while no search shows: a choice
// between them, and the chosen list from the screen's read, or its loading or
// failure.
struct FindListsView: View {
  @Bindable var find: FindModel
  let forYou: ForYouModel
  let screen: ScreenModel
  let page: SearchScreen?

  var body: some View {
    Section {
      FindListTabs(list: $find.list, newCount: page?.forYou.newCount ?? 0)
    }
    switch screen.phase {
    case .loading:
      Section {
        ProgressView("Loading")
          .frame(maxWidth: .infinity)
      }
    case .failed(let error):
      Section {
        Label(error.readExplanation, systemImage: "exclamationmark.triangle")
        Button("Try again") {
          Task { await screen.refresh() }
        }
      }
    case .loaded:
      if let page {
        switch find.list {
        case .suggestions: SuggestionsView(find: find, page: page)
        case .friendsRecommend: FriendsRecommendView(find: find, page: page, screen: screen)
        case .forYou: ForYouView(find: find, model: forYou, list: page.forYou)
        }
      } else {
        Section {
          Label("This page needs a newer version of Screenr.", systemImage: "arrow.down.app")
        }
      }
    }
  }
}

// The lists by name, with how many recommendations are new. A segmented
// control cuts these names short on a phone, so they are buttons that fit one
// line at the default text size, even on the narrowest iPhone, and wrap as it
// grows.
private struct FindListTabs: View {
  @Binding var list: FindList
  let newCount: Int

  var body: some View {
    FlowLayout(spacing: 4) {
      ForEach(FindList.allCases, id: \.self) { tab in
        // Tapping the chosen one again keeps it chosen.
        Toggle(isOn: Binding(get: { list == tab }, set: { if $0 { list = tab } })) {
          Text(name(tab))
        }
        .toggleStyle(.button)
        .buttonStyle(FindListTabStyle(chosen: list == tab))
      }
    }
    .listRowInsets(EdgeInsets())
    .listRowBackground(Color.clear)
  }

  private func name(_ tab: FindList) -> String {
    switch tab {
    case .suggestions: "Suggestions"
    case .friendsRecommend: "Friends recommend"
    case .forYou: newCount > 0 ? "For you (\(newCount))" : "For you"
    }
  }
}

// Filled with the accent color while its list is chosen, with a hit area at
// least 44 points tall. One line makes a capsule, and the corners stay clear
// of a name that large text wraps, which a capsule's would cut into.
private struct FindListTabStyle: ButtonStyle {
  let chosen: Bool

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.footnote.weight(.semibold))
      .foregroundStyle(chosen ? Color.onAccent : Color.primary)
      .padding(.horizontal, 8)
      .padding(.vertical, 6)
      .background {
        RoundedRectangle(cornerRadius: 26)
          .fill(chosen ? Color.accentColor : Color(uiColor: .secondarySystemFill))
      }
      .frame(minHeight: 44)
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.6 : 1)
  }
}

// Titles from the viewer's circle, each with why it is suggested.
private struct SuggestionsView: View {
  let find: FindModel
  let page: SearchScreen

  var body: some View {
    switch find.suggestions(page) {
    case .nothingYet:
      Section {
        EmptyListMessage(
          title: "No suggestions yet.",
          message: "Search for a title. New choices from your circle will appear here."
        )
      }
    case .listed(let suggestions, let emptyMessage):
      Section {
        ListHeader("From your circle")
        ForEach(suggestions) { suggestion in
          NavigationLink(value: suggestion.destination) {
            SuggestionRow(suggestion: suggestion)
          }
        }
        if let emptyMessage {
          Text(emptyMessage)
        }
      }
    }
  }
}

private struct SuggestionRow: View {
  let suggestion: TitleSuggestion

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      PosterImage(path: suggestion.title.posterPath, name: suggestion.title.name, width: 56)
      VStack(alignment: .leading, spacing: 4) {
        Text(suggestion.title.name)
          .font(.headline)
        TitleStatusLine(release: suggestion.release, score: suggestion.tmdbScore)
        ViewingLinesView(
          viewing: suggestion.viewing,
          matchingServiceIds: suggestion.matchingServiceIds,
          comingServices: suggestion.comingServices
        )
        ForEach(suggestion.reasons, id: \.self) { reason in
          Text(reason)
            .font(.subheadline)
        }
      }
    }
    .padding(.vertical, 4)
  }
}
