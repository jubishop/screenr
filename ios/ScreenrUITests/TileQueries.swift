import XCTest

// Checks of the equal tiles that a title page's actions and a profile's lists
// share: one row where every label fits its tile, and otherwise full-width
// rows. An audit's clipped-text check covers the labels themselves.
@MainActor
func expectTileRow(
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

// An iPad's wider window can fit the row at every text size, so this checks
// nothing there.
@MainActor
func expectTileStack(
  _ tiles: [XCUIElement],
  _ context: String,
  file: StaticString = #filePath,
  line: UInt = #line
) {
  guard !XCUIApplication.isIPadSimulator else { return }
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
