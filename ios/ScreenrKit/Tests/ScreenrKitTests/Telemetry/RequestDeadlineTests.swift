import Foundation
import Sentry
import Testing

@testable import ScreenrKit

// What a call that gets no answer leaves in the log and Sentry: a failure when the app gave up on
// it at its deadline, and a cancelled call when the member left its screen first. It shares the SDK
// with Telemetry's other tests, so it runs among them.
extension TelemetryTests {
  @MainActor @Suite(.timeLimit(.hang)) struct RequestDeadlineTests {
    enum Caller: CaseIterable {
      case liveRead
      case find
      case share
    }

    private enum Failure: Error { case unexpected }

    private struct Recorded: Equatable {
      let requestID: String?
      let status: String?
    }

    private let capture = SentryEnvelopeCapture()
    private let sink = CapturingSink()
    private let clock = TestClock()
    private let transport = RecordingTransport([.hang, .hang])
    private let telemetry: Telemetry
    private let client: ScreenrClient

    // A Release build's launch, in a session whose API calls are traced, whose server never
    // answers.
    init() throws {
      let router = LogRouter()
      router.add(sink)
      telemetry = Telemetry(
        variant: .release,
        version: "1.0",
        build: "7",
        gitCommit: "0123abc",
        router: router,
        sessionRoll: 0,
        configure: capture.configure
      )
      telemetry.startSentry()
      client = ScreenrClient(
        serverURL: try #require(URL(string: "http://localhost:3000")),
        clientHeader: "ios/1.0/7",
        session: try SessionStore(keychain: InMemoryKeychain(token: "signed-token")),
        transport: transport,
        observer: telemetry
      )
    }

    private var requestIDs: [String] {
      transport.requests.compactMap { $0.value(forHTTPHeaderField: "Screenr-Request-Id") }
    }

    private var lines: [LogEntry] { sink.entries.filter { $0.category == .api } }

    private func values(_ field: String) -> [LogField.Value?] {
      lines.map { line in line.fields.first { $0.name == field }?.value }
    }

    // The level of each call's breadcrumb, oldest first, from an error captured after them.
    private func breadcrumbs() async throws -> [Recorded] {
      telemetry.capture(Failure.unexpected, requestID: "after")
      let event = try #require(try await capture.items(ofType: "event", count: 1).only)
      let crumbs = try #require(try event.json["breadcrumbs"] as? [[String: Any]])
      return crumbs.filter { $0["category"] as? String == "http" }
        .map { crumb in
          Recorded(
            requestID: (crumb["data"] as? [String: Any])?["request_id"] as? String,
            status: crumb["level"] as? String
          )
        }
    }

    // The status of each call's span, once `count` have arrived, in the order the calls were sent.
    private func spans(_ count: Int) async throws -> [Recorded] {
      let spans = try await capture.items(ofType: "transaction", count: count)
        .map { item in
          let json = try item.json
          let trace = (json["contexts"] as? [String: Any])?["trace"] as? [String: Any]
          return Recorded(
            requestID: (json["tags"] as? [String: String])?["request_id"],
            status: trace?["status"] as? String
          )
        }
      let order = requestIDs
      return order.flatMap { requestID in spans.filter { $0.requestID == requestID } }
    }

    // Has `caller` send a request, and waits until it gives up.
    private func reachDeadline(of caller: Caller) async throws {
      switch caller {
      case .liveRead:
        let model = ScreenModel(path: "/", api: client, clock: clock)
        model.appeared(appActive: true)
        try await clock.waitForSleep(until: LiveReadTiming.deadline)
        clock.advance(by: LiveReadTiming.deadline)
        try await clock.waitForSleep(until: LiveReadTiming.deadline + LiveReadTiming.interval)
        model.disappeared()
      case .find:
        let model = FindModel(api: client, clock: clock)
        model.edit("night")
        model.submit()
        let search = try #require(model.searchTask)
        try await clock.waitForSleep(until: FindTiming.deadline)
        clock.advance(by: FindTiming.deadline)
        await finish(search)
      case .share:
        let model = ShareModel(api: client, clock: clock)
        let resolving = Task {
          await model.resolve(SharedContent(url: "https://www.imdb.com/title/tt0000101/", text: ""))
        }
        defer { resolving.cancel() }
        try await clock.waitForSleep(until: ShareTiming.deadline)
        clock.advance(by: ShareTiming.deadline)
        await finish(resolving)
      }
    }

    @Test(arguments: Caller.allCases)
    func recordsACallPastItsDeadlineAsTimedOut(caller: Caller) async throws {
      defer { capture.close() }

      try await reachDeadline(of: caller)

      let requestID = try #require(requestIDs.only)
      #expect(lines.map(\.level) == [.warning])
      #expect(values("request_id") == [.string(requestID)])
      #expect(values("outcome") == [.string("failed")])
      #expect(values("error") == [.string("timedOut")])
      #expect(try await breadcrumbs() == [Recorded(requestID: requestID, status: "error")])
      #expect(try await spans(1) == [Recorded(requestID: requestID, status: "unavailable")])
    }

    // The poll after a read that timed out is still waiting when the member leaves the screen.
    @Test func recordsAReadWhoseScreenWentAwayAsCancelled() async throws {
      defer { capture.close() }
      let model = ScreenModel(path: "/", api: client, clock: clock)
      model.appeared(appActive: true)
      try await clock.waitForSleep(until: .seconds(10))
      clock.advance(by: .seconds(10))
      try await clock.waitForSleep(until: .seconds(13))
      clock.advance(by: .seconds(3))
      try await clock.waitForSleep(until: .seconds(23))
      let polling = try #require(model.pollTask)

      model.disappeared()
      await finish(polling)

      let sent = requestIDs
      #expect(sent.count == 2)
      #expect(lines.map(\.level) == [.warning, .info])
      #expect(values("request_id") == sent.map(LogField.Value.string))
      #expect(values("outcome") == [.string("failed"), .string("cancelled")])
      #expect(values("error") == [.string("timedOut"), nil])
      #expect(
        try await breadcrumbs()
          == zip(sent, ["error", "info"]).map(Recorded.init)
      )
      #expect(
        try await spans(2)
          == zip(sent, ["unavailable", "cancelled"]).map(Recorded.init)
      )
    }
  }
}
