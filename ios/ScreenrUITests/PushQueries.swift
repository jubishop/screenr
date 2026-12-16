import Foundation
import XCTest

extension XCUIApplication {
  // Springboard, which shows the banners of pushes and their actions.
  static let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  // The banner of the push that just arrived.
  static var pushBanner: XCUIElement {
    springboard.descendants(matching: .any)["NotificationShortLookView"].firstMatch
  }

  // Whether iOS may still ask for the notification permission in this run.
  private enum PermissionPrompt {
    case possible
    case settled
  }

  @MainActor private static var permissionPrompt = PermissionPrompt.possible

  // Answers iOS's notification permission prompt with Allow. iOS asks once,
  // when a member first opens the bell. On a new Simulator under load, the
  // prompt can take over half a minute to come up, so the sheet stays open
  // until it does. Later calls in the run never wait. A Simulator where
  // Screenr Dev allowed notifications before this run shows no prompt, so
  // the run's first call there waits out the limit.
  @MainActor
  func allowNotifications() {
    buttons["bell"].tap()
    let sheet = navigationBars["Notifications"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 10))
    if Self.permissionPrompt == .possible {
      let allow = Self.springboard.alerts.buttons["Allow"]
      if allow.waitForExistence(timeout: 120) {
        allow.tap()
        XCTAssertTrue(allow.waitForNonExistence(timeout: 10))
      }
      Self.permissionPrompt = .settled
    }
    buttons["Close"].tap()
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 10))
  }
}
