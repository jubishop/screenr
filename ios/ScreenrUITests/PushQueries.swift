import Foundation
import XCTest

extension XCUIApplication {
  // Springboard, which shows the banners of pushes and their actions.
  static let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  // The banner of the push that just arrived.
  static var pushBanner: XCUIElement {
    springboard.descendants(matching: .any)["NotificationShortLookView"].firstMatch
  }

  // The Allow button of iOS's notification permission prompt.
  private static var allowButton: XCUIElement {
    springboard.alerts
      .matching(NSPredicate(format: "label CONTAINS %@", "Would Like to Send You Notifications"))
      .buttons["Allow"]
  }

  // How long iOS gets to show its prompt. Only a hang takes this long: on a
  // Simulator that just started, the prompt has taken 3 minutes. No test waits
  // it out twice, so with `awaitPermission(log:)`, which takes up to 5 minutes,
  // each stays under the 15 minutes that bin/check-ios lets the tests go
  // without output.
  private static let promptTimeout: TimeInterval = 480

  // The notification prompt a test asked for and didn't answer. iOS still
  // shows it once it can, whatever became of the app that asked, and it then
  // covers every app until something answers it.
  private enum LatePrompt {
    case none
    case expected
    // It didn't come in a second wait either, so no test waits for it again.
    case overdue
  }

  @MainActor private static var latePrompt = LatePrompt.none

  // Waits until iOS reports the notification permission to the app, which
  // `launch(with:)` just launched with iOS's own push side. The report takes a
  // second, or 22 on a Simulator that just started. iOS's notification service
  // can hang, and then no launch gets an answer, so after a minute this
  // restarts the service, keeps its log with the test, and launches the app
  // again, before the test has done anything a new launch would undo.
  @MainActor
  func awaitPermission(log: RequestLog) {
    // `allowNotifications(log:)` fails a test after an overdue prompt.
    guard Self.latePrompt == .none, !log.reportsPermission(within: 60) else { return }
    do {
      guard try log.loggedLines().contains(RequestLog.permissionRequest) else {
        XCTFail("Screenr Dev never asked iOS for the notification permission")
        return
      }
      let serviceLog = XCTAttachment(string: try SimulatorRelay().restartNotifications())
      serviceLog.name = "Notification service log"
      serviceLog.lifetime = .keepAlways
      XCTContext.runActivity(named: "Restarted iOS's notification service, which hung") {
        $0.add(serviceLog)
      }
    } catch {
      XCTFail("iOS didn't report the notification permission in time: \(error)")
      return
    }
    launch()
    XCTAssertTrue(
      log.reportsPermission(within: 120),
      "iOS didn't report the notification permission, even once its service restarted"
    )
  }

  // Lets Screenr Dev, launched with `FixtureLaunch(push: .system)`, show
  // notifications: opens the bell and answers iOS's prompt with Allow. iOS
  // asks once, so on a Simulator that already allows them, as after an earlier
  // test, this does nothing. `log` is the launch's request log, which says
  // what iOS reports.
  @MainActor
  func allowNotifications(log: RequestLog) throws {
    guard Self.latePrompt == .none else {
      XCTFail("iOS never showed the notification permission prompt an earlier test asked for")
      return
    }
    switch try log.loggedLines().last(where: RequestLog.isPermissionReport) {
    case "PUSH allowed": return
    case "PUSH undecided": break
    default:
      XCTFail("This Simulator doesn't allow Screenr Dev's notifications, so iOS won't ask")
      return
    }
    buttons["bell"].tap()
    // The sheet asks iOS, so the prompt comes even if this test fails first.
    Self.latePrompt = .expected
    let sheet = navigationBars["Notifications"]
    XCTAssertTrue(sheet.waitForExistence(timeout: 10))
    guard Self.answerPrompt(within: Self.promptTimeout) else {
      XCTFail("iOS didn't show the notification permission prompt in time")
      return
    }
    Self.latePrompt = .none
    buttons["Close"].tap()
    XCTAssertTrue(sheet.waitForNonExistence(timeout: 10))
  }

  // Answers the notification prompt an earlier test asked for and didn't
  // answer, so it can't cover this test's app. Call it before each launch.
  @MainActor
  static func answerLatePrompt() {
    switch latePrompt {
    case .none: break
    case .expected: latePrompt = answerPrompt(within: promptTimeout) ? .none : .overdue
    case .overdue: if answerPrompt(within: 0) { latePrompt = .none }
    }
  }

  // Whether the notification prompt came in time and Allow answered it. iOS
  // ignores a tap while the prompt fades in, so one that stays is tapped again.
  @MainActor
  private static func answerPrompt(within timeout: TimeInterval) -> Bool {
    guard allowButton.waitForExistence(timeout: timeout) else { return false }
    for _ in 1...3 where allowButton.exists {
      allowButton.tap()
      if allowButton.waitForNonExistence(timeout: 10) { break }
    }
    let answered = !allowButton.exists
    XCTAssertTrue(answered, "The notification permission prompt stayed after a tap on Allow")
    return answered
  }
}

extension RequestLog {
  // The line the app logs as it asks iOS for the notification permission.
  fileprivate static let permissionRequest = "PUSH asking"

  // Whether a line is iOS's answer, such as `PUSH undecided`.
  @Sendable
  fileprivate static func isPermissionReport(_ line: String) -> Bool {
    line.hasPrefix("PUSH ") && line != permissionRequest
  }

  fileprivate func reportsPermission(within timeout: TimeInterval) -> Bool {
    XCTWaiter().wait(for: [logged(where: Self.isPermissionReport)], timeout: timeout) == .completed
  }
}
