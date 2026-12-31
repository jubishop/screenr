import Foundation
import XCTest

// What bin/simulator-relay does to this Simulator for a UI test, which cannot
// run `xcrun simctl` itself: it delivers pushes with `xcrun simctl push`, sets
// the text size with `xcrun simctl ui content_size`, and restarts iOS's
// notification and sharing services with `launchctl` there. The scheme's test
// action starts it before the tests, in every run of them. iOS shows a push
// that `simctl` sends without running the notification extension, so its
// alert stays generic, and it reaches the app delegate as a real push does. A
// text size changes the Simulator's preferred text size, which an open app
// follows, as it follows a change in Settings. A test puts back the text size
// in its teardown; if its runner ends before that, the relay does.
struct SimulatorRelay {
  // Where the checkout's relay looks for requests.
  private static let directory = URL(filePath: #filePath)
    .deletingLastPathComponent()  // ScreenrUITests
    .deletingLastPathComponent()  // ios
    .deletingLastPathComponent()  // The checkout
    .appending(path: ".build/xcode/simulator-relay", directoryHint: .isDirectory)

  private let folder: URL

  init() throws {
    // Each test asks in the folder named for the Simulator it runs on, which
    // is a clone of the destination's when tests run in parallel.
    let device = try XCTUnwrap(
      ProcessInfo.processInfo.environment["SIMULATOR_UDID"],
      "The test runner names no Simulator in SIMULATOR_UDID."
    )
    folder = Self.directory.appending(path: device, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  // Sends the push the server's tests recorded as `push/<name>`, such as
  // `friend-request`, and returns once the relay has delivered it.
  func push(_ name: String) throws {
    let recorded = FixtureLaunch.directory.appending(path: "push/\(name).json")
    let fixture = try JSONSerialization.jsonObject(with: try Data(contentsOf: recorded))
    let payload = try XCTUnwrap((fixture as? [String: Any])?["payload"])
    try ask(
      JSONSerialization.data(withJSONObject: payload),
      as: "json",
      answered: "sent",
      by: "xcrun simctl push"
    )
  }

  // Sets the Simulator's text size to one `xcrun simctl ui content_size`
  // names, such as "accessibility-extra-extra-extra-large" or "large", and
  // returns the size it replaced once the relay has set it and simctl
  // reports the new size.
  @discardableResult
  func setTextSize(_ size: String) throws -> String {
    // The relay watches this process, the test's runner, to put back the size
    // it leaves.
    let runner = ProcessInfo.processInfo.processIdentifier
    return try ask(
      Data("\(runner) \(size)".utf8),
      as: "textsize",
      answered: "set",
      by: "xcrun simctl ui content_size"
    )
  }

  // Restarts iOS's notification service, and returns its log and Screenr Dev's
  // requests to it from the 5 minutes before, which may show why it hung.
  func restartNotifications() throws -> String {
    try ask(Data(), as: "notifications", answered: "restarted", by: "launchctl kickstart")
  }

  // Restarts iOS's sharing service, and returns once it has the list of
  // installed share extensions, so the share sheet offers Screenr Dev. When an
  // app is installed while the service works out which apps take each kind of
  // item, the service can leave it out for links until it restarts; see the
  // toolchain notes in ios/README.md. So a test that looks for Screenr Dev in
  // the share sheet calls this first, but only once it has launched the app,
  // since a launch installs the app when nothing has yet.
  func restartSharing() throws {
    try ask(Data(), as: "sharing", answered: "restarted", by: "launchctl kickstart")
  }

  // Writes a request with the `kind` extension and returns the relay's
  // answer, the file with the `answered` extension, or throws why `command`
  // failed, from the file with `failed`. The relay gives a push 60 seconds
  // and any other `simctl` call 20, so it ends each request within 100.
  @discardableResult
  private func ask(
    _ body: Data,
    as kind: String,
    answered: String,
    by command: String
  ) throws -> String {
    let request = UUID().uuidString
    let draft = folder.appending(path: "\(request).\(kind).part")
    try body.write(to: draft)
    // The relay reads only whole requests, which end in the kind's extension.
    try FileManager.default.moveItem(at: draft, to: folder.appending(path: "\(request).\(kind)"))
    let done = folder.appending(path: "\(request).\(answered)")
    let failed = folder.appending(path: "\(request).failed")
    let answer = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        FileManager.default.fileExists(atPath: done.path())
          || FileManager.default.fileExists(atPath: failed.path())
      },
      object: nil
    )
    guard XCTWaiter().wait(for: [answer], timeout: 120) == .completed else {
      throw Failure(
        description:
          "bin/simulator-relay, which the scheme's test action starts, ran no \(command) "
          + "within 120 seconds; see .build/xcode/simulator-relay.log"
      )
    }
    if FileManager.default.fileExists(atPath: failed.path()) {
      let output = try String(contentsOf: failed, encoding: .utf8)
      throw Failure(description: "\(command) failed: \(output)")
    }
    return try String(contentsOf: done, encoding: .utf8)
  }

  struct Failure: Error, CustomStringConvertible {
    let description: String
  }
}
