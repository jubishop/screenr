import ScreenrKit
import SwiftUI

// A title page's own poster. With a trailer, all of it is one button that
// opens the trailer beneath the heading or closes it, and its badge says
// which. Nothing loads from YouTube until then. Without one, it is only a
// picture.
struct TrailerPoster: View {
  let header: TitleHeader
  let trailer: Trailer?
  let player: TrailerPlayer
  @Environment(\.trailerLoading) private var loading
  @Environment(\.openURL) private var openURL
  @Environment(\.feedReveal) private var reveal

  var body: some View {
    if let trailer {
      let isOpen = player.page(for: trailer) != nil
      Button {
        if isOpen {
          player.close()
        } else {
          player.play(trailer, loading: loading, openURL: openURL)
          // Large text can put the player past the screen's end.
          reveal?.show(TrailerPlace())
        }
      } label: {
        poster
          .overlay(alignment: .bottomTrailing) {
            PosterBadge(symbol: isOpen ? "stop.fill" : "play.fill")
          }
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(isOpen ? "Close trailer" : "Play trailer")
    } else {
      poster
    }
  }

  private var poster: some View {
    PosterImage(path: header.title.posterPath, name: header.title.name, width: 110)
  }
}

// A white symbol on a dark circle, which keeps its contrast over any poster in
// both color schemes and grows with the poster.
private struct PosterBadge: View {
  let symbol: String
  @ScaledMetric private var size = 32.0

  var body: some View {
    Image(systemName: symbol)
      .font(.system(size: size * 0.4))
      .foregroundStyle(.white)
      .frame(width: size, height: size)
      .background(.black.opacity(0.8), in: .circle)
      .padding(size * 0.2)
  }
}
