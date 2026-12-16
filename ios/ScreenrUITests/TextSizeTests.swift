import Foundation
import XCTest

// Changes of the Simulator's preferred text size while Screenr is open, as a
// member changes it in Settings, which bin/check-ios makes through
// `SimulatorRelay`. Run outside the check, these tests skip.
final class TextSizeTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // A composer's field grows with larger text and returns to its height once
  // the text shrinks again, rather than keeping the larger text's lines, so
  // the mention list and Post beneath it go back to where they were.
  @MainActor
  func testAComposersFieldReturnsToItsHeightWhenTheTextShrinks() throws {
    let relay = try SimulatorRelay()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch())
    XCTAssertTrue(app.entry(FeedFixture.benRecommend).waitForExistence(timeout: 10))
    app.buttons["Start a conversation"].tap()
    let field = app.composerField("Your post")
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    // One line at the starting size, which wraps at the largest.
    field.typeText("Movie night with @")
    let cam = app.buttons["mention-cam"]
    XCTAssertTrue(cam.waitForExistence(timeout: 10))
    let height = field.frame.height
    let row = cam.frame

    let size = try relay.setTextSize("accessibility-extra-extra-extra-large")
    addTeardownBlock { try relay.setTextSize(size) }
    wait(for: [frames(of: field, cam) { field, _ in field.height > height + 20 }], timeout: 10)

    try relay.setTextSize(size)
    let restored = frames(of: field, cam) { field, cam in
      abs(field.height - height) < 1 && abs(cam.minY - row.minY) < 1
    }
    let result = XCTWaiter.wait(for: [restored], timeout: 10)
    XCTAssertEqual(
      result,
      .completed,
      "The field is \(field.frame.height) points tall, not \(height), and Cam's row is at "
        + "\(cam.frame.minY), not \(row.minY)"
    )
    // The field keeps its focus, and the keyboard stays up.
    XCTAssertTrue(app.keyboards.firstMatch.exists)
  }

  // Fulfilled once the frames of `field` and `row` meet `condition`.
  @MainActor
  private func frames(
    of field: XCUIElement,
    _ row: XCUIElement,
    _ condition: @escaping @MainActor (CGRect, CGRect) -> Bool
  ) -> XCTestExpectation {
    XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        MainActor.assumeIsolated {
          field.exists && row.exists && condition(field.frame, row.frame)
        }
      },
      object: nil
    )
  }
}
