import ScreenrKit
import SwiftUI

// Find a title, `/search`, at the root of the search-role tab. The search
// field is always at the top, and the keyboard comes up only when the member
// taps it. Below it are the My services filter, then search results, or
// Suggestions, Friends recommend, and For you. A link's search and tab arrive
// as the router's `findSearch`. The screen reads with the filters, so changing
// one reads it again. The search stays usable when the screen's read fails,
// and so do For you's sheets and trailer.
struct FindView: View {
  let model: ScreenModel
  let destination: Destination
  @Environment(\.screenrAPI) private var api

  var body: some View {
    FindScreen(
      screen: model,
      find: FindModel(api: api),
      forYou: ForYouModel(api: api) { await model.refresh() }
    )
  }
}

private struct FindScreen: View {
  let screen: ScreenModel
  @State private var find: FindModel
  @State private var forYou: ForYouModel
  @State private var searchPresented = false
  @FocusState private var searchFocused: Bool
  @Environment(ShellModel.self) private var shell

  init(screen: ScreenModel, find: FindModel, forYou: ForYouModel) {
    self.screen = screen
    _find = State(initialValue: find)
    _forYou = State(initialValue: forYou)
  }

  var body: some View {
    List {
      FindServicesSection(find: find, page: page)
      results
      ViewingAttribution()
    }
    .searchable(
      text: Binding(get: { find.query }, set: { find.edit($0) }),
      isPresented: $searchPresented,
      placement: .navigationBarDrawer(displayMode: .always),
      prompt: "Search movies and TV shows"
    )
    .searchFocused($searchFocused)
    .autocorrectionDisabled()
    .onSubmit(of: .search) { find.submit() }
    // Scrolling the lists or results puts the keyboard away; the search
    // stays.
    .scrollDismissesKeyboard(.immediately)
    // UIKit would bring the keyboard back on a return to a search.
    .onChange(of: shell.router.selectedTab) { searchFocused = false }
    .onChange(of: shell.router.findSearch, initial: true) { _, request in
      find.apply(request)
      // Closing the search would clear a link's text, so only a list does.
      if find.query.isEmpty { searchPresented = false }
      searchFocused = false
      // A link shows its search or list, not a trailer over it.
      forYou.trailer = nil
    }
    // Nor does a trailer cover the bell's sheet, which a tapped notification
    // can open.
    .onChange(of: shell.router.sheet) { _, sheet in
      if sheet != nil { forYou.trailer = nil }
    }
    .onChange(of: find.screenPath, initial: true) { _, path in
      screen.change(path: path)
    }
    .onChange(of: page?.savedServices, initial: true) { _, services in
      find.receive(services)
    }
    // A title page over this screen, or another app tab, ends a visit to For
    // you, and so does another list or a search.
    .onAppear { forYou.screenShows(true) }
    .onDisappear { forYou.screenShows(false) }
    .onChange(of: shell.isAppActive, initial: true) { _, isActive in
      forYou.appActivityChanged(isActive)
    }
    .onChange(of: find.showsForYou, initial: true) { _, shows in
      forYou.tabShows(shows)
    }
    .onChange(of: page?.forYou, initial: true) { _, list in
      forYou.receive(list)
    }
    .titleSheets(forYou.titleActions)
    .keyboardSafeSheet(item: $forYou.form) { form in
      RecommendationFormSheet(form: form, model: forYou)
    }
    .trailerCover($forYou.trailer)
    .alert(
      "Could not update Want to watch",
      isPresented: Binding(get: { saveFailure != nil }, set: { _ in find.dismissSaveFailure() }),
      presenting: saveFailure
    ) { _ in
      Button("OK", role: .cancel) { find.dismissSaveFailure() }
    } message: { failure in
      Text(failure)
    }
  }

  // The loaded Find a title screen, or nil while it loads or after a failed
  // read.
  private var page: SearchScreen? {
    guard case .search(let page)? = screen.screen?.content else { return nil }
    return page
  }

  private var saveFailure: String? {
    guard case .failed(let message) = find.saving else { return nil }
    return message
  }

  @ViewBuilder private var results: some View {
    switch find.search {
    case .none, .tooShort:
      if find.search == .tooShort {
        Section {
          Label(FindWording.tooShort, systemImage: "exclamationmark.circle")
        }
      }
      FindListsView(find: find, forYou: forYou, screen: screen, page: page)
    case .searching:
      Section {
        ProgressView("Searching…")
          .frame(maxWidth: .infinity)
      }
    case .failed(_, let message):
      Section {
        Label(message, systemImage: "exclamationmark.triangle")
      }
    case .found(_, let titles):
      FindResultsSection(find: find, titles: titles)
    }
  }
}
