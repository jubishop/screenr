import AppTelemetry
import Foundation
import Observation

// The switch for the reports the app sends by itself: crashes, hangs, errors, logs, and traces.
// Feedback goes either way.
@MainActor
@Observable
public final class ProblemReportsModel {
  // Why the last change won't outlast this launch.
  public private(set) var failure: String?
  private var choice: ReportChoice

  @ObservationIgnored private let file: ReportChoiceFile
  @ObservationIgnored private let telemetry: Telemetry

  // `telemetry` started with the choice in `file`.
  public init(file: ReportChoiceFile, telemetry: Telemetry) {
    choice = telemetry.startingChoice
    self.file = file
    self.telemetry = telemetry
  }

  public var isOn: Bool {
    get { choice != .off }
    set {
      guard newValue != isOn else { return }
      change(to: newValue ? .on(since: .now) : .off)
    }
  }

  // The choice takes effect even when it can't be saved, and then lasts for this launch.
  private func change(to choice: ReportChoice) {
    let saving = Result { try file.write(choice) }
    self.choice = choice
    telemetry.setReportChoice(choice)
    switch saving {
    case .success: failure = nil
    case .failure(let error):
      Log.telemetry.error("Could not save the problem reports choice", .error(error))
      failure =
        "Your choice could not be saved, so it lasts only until Screenr closes. Check that there is free space, then try again."
    }
  }
}
