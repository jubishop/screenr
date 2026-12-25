import UIKit
import XCTest

// Checks the equal tiles that a title page's actions and a profile's lists
// share: one row where every label fits its tile, as at the default text size,
// and otherwise full-width rows. Whether they fit larger text depends on the
// window's width too, so this measures the labels. An audit's clipped-text
// check covers the labels themselves. It also reports each label of a row that
// the app measured but didn't show, without an element, so this returns how
// many such misreports to pass over.
@MainActor
@discardableResult
func expectTiles(
  _ tiles: [XCUIElement],
  textSize: String?,
  _ context: String,
  file: StaticString = #filePath,
  line: UInt = #line
) -> Int {
  let category = textSize.map { UIContentSizeCategory(rawValue: $0) } ?? .large
  let font = UIFont.preferredFont(
    forTextStyle: .caption1,
    compatibleWith: UITraitCollection(preferredContentSizeCategory: category)
  )
  // The layout rounds each label's width up to a pixel.
  let scale = max(UITraitCollection.current.displayScale, 1)
  let labels = tiles.map { tile in
    let label = tile.staticTexts.firstMatch.label as NSString
    return (label.size(withAttributes: [.font: font]).width * scale).rounded(.up) / scale
  }
  // The tiles span the line in either arrangement. In a row, 6 points
  // separate them, and each keeps 4 on either side of its label.
  let span = tiles.map(\.frame).reduce(CGRect.null) { $0.union($1) }.width
  let column = (span - 6 * CGFloat(tiles.count - 1)) / CGFloat(tiles.count)
  if (labels.max() ?? 0) + 8 <= column {
    expectTileRow(tiles, context, file: file, line: line)
    return 0
  }
  XCTAssertNotNil(textSize, "The row doesn't fit", file: file, line: line)
  expectTileStack(tiles, context, file: file, line: line)
  return tiles.count
}

@MainActor
private func expectTileRow(
  _ tiles: [XCUIElement],
  _ context: String,
  file: StaticString = #filePath,
  line: UInt = #line
) {
  let frames = tiles.map(\.frame)
  for (left, right) in zip(frames, frames.dropFirst()) {
    XCTAssertEqual(left.minY, right.minY, accuracy: 1, context, file: file, line: line)
    XCTAssertEqual(left.width, right.width, accuracy: 1, context, file: file, line: line)
    XCTAssertEqual(left.height, right.height, accuracy: 1, context, file: file, line: line)
    XCTAssertGreaterThan(right.minX, left.maxX, context, file: file, line: line)
  }
  // Each icon sits in the middle, above the label. The label's own element
  // spans the whole tile, so the icon's place shows the arrangement.
  for tile in tiles {
    let icon = tile.images.firstMatch.frame
    XCTAssertEqual(icon.midX, tile.frame.midX, accuracy: 1, context, file: file, line: line)
    XCTAssertLessThan(icon.maxY, tile.frame.midY + 4, context, file: file, line: line)
  }
}

@MainActor
private func expectTileStack(
  _ tiles: [XCUIElement],
  _ context: String,
  file: StaticString = #filePath,
  line: UInt = #line
) {
  let frames = tiles.map(\.frame)
  for (upper, lower) in zip(frames, frames.dropFirst()) {
    XCTAssertEqual(upper.minX, lower.minX, accuracy: 1, context, file: file, line: line)
    XCTAssertEqual(upper.width, lower.width, accuracy: 1, context, file: file, line: line)
    XCTAssertGreaterThan(lower.minY, upper.maxY, context, file: file, line: line)
  }
  // Each icon sits before the label, level with it.
  for tile in tiles {
    let icon = tile.images.firstMatch.frame
    XCTAssertEqual(icon.midY, tile.frame.midY, accuracy: 4, context, file: file, line: line)
    XCTAssertLessThan(icon.maxX, tile.frame.midX, context, file: file, line: line)
  }
}
