import ScreenrKit
import SwiftUI

// What a post in Circle shows of its title's poster.
enum PostPoster {
  // A post without a title.
  case untitled
  // A title without a poster, or one whose poster didn't load.
  case missing(PosterPalette)
  // The colors, if another post of the title already gave them.
  case loading(PosterColors?)
  case loaded(PosterArt)

  var palette: PosterPalette {
    switch self {
    case .untitled: .green
    case .missing(let palette): palette
    case .loading(let colors): colors?.palette ?? .green
    case .loaded(let art): art.colors.palette
    }
  }

  var glow: CGImage? {
    switch self {
    case .untitled, .missing: nil
    case .loading(let colors): colors?.glow
    case .loaded(let art): art.colors.glow
    }
  }
}

// Fills its frame with a post's poster from its top, or for a title without
// one, with the title's first letter on a color that its ID picks.
struct PosterPicture: View {
  let poster: PostPoster
  let name: String

  var body: some View {
    Color.clear
      .overlay(alignment: .top) {
        switch poster {
        case .untitled, .loading: Color.clear
        case .missing(let palette): StandInPoster(name: name, palette: palette)
        case .loaded(let art):
          Image(decorative: art.image, scale: 1)
            .resizable()
            .scaledToFill()
            .transition(.opacity)
        }
      }
      .clipped()
      .contentShape(Rectangle())
  }
}

// The letter is drawn, not text, since it's decoration at one size.
private struct StandInPoster: View {
  let name: String
  let palette: PosterPalette

  var body: some View {
    // SwiftUI doesn't say which thread it draws on, and off the main one, a
    // closure on the main actor crashes the app.
    Canvas { @Sendable [name, palette] context, size in
      let letter = name.first { $0.isLetter || $0.isNumber } ?? name.first ?? " "
      let text = context.resolve(
        Text(String(letter).uppercased())
          .font(.system(size: min(size.width * 1.57, size.height * 1.05), weight: .black))
          .fontWidth(.compressed)
          .foregroundStyle(Color(palette.accent))
      )
      let bounds = text.measure(in: CGSize(width: CGFloat.infinity, height: .infinity))
      // Stands on the frame's bottom edge.
      let baseline = text.firstBaseline(in: bounds)
      context.draw(
        text,
        in: CGRect(
          x: (size.width - bounds.width) / 2,
          y: size.height - baseline,
          width: bounds.width,
          height: bounds.height
        )
      )
    }
    .background(Color(palette.block))
  }
}

extension View {
  // Fades a poster into its post's ground.
  func faded(_ fade: PosterFade) -> some View {
    mask {
      LinearGradient(
        stops: fade.stops.map { stop in
          Gradient.Stop(color: .black.opacity(stop.opacity), location: stop.location)
        },
        startPoint: .top,
        endPoint: .bottom
      )
    }
  }
}
