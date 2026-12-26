import Foundation
import XCTest

extension XCUIApplication {
  // The button that chooses a list below Find a title's search field, by its
  // name with its count, such as "For you (3)".
  func findList(_ name: String) -> XCUIElement { switches[name] }

  // Audits the list scrolled to its end. Scrolling puts the keyboard away,
  // since the audit cannot read the list through it, and at the end, rows
  // that grow with Dynamic Type stay on screen for the audit to measure. It
  // swipes until the list's last row stops moving, since one swipe leaves a
  // long list somewhere in its middle, at a place that varies from run to
  // run, and at some of those places the iOS 27 Simulator's contrast check
  // never finishes. At the end, every run audits the same layout.
  func performFindAudit(file: StaticString = #fileID, line: UInt = #line) throws {
    let list = collectionViews.firstMatch
    var end: (String, CGRect)?
    for _ in 0..<10 {
      swipeUp()
      guard let row = list.buttons.allElementsBoundByIndex.last else { break }
      let place = (row.label, row.frame)
      if let end, end == place { break }
      end = place
    }
    XCTAssertTrue(keyboards.firstMatch.waitForNonExistence(timeout: 10))
    try performShellAudit(file: file, line: line)
  }
}

extension XCUIElement {
  // Whether a toggle, such as the chosen list's button, is on.
  var isOn: Bool { value as? String == "1" }
}

extension RequestLog {
  // Fulfilled once the app has sent a request, such as
  // `GET /api/screenr/search?q=night` or `POST /api/screenr/activity`, with
  // or without marks after it.
  func sent(_ request: String) -> XCTestExpectation {
    XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          return try String(contentsOf: file, encoding: .utf8)
            .split(separator: "\n")
            .contains { $0 == request || $0.hasPrefix(request + " ") }
        } catch {
          return false
        }
      },
      object: nil
    )
  }
}
