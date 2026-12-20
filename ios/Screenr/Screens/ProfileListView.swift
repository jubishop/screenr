import ScreenrKit
import SwiftUI

// A profile's Watching page, `/people/<username>/watching`, or its
// Recommends page, `/people/<username>/recommends`: every one of the owner's
// Watching titles and Caught up shows, or their Recommends, newest first,
// with the My services filter. Each opens its title page, where the viewer
// changes their own choices. The viewer's own pages and accepted friends'
// pages load; the server answers others with "Watching not found." or
// "Recommends not found."
struct ProfileListView: View {
  let model: ScreenModel
  let destination: Destination
  // Kept outside the screen's content, so they outlive a failed read.
  @State private var filters = ProfileListFilters()

  var body: some View {
    ScreenContent(model: model) { screen in
      if let page = ProfileListPage(screen.content) {
        ProfileTitleList(
          page: page,
          viewer: screen.user.userId,
          destination: destination,
          filters: $filters
        ) {
          EmptyView()
        }
      }
    }
  }
}
