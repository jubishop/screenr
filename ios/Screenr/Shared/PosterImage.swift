import ScreenrKit
import SwiftUI

// A title's TMDB poster in its 2:3 frame, or the title's initial while it
// loads or without one.
struct PosterImage: View {
  let path: String?
  let name: String
  // The width itself, since a scaled metric rounds to a whole pixel, which
  // would make a scaled 1 a coarse factor.
  @ScaledMetric private var width: CGFloat
  @Environment(\.imageSource) private var images

  init(path: String?, name: String, width: CGFloat = 72) {
    self.path = path
    self.name = name
    _width = ScaledMetric(wrappedValue: width)
  }

  var body: some View {
    TMDBImage(
      request: images.poster(path),
      name: name,
      size: CGSize(width: width, height: width * 1.5),
      outline: RoundedRectangle(cornerRadius: 8)
    )
  }
}
