import Foundation
import Testing

import enum AppTelemetry.ReportChoice

@testable import ScreenrKit

// Settings' switch for problem reports and the file that keeps the choice, in Screenr Dev, which
// never starts Sentry.
@MainActor
struct ProblemReportsModelTests {
  private let directory = TemporaryDirectory()

  // The switch as a launch finds it.
  private func launch(_ file: ReportChoiceFile) -> ProblemReportsModel {
    let telemetry = Telemetry(
      variant: .dev,
      version: "1.0",
      build: "7",
      gitCommit: "0123abc",
      router: LogRouter(),
      sessionRoll: 0,
      reportChoice: file.read()
    )
    return ProblemReportsModel(file: file, telemetry: telemetry)
  }

  @Test func staysAsSomeoneLeftIt() throws {
    defer { directory.remove() }
    let file = ReportChoiceFile(url: directory.url.appending(path: "report-choice.json"))
    #expect(file.read() == .on(since: nil))

    let first = launch(file)
    #expect(first.isOn)
    first.isOn = false
    #expect(!first.isOn)
    #expect(file.read() == .off)

    let second = launch(file)
    #expect(!second.isOn)
    let before = Date.now
    second.isOn = true
    #expect(second.failure == nil)
    guard case .on(let since) = file.read() else {
      Issue.record("Reports stayed off")
      return
    }
    #expect(try #require(since) >= before)
    #expect(launch(file).isOn)
  }

  // The app can't tell what someone chose, so it sends nothing.
  @Test func isOffWhileTheChoiceCannotBeRead() throws {
    defer { directory.remove() }
    try FileManager.default.createDirectory(at: directory.url, withIntermediateDirectories: true)

    #expect(ReportChoiceFile(url: directory.url).read() == .off)
  }

  @Test func saysWhenTheChoiceCannotBeSaved() throws {
    defer { directory.remove() }
    let folder = directory.url.appending(path: "folder")
    let model = launch(ReportChoiceFile(url: folder.appending(path: "report-choice.json")))
    // A file where the choice's folder belongs.
    try FileManager.default.createDirectory(at: directory.url, withIntermediateDirectories: true)
    try Data().write(to: folder)

    model.isOn = false

    #expect(!model.isOn)
    #expect(model.failure?.hasPrefix("Your choice could not be saved") == true)

    try FileManager.default.removeItem(at: folder)
    model.isOn = true

    #expect(model.isOn)
    #expect(model.failure == nil)
  }
}
