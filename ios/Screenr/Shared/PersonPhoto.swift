import ScreenrKit
import SwiftUI

// The round TMDB photo of someone in a title's cast and crew, or their initial
// while it loads or without one. Photos are portraits, with the face above the
// middle.
struct PersonPhoto: View {
  let path: String?
  let name: String
  let width: CGFloat
  @Environment(\.imageSource) private var images

  var body: some View {
    TMDBImage(
      request: images.person(path),
      name: name,
      size: CGSize(width: width, height: width),
      outline: Circle(),
      focus: 0.2
    )
  }
}
