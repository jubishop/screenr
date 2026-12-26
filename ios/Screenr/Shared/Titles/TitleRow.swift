import ScreenrKit
import SwiftUI

// One title in a list, such as search results, Friends recommend, or Watch
// together: its poster, name, kind and year, any mark on its place in the
// list, what the person whose page lists it did on it, release status and
// TMDB user score, and where it streams, which In theaters lists and people's
// pages leave out with a nil `viewing`. As on the web at phone
// widths, the overview waits for the title page. At accessibility sizes the
// text moves beneath the poster, which would otherwise leave it a few letters
// per line. Put it in a `NavigationLink(value: Destination.title(id:))` to
// open the title.
struct TitleRow<Extra: View>: View {
  let title: Title
  let viewing: TitleViewing?
  let release: TitleRelease?
  let score: TMDBScore?
  // The saved services that offer the title or that it is coming to, which
  // the server sent.
  let matchingServiceIds: [String]
  // The services an upcoming show is coming to, which the server sent.
  let comingServices: [ComingService]
  // Whose saved services `matchingServiceIds` are.
  var savedBy = SavedServicesOwner.viewer
  // A note on the title's place in the list, such as Caught up on a Watching
  // page.
  var mark: String?
  // What a person did on the title, on their page, such as "Director, as Mr.
  // Skip".
  var role: String?
  // The room the name leaves at its trailing edge for a control over the row,
  // such as a For you card's menu. At accessibility sizes the control is
  // beside the poster instead.
  var nameInset: CGFloat = 0
  // Lines after the title's own, such as who recommends it.
  @ViewBuilder var extra: () -> Extra
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
    layout {
      PosterImage(path: title.posterPath, name: title.name, width: 56)
      VStack(alignment: .leading, spacing: 4) {
        Text(title.name)
          .font(.headline)
          .padding(.trailing, size.isAccessibilitySize ? 0 : nameInset)
        Text(title.kindAndYear)
          .font(.subheadline)
          .foregroundStyle(.muted)
        if let mark {
          Text(mark)
            .font(.subheadline.weight(.semibold))
        }
        if let role {
          Text(role)
            .font(.subheadline)
            .foregroundStyle(.muted)
        }
        TitleStatusLine(release: release, score: score)
        if let viewing {
          ViewingLinesView(
            viewing: viewing,
            matchingServiceIds: matchingServiceIds,
            comingServices: comingServices,
            savedBy: savedBy
          )
        }
        extra()
      }
    }
    .padding(.vertical, 4)
  }
}

extension TitleRow where Extra == EmptyView {
  init(
    title: Title,
    viewing: TitleViewing?,
    release: TitleRelease?,
    score: TMDBScore?,
    matchingServiceIds: [String],
    comingServices: [ComingService],
    savedBy: SavedServicesOwner = .viewer,
    mark: String? = nil,
    role: String? = nil
  ) {
    self.init(
      title: title,
      viewing: viewing,
      release: release,
      score: score,
      matchingServiceIds: matchingServiceIds,
      comingServices: comingServices,
      savedBy: savedBy,
      mark: mark,
      role: role
    ) {
      EmptyView()
    }
  }
}
