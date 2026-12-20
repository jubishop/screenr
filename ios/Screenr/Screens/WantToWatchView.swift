import ScreenrKit
import SwiftUI

// A profile's Want to watch page, `/people/<username>/want-to-watch`. At
// home lists every one of the owner's Want to watch titles but the movies
// only in theaters, newest first, with the My services filter. In theaters,
// `?mode=theaters`, lists the owner's movies in US theaters now. Each opens
// its title page, where the viewer changes their own choices. The viewer's
// own page and accepted friends' pages load; the server answers others with
// "Want to watch not found."
struct WantToWatchView: View {
  let model: ScreenModel
  let destination: Destination
  // Kept outside the screen's content, so they outlive a failed read.
  @State private var filters = ProfileListFilters()

  var body: some View {
    ScreenContent(model: model) { screen in
      if case .wantToWatch = screen.content, let page = ProfileListPage(screen.content) {
        ProfileTitleList(
          page: page,
          viewer: screen.user.userId,
          destination: destination,
          filters: $filters
        ) {
          ListModePicker(destination: destination)
        }
      } else if case .wantToWatchInTheaters(let page) = screen.content {
        InTheatersList(
          people: [page.owner],
          introduction: page.introduction(viewer: screen.user.userId),
          sections: page.sections(viewer: screen.user.userId),
          destination: destination,
          open: WantToWatchInTheatersScreen.destination(of:)
        )
      }
    }
  }
}
