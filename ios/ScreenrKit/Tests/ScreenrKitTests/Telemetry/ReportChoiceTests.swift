import Foundation
import Sentry
import Testing

import enum AppTelemetry.ReportChoice

@testable import ScreenrKit

// What goes once someone turns problem reports off, read from what the real SDK sends. It shares the
// SDK with Telemetry's other tests, so it runs among them.
extension TelemetryTests {
  @MainActor struct ReportChoiceTests {
    private enum Failure: Error { case unexpected }

    private nonisolated static let reports: Set<String> = ["event", "log", "transaction"]

    private let capture = SentryEnvelopeCapture()
    private let router = LogRouter()

    // A Release build's launch, in a session whose API calls are traced.
    private func launch(
      _ choice: ReportChoice,
      beforeSentryStarts: () -> Void = {}
    ) -> Telemetry {
      let telemetry = Telemetry(
        variant: .release,
        version: "1.0",
        build: "7",
        gitCommit: "0123abc",
        router: router,
        sessionRoll: 0,
        reportChoice: choice,
        configure: capture.configure
      )
      beforeSentryStarts()
      telemetry.startSentry()
      return telemetry
    }

    // An error, and a failed API call, which adds a breadcrumb, a log line, and a trace.
    private func report(to telemetry: Telemetry) {
      telemetry.requestFinished(
        APIRequestRecord(
          method: "GET",
          route: "/api/screenr/screen?path=/",
          requestID: "3f2a9c",
          status: 503,
          duration: .milliseconds(120),
          error: nil,
          trigger: .demand
        )
      )
      telemetry.capture(Failure.unexpected, requestID: "3f2a9c")
    }

    private func sendFeedback(to telemetry: Telemetry) throws {
      try #require(telemetry.feedback)
        .send(Feedback(message: "Posters load slowly", screenshots: [], logs: []))
    }

    private func types() throws -> Set<String> { Set(try capture.items().map(\.type)) }

    private func waitForFeedback() async throws -> [String: Any] {
      let feedback = try await capture.items(ofType: "feedback", count: 1).only
      return try #require(feedback).json
    }

    // An earlier launch, without a connection, that leaves its reports and feedback on the phone.
    private func leaveAnEarlierRun() throws {
      capture.setOffline(true)
      let telemetry = launch(.on(since: nil))
      report(to: telemetry)
      try sendFeedback(to: telemetry)
      #expect(try capture.items().isEmpty)
      SentrySDK.close()
      capture.setOffline(false)
    }

    // The control for the next test: with reports on, all of it goes.
    @Test func sendsWhatAnEarlierRunLeftWhileOn() async throws {
      defer { capture.close() }
      try leaveAnEarlierRun()

      _ = launch(.on(since: nil))

      _ = try await capture.items { items in
        Self.reports.union(["feedback"]).isSubset(of: items.map(\.type))
      }
    }

    @Test func dropsTheReportsAnEarlierRunLeftWhileOff() async throws {
      defer { capture.close() }
      try leaveAnEarlierRun()

      _ = launch(.off)

      _ = try await waitForFeedback()
      #expect(try types() == ["feedback"])
    }

    @Test func sendsOnlyFeedbackWhileOff() async throws {
      defer { capture.close() }
      let telemetry = launch(.off) { Log(.app, router: router).fault("Broken early") }
      telemetry.signIn(userID: "user-7f3a")

      report(to: telemetry)
      Log(.app, router: router).fault("Broken")
      try sendFeedback(to: telemetry)

      let feedback = try await waitForFeedback()
      let contexts = feedback["contexts"] as? [String: Any]
      let message = (contexts?["feedback"] as? [String: Any])?["message"] as? String
      #expect(message == "Posters load slowly")
      #expect(feedback["user"] as? [String: String] == ["id": "user-7f3a"])
      #expect(feedback["breadcrumbs"] == nil)
      #expect(try types() == ["feedback"])
    }

    // The switch, in a launch that starts without a connection and has one again by the time someone
    // turns reports off, when Sentry would send what waits.
    @Test func theSwitchAppliesAtOnce() async throws {
      let directory = TemporaryDirectory()
      defer {
        capture.close()
        directory.remove()
      }
      capture.setOffline(true)
      let telemetry = launch(.on(since: nil))
      telemetry.signIn(userID: "user-7f3a")
      let model = ProblemReportsModel(
        file: ReportChoiceFile(url: directory.url.appending(path: "report-choice.json")),
        telemetry: telemetry
      )
      report(to: telemetry)
      try sendFeedback(to: telemetry)
      #expect(try capture.items().isEmpty)
      capture.setOffline(false)

      model.isOn = false
      report(to: telemetry)

      _ = try await waitForFeedback()
      #expect(try types() == ["feedback"])

      model.isOn = true
      report(to: telemetry)

      _ = try await capture.items { items in Self.reports.isSubset(of: items.map(\.type)) }
      let event = try #require(try capture.items(ofType: "event").only)
      #expect(try event.json["user"] as? [String: String] == ["id": "user-7f3a"])
    }
  }
}
