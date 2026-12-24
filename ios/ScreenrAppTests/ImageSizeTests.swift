import SwiftUI
import Testing
import UIKit

@testable import Screenr

// Posters and profile photos grow by the text size's own factor, so to the
// same width on a 2x screen as on a 3x one. A scaled metric rounds to a whole
// pixel, so one of a small number would miss by many points. The host rounds
// a size up to its own screen's pixels, so these match to the point.
@MainActor
struct ImageSizeTests {
  @Test(arguments: DynamicTypeSize.allCases, [2.0, 3.0])
  func imagesGrowWithTheText(textSize: DynamicTypeSize, displayScale: CGFloat) {
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(textSize))
    let factor =
      UIFontMetrics(forTextStyle: .body).scaledValue(for: 1_000, compatibleWith: traits) / 1_000
    for width in [40.0, 110.0] {
      let poster = PosterImage(path: nil, name: "Night Crossing", width: width)
        .environment(\.displayScale, displayScale)
        .hostedSize(at: textSize)
      #expect(abs(poster.width - width * factor) < 1)
      #expect(abs(poster.height - width * factor * 1.5) < 1)
      let photo = Avatar(nil, size: width)
        .environment(\.displayScale, displayScale)
        .hostedSize(at: textSize)
      #expect(abs(photo.width - width * factor) < 1)
      #expect(photo.height == photo.width)
    }
  }
}

extension View {
  // The size the view takes at a text size, in the width offered.
  func hostedSize(at textSize: DynamicTypeSize, in width: CGFloat = 1_000) -> CGSize {
    UIHostingController(rootView: dynamicTypeSize(textSize))
      .sizeThatFits(in: CGSize(width: width, height: 10_000))
  }
}
