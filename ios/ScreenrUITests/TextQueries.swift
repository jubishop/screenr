import UIKit
import XCTest

extension XCUIElement {
  // Checks that a text shows in full: it is as wide as its widest word, so none
  // breaks, and as tall as all its words are at its width, so no line limit
  // cuts it.
  @MainActor
  func expectWhole(
    _ style: UIFont.TextStyle,
    weight: UIFont.Weight = .regular,
    at textSize: UIContentSizeCategory,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let size =
      UIFont.preferredFont(
        forTextStyle: style,
        compatibleWith: UITraitCollection(preferredContentSizeCategory: textSize)
      )
      .pointSize
    let font = UIFont.systemFont(ofSize: size, weight: weight)
    let label = label
    let frame = frame
    // The accessibility frame rounds, so each check allows it a point.
    for word in label.split(separator: " ") {
      let width = NSAttributedString(string: String(word), attributes: [.font: font]).size().width
      XCTAssertGreaterThan(frame.width, width - 1, label, file: file, line: line)
    }
    let words = NSAttributedString(string: label, attributes: [.font: font])
      .boundingRect(
        with: CGSize(width: frame.width + 1, height: .greatestFiniteMagnitude),
        options: .usesLineFragmentOrigin,
        context: nil
      )
    XCTAssertGreaterThan(frame.height, words.height * 0.95, label, file: file, line: line)
  }
}
