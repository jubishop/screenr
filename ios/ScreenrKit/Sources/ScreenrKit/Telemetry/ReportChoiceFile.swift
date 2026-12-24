import AppTelemetry
import Foundation

// Keeps whether the app sends its problem reports from one launch to the next, for this iPhone rather
// than for the member, since the app reports before anyone signs in too. It is a file because, unlike
// UserDefaults, a file says when it can't be read, as before a restarted iPhone is first unlocked.
public struct ReportChoiceFile: Sendable {
  private let url: URL

  public init() {
    self.init(url: .applicationSupportDirectory.appending(path: "report-choice.json"))
  }

  init(url: URL) {
    self.url = url
  }

  // Reports are on until someone turns them off, and off while the app can't tell.
  func read() -> ReportChoice {
    do {
      return try JSONDecoder().decode(ReportChoice.self, from: Data(contentsOf: url))
    } catch CocoaError.fileReadNoSuchFile {
      return .on(since: nil)
    } catch {
      Log.telemetry.error("Could not read the problem reports choice", .error(error))
      return .off
    }
  }

  func write(_ choice: ReportChoice) throws {
    try FileManager.default.createDirectory(
      at: url.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    try JSONEncoder().encode(choice).write(to: url, options: .atomic)
  }
}
