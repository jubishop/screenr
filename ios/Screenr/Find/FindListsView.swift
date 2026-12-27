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
      FindListTiles(list: $find.list, newCount: page?.forYou.newCount ?? 0)
    }
    // The row reaches the screen's edges, since the list rounds its corners
    // like a card's, which would cut into the outer tiles'.
    .listSectionMargins(.horizontal, 0)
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

// The lists as equal tiles, the open one solid, with how many recommendations
// are new. "Friends" is short for Friends recommend, which doesn't fit a tile.
private struct FindListTiles: View {
  @Binding var list: FindList
  let newCount: Int

  var body: some View {
    ActionTiles {
      ForEach(FindList.allCases, id: \.self) { choice in
        // Tapping the open one again keeps it open.
        Toggle(isOn: Binding(get: { list == choice }, set: { if $0 { list = choice } })) {
          Label(name(choice), systemImage: icon(choice))
        }
        .toggleStyle(.button)
        .buttonStyle(.tile(current: list == choice))
      }
    }
    // The row's default insets are as wide as the margins of the list's cards,
    // so they line the tiles up with the cards.
    .listRowInsets(.vertical, 0)
    .listRowBackground(Color.clear)
    .listRowSeparator(.hidden)
  }

  private func name(_ choice: FindList) -> String {
    switch choice {
    case .suggestions: "Suggestions"
    case .friendsRecommend: "Friends"
    case .forYou: newCount > 0 ? "For you (\(newCount))" : "For you"
    }
  }

  private func icon(_ choice: FindList) -> String {
    switch choice {
    case .suggestions: "lightbulb"
    case .friendsRecommend: "hand.thumbsup"
    case .forYou: "sparkles"
    }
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
