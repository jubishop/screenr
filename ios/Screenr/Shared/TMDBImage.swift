import SwiftUI

// A TMDB image that fills its frame, or the initial of the title or person it
// shows while it loads or without one. Their name sits beside it or labels the
// link around it. It is hidden from accessibility, so the initial never joins
// that label, which UI tests find the link by, though UI tests and audits still
// find the initial inside the link.
struct TMDBImage<Outline: Shape>: View {
  // What fills the frame.
  private enum Shown {
    case initial
    case image
  }

  let request: URLRequest?
  let name: String
  let size: CGSize
  let outline: Outline
  // Where the frame sits on an image taller than it, from 0 at the image's top
  // to 1 at its bottom.
  var focus: CGFloat = 0.5
  @State private var shown = Shown.initial

  var body: some View {
    AsyncImage(request: request) { phase in
      // AsyncImage hosts its content apart, so it is hidden here too.
      if case .success(let image) = phase {
        image.resizable().scaledToFill()
          .alignmentGuide(.top) { ($0.height - size.height) * focus }
          .frame(width: size.width, height: size.height, alignment: .top)
          .accessibilityHidden(true)
          .onAppear { shown = .image }
          .onDisappear { shown = .initial }
      }
    }
    .frame(width: size.width, height: size.height)
    // The initial sits outside AsyncImage, whose hosted content can escape
    // the hiding below. It shows only while no image does, so it never sits
    // beneath one, where an audit would measure the image as its background.
    .background {
      if shown == .initial {
        Text(String(name.prefix(1)))
          .font(.title2.weight(.semibold))
          .foregroundStyle(.primary)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(Color(uiColor: .secondarySystemFill))
      }
    }
    .clipShape(outline)
    .accessibilityHidden(true)
  }
}
