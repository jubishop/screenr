import SwiftUI

// A poster in a row that scrolls sideways, such as a profile's top 10 or a
// person's Known for row, over the title's name. Any rank is on a dark badge,
// which keeps its contrast over any poster in both color schemes.
struct NamedPoster: View {
  // The poster's width at the default text size.
  static let width = 84.0

  let path: String?
  let name: String
  var rank: Int?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      PosterImage(path: path, name: name, width: Self.width)
        .overlay(alignment: .topLeading) {
          if let rank {
            Text("#\(rank)")
              .font(.caption.bold())
              .foregroundStyle(.white)
              .padding(.horizontal, 6)
              .padding(.vertical, 2)
              .background(.black.opacity(0.8), in: .capsule)
              .padding(4)
          }
        }
      PosterName(name: name)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

struct PosterName: View {
  let name: String

  var body: some View {
    Text(name)
      .font(.footnote)
      .fixedSize(horizontal: false, vertical: true)
  }
}
