import SwiftUI

// The "screenr" wordmark and its dot, on screens before sign-in and, smaller,
// in the Circle tab's navigation bar.
struct Wordmark: View {
  var font: Font = .system(.largeTitle, weight: .heavy)
  // The dot in place of the brand's, over Circle's dark bar, or nil elsewhere.
  var circleDot: Color?

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 4) {
      Text(verbatim: "screenr")
        .font(font)
        .foregroundStyle(circleDot == nil ? AnyShapeStyle(.tint) : AnyShapeStyle(.white))
      Image(systemName: "circle.fill")
        .font(.caption2)
        .foregroundStyle(circleDot ?? .brandDot)
    }
  }
}
