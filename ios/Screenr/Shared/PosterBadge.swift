import SwiftUI

// What tapping a poster does, in its lower corner: a white symbol on a dark
// circle, which keeps its contrast over any poster in both color schemes and
// grows with the poster.
struct PosterBadge: View {
  let symbol: String
  @ScaledMetric private var size: CGFloat

  init(symbol: String, size: CGFloat = 32) {
    self.symbol = symbol
    _size = ScaledMetric(wrappedValue: size)
  }

  var body: some View {
    Image(systemName: symbol)
      .font(.system(size: size * 0.4))
      .foregroundStyle(.white)
      .frame(width: size, height: size)
      .background(.black.opacity(0.8), in: .circle)
      .padding(size * 0.2)
  }
}
