import ScreenrKit
import SwiftUI

// A title's poster beside its details, name, and the viewer's status, or above
// them at the accessibility sizes and wherever a word of the name or status
// would break beside it, as on a narrow screen.
struct TitleHeading: View {
  let header: TitleHeader
  let contentRating: String?
  let trailer: Trailer?
  let player: TrailerPlayer
  let model: TitlePageModel
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HeadingLayout(stacks: typeSize.isAccessibilitySize) {
      TrailerPoster(header: header, trailer: trailer, player: player)
      VStack(alignment: .leading, spacing: 4) {
        DetailsLine(details: header.details, rating: contentRating)
        Text(header.title.name)
          .font(.title2.bold())
        WatchStatusButton(header: header, model: model, look: .page) { model.sheet = .status }
          .disabled(model.write == .saving)
      }
      // The name and status with each word on a line of its own, so as wide
      // as the widest.
      VStack {
        Text(header.title.name.wordPerLine)
          .font(.title2.bold())
        FeedActionLabel(kind: .filled) {
          WatchStatusLabel(name: header.statusShortName.wordPerLine, symbol: header.statusSymbol)
        }
      }
      .hidden()
    }
  }
}

// The kind and year, then the US content rating, if any, in a thin outline of
// the line's own color and size, as on the web: "Movie · 2024 · PG-13". The
// rating moves beneath when the line is too narrow for it.
private struct DetailsLine: View {
  let details: String
  let rating: String?
  @ScaledMetric(relativeTo: .subheadline) private var inset = 4.0

  var body: some View {
    FlowLayout(spacing: 4, lineSpacing: 2) {
      Text(rating == nil ? details : "\(details) ·")
      if let rating {
        Text(rating)
          .padding(.horizontal, inset)
          .overlay {
            RoundedRectangle(cornerRadius: 4).strokeBorder(lineWidth: 1)
          }
      }
    }
    .font(.subheadline.weight(.semibold))
    .foregroundStyle(.muted)
  }
}
