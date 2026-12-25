import Foundation
import XCTest

// What bin/simulator-relay does to this Simulator for a UI test, which cannot
// run `xcrun simctl` itself: it delivers pushes with `xcrun simctl push`, sets
// the text size with `xcrun simctl ui content_size`, and hides the software
// keyboard with `xcrun simctl spawn`. The scheme's test action starts it
// before the tests, in every run of them. iOS shows a push that `simctl` sends
// without running the notification extension, so its alert stays generic, and
// it reaches the app delegate as a real push does. A text size changes the
// Simulator's preferred text size, which an open app follows, as it follows a
// change in Settings. A test puts back the text size and the keyboard in its
// teardown; if its runner ends before that, the relay does.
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
    try change("textsize", to: size, by: "xcrun simctl ui content_size")
  }

  // Keeps the software keyboard hidden in SpringBoard and every app while
  // `hidden` is true, as iOS does for someone who types on a hardware
  // keyboard, which a Simulator has from its boot. Text fields still take
  // what `typeText` types.
  func setSoftwareKeyboardHidden(_ hidden: Bool) throws {
    try change("hidekeyboard", to: "\(hidden)", by: "xcrun simctl spawn")
  }

  // Asks for a setting's new value and returns the relay's answer. The relay
  // watches this process, the test's runner, to put back what it leaves.
  @discardableResult
  private func change(_ kind: String, to value: String, by command: String) throws -> String {
    let runner = ProcessInfo.processInfo.processIdentifier
    return try ask(Data("\(runner) \(value)".utf8), as: kind, answered: "set", by: command)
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
