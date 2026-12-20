import ScreenrKit
import SwiftUI

// A profile's Want to watch page At home, Watching, or Recommends: the owner
// and the introduction, with any controls the page adds, such as Want to
// watch's At home and In theaters switch, then My services, the All, Movies,
// and TV filter with the count, a prompt to save streaming services, and
// every title both filters keep, in the server's order, or why none shows.
struct ProfileTitleList<Controls: View>: View {
  let page: ProfileListPage
  // The signed-in member's user ID.
  let viewer: String
  // The screen the list is on, which an empty Want to watch page's In
  // theaters replaces.
  let destination: Destination
  @Binding var filters: ProfileListFilters
  @ViewBuilder var controls: () -> Controls
  @Environment(ShellModel.self) private var shell

  var body: some View {
    let titles = page.titles(filters)
    List {
      Section {
        Participants(people: [page.owner])
        Text(page.introduction(viewer: viewer))
        controls()
      }
      MyServicesSection(filter: $filters.services, countsFreeServices: page.countsFreeServices) {
        if let notice = page.unknownViewingNotice(filters) {
          Text(notice)
            .font(.footnote)
        }
      }
      Section {
        TitleKindPicker(filter: $filters.kind)
        Text(page.count(filters))
          .foregroundStyle(.muted)
        if !page.viewerHasServices {
          Button(ProfileListPage.servicesPrompt) {
            shell.router.sheet = .settings
          }
        }
      }
      if !titles.isEmpty {
        Section {
          ForEach(titles) { title in
            NavigationLink(value: ProfileListPage.destination(of: title)) {
              TitleRow(
                title: title.title,
                viewing: title.viewing,
                release: title.release,
                score: title.tmdbScore,
                matchingServiceIds: title.matchingServiceIds,
                comingServices: title.comingServices,
                mark: title.mark
              )
            }
          }
        }
      }
      if let empty = page.empty(filters, viewer: viewer) {
        EmptyListSection(
          title: empty.title,
          message: empty.message,
          action: empty.action,
          destination: destination
        )
      }
      if !titles.isEmpty {
        ViewingAttribution()
      }
    }
  }
}
