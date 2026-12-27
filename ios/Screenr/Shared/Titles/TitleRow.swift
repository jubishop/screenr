import ScreenrKit
import SwiftUI

// One title in a list, such as search results, Friends recommend, or Watch
// together: its poster, name, kind and year, any mark on its place in the
// list, what the person whose page lists it did on it, release status, and
// where it streams, which In theaters lists and people's pages leave out with
// a nil `viewing`. As on the web at phone widths, the overview waits for the
// title page. At accessibility sizes the text moves beneath the poster, which
// would otherwise leave it a few letters per line. Put it in a
// `NavigationLink(value: Destination.title(id:))` to open the title.
struct TitleRow<Extra: View>: View {
  let title: Title
  let viewing: TitleViewing?
  let release: TitleRelease?
  // The saved services that offer the title or that it is coming to, which
  // the server sent: the viewer's, or either person's on Watch together.
  let matchingServiceIds: [String]
  // The services an upcoming show is coming to, which the server sent.
  let comingServices: [ComingService]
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
  var poster = TitleRowPoster.shown
  // Lines after the title's own, such as who recommends it.
  @ViewBuilder var extra: () -> Extra
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    TitleRowLayout {
      if poster == .shown {
        PosterImage(path: title.posterPath, name: title.name, width: TitleRowPoster.width)
      }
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
        TitleStatusLine(release: release)
        if let viewing {
          ViewingLinesView(
            viewing: viewing,
            matchingServiceIds: matchingServiceIds,
            comingServices: comingServices
          )
        }
        extra()
      }
    }
    .padding(.vertical, 4)
  }
}

enum TitleRowPoster {
  case shown
  // Left out, for a control that shows the poster beside the row in a
  // `TitleRowLayout`, such as a For you card's trailer button.
  case apart

  static let width: CGFloat = 56
}

// A row's poster beside its text, or above it at accessibility sizes.
struct TitleRowLayout<Content: View>: View {
  @ViewBuilder let content: () -> Content
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
    layout(content)
  }
}

extension TitleRow where Extra == EmptyView {
  init(
    title: Title,
    viewing: TitleViewing?,
    release: TitleRelease?,
    matchingServiceIds: [String],
    comingServices: [ComingService],
    mark: String? = nil,
    role: String? = nil
  ) {
    self.init(
      title: title,
      viewing: viewing,
      release: release,
      matchingServiceIds: matchingServiceIds,
      comingServices: comingServices,
      mark: mark,
      role: role
    ) {
      EmptyView()
    }
  }
}
