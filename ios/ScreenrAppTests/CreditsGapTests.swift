import CoreGraphics
import Testing

@testable import Screenr

// The gap between the people in a title page's cast and crew row, at every
// screen width. `CreditsTests` checks the row itself.
struct CreditsGapTests {
  // A photo's width and the people's columns at the default text size,
  // xxLarge, and the largest.
  private static let rows: [(photo: CGFloat, columns: [CGFloat])] = [
    (68, [76, 88, 76, 76, 91, 76, 104, 76, 76, 76, 76]),
    (80, [90, 90, 90, 112, 90, 134, 90, 90, 90, 90]),
    (192, [214, 214, 268, 214, 214, 214]),
  ]

  // On a screen from 320 points wide, an iPhone's with Display Zoom, to an
  // iPad Pro's 516, its edge shows from a quarter to three quarters of
  // someone's photo, whatever the columns' widths.
  @Test(arguments: rows)
  func cutsAPhotoAtTheScreensEdge(photo: CGFloat, columns: [CGFloat]) throws {
    for screen in stride(from: CGFloat(320), through: 516, by: 1) {
      let gap = CreditsGap.width(between: columns, photo: photo, shown: screen - 32, margin: 16)
      #expect(gap >= CreditsGap.least, "\(screen)")
      var start: CGFloat = 16
      var shown: CGFloat = 0
      for column in columns {
        let photoStart = start + (column - photo) / 2
        if photoStart < screen { shown = min(screen - photoStart, photo) / photo }
        start += column + gap
      }
      #expect(shown > 0.249 && shown < 0.751, "\(shown) of a photo at \(screen)")
    }
  }

  // People who all fit keep the least gap, as does nobody.
  @Test func keepsTheLeastGapWhereEveryoneFits() {
    #expect(
      CreditsGap.width(between: [76, 76, 76], photo: 68, shown: 370, margin: 16)
        == CreditsGap.least
    )
    #expect(CreditsGap.width(between: [], photo: 68, shown: 370, margin: 16) == CreditsGap.least)
  }
}
