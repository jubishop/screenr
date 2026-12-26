import CoreGraphics
import Testing

@testable import Screenr

// The gap between the columns of a row that scrolls sideways, such as a title
// page's cast and crew or a person's Known for row, at every screen width.
// `CreditsTests` and `FilmographyTests` check the rows themselves.
struct SidewaysGapTests {
  // A picture's width, its place in its column, and the columns, at the
  // default text size, xxLarge, and for photos the largest. The largest
  // posters leave a 320-point screen no gap that cuts a second one by a
  // quarter.
  private static let rows: [(picture: CGFloat, place: PicturePlace, columns: [CGFloat])] = [
    // A cast and crew row's photos.
    (68, .middle, [76, 88, 76, 76, 91, 76, 104, 76, 76, 76, 76]),
    (80, .middle, [90, 90, 90, 112, 90, 134, 90, 90, 90, 90]),
    (192, .middle, [214, 214, 268, 214, 214, 214]),
    // A Known for row's posters.
    (84, .leading, [84, 84, 84, 97, 84, 84, 84, 84]),
    (99, .leading, [99, 99, 126, 99, 99, 99, 99, 99]),
  ]

  // On a screen from 320 points wide, an iPhone's with Display Zoom, to an
  // iPad Pro's 516, its edge shows from a quarter to three quarters of
  // some picture, whatever the columns' widths.
  @Test(arguments: rows)
  func cutsAPictureAtTheScreensEdge(
    picture: CGFloat,
    place: PicturePlace,
    columns: [CGFloat]
  ) throws {
    for screen in stride(from: CGFloat(320), through: 516, by: 1) {
      let gap = SidewaysGap.width(
        between: columns,
        picture: picture,
        place: place,
        shown: screen - 32,
        margin: 16
      )
      #expect(gap >= SidewaysGap.least, "\(screen)")
      var start: CGFloat = 16
      var shown: CGFloat = 0
      for column in columns {
        let pictureStart = start + place.inset(of: picture, in: column)
        if pictureStart < screen { shown = min(screen - pictureStart, picture) / picture }
        start += column + gap
      }
      #expect(shown > 0.249 && shown < 0.751, "\(shown) of a picture at \(screen)")
    }
  }

  // Items that all fit keep the least gap, as do none.
  @Test func keepsTheLeastGapWhereEveryItemFits() {
    for columns in [[76, 76, 76], []] as [[CGFloat]] {
      let gap = SidewaysGap.width(
        between: columns,
        picture: 68,
        place: .middle,
        shown: 370,
        margin: 16
      )
      #expect(gap == SidewaysGap.least)
    }
  }
}
