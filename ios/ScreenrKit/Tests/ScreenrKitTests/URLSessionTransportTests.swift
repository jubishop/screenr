import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

// The network transport asks iOS to keep the app running while a write is in
// flight, so leaving the app does not cut it off after the server applied it.
// Reads repeat when the app returns, so they ask for nothing. A request waits
// for an answer as long as the transport's limit, or its sender's deadline when
// that is longer.
@Suite(.timeLimit(.hang))
struct URLSessionTransportTests {
  private let host = "\(UUID().uuidString.lowercased()).invalid"

  private func request(_ method: String) throws -> URLRequest {
    var request = URLRequest(url: try #require(URL(string: "https://\(host)/api/screenr/comment")))
    request.httpMethod = method
    return request
  }

  @Test func keepsTheProcessRunningUntilAWriteAnswers() async throws {
    let activity = RecordingActivity()
    let transport = URLSessionTransport(
      configuration: AnsweringURLProtocol.configuration(host: host, events: activity),
      activity: activity
    )
    defer { AnsweringURLProtocol.forget(host) }

    let (_, response) = try await transport.send(try request("POST"))

    #expect(response.statusCode == 200)
    #expect(activity.events == [.began, .sent, .ended])
  }

  @Test func keepsTheProcessRunningUntilAFailedWriteEnds() async throws {
    let activity = RecordingActivity()
    let transport = URLSessionTransport(
      configuration: AnsweringURLProtocol.configuration(
        host: host,
        events: activity,
        answer: .failure
      ),
      activity: activity
    )
    defer { AnsweringURLProtocol.forget(host) }

    await #expect(throws: URLError.self) { try await transport.send(try request("POST")) }

    #expect(activity.events == [.began, .sent, .ended])
  }

  @Test func asksNothingForARead() async throws {
    let activity = RecordingActivity()
    let transport = URLSessionTransport(
      configuration: AnsweringURLProtocol.configuration(host: host, events: activity),
      activity: activity
    )
    defer { AnsweringURLProtocol.forget(host) }

    _ = try await transport.send(try request("GET"))

    #expect(activity.events == [.sent])
  }

  // The request with a deadline goes out first, so it has waited past the
  // transport's limit once two requests without one have reached it in turn.
  @MainActor
  @Test func waitsForADeadlineLongerThanItsLimit() async throws {
    let activity = RecordingActivity()
    let configuration = AnsweringURLProtocol.configuration(
      host: host,
      events: activity,
      answer: .never
    )
    configuration.timeoutIntervalForRequest = 0.2
    configuration.timeoutIntervalForResource = 0.2
    defer { AnsweringURLProtocol.forget(host) }
    let client = ScreenrClient(
      serverURL: try #require(URL(string: "https://\(host)")),
      clientHeader: "ios/1.0/7",
      session: try SessionStore(keychain: InMemoryKeychain(token: "signed-token")),
      transport: URLSessionTransport(configuration: configuration, activity: activity)
    )

    let waiting = Task {
      await client.send(.screen(path: "/"), within: TestWaits.hang, clock: ContinuousClock())
    }
    defer { waiting.cancel() }
    for _ in 1...2 {
      let error = await #expect(throws: APIError.self) {
        try await client.send(.screen(path: "/"))
      }
      #expect(error?.kind == .timedOut)
    }
    waiting.cancel()

    let error = await #expect(throws: APIError.self) { try await waiting.value.get() }
    #expect(error?.kind == .cancelled)
  }
}

// iOS's background time, as a record of when the transport began and ended
// it, beside the requests that reached the network meanwhile.
final class RecordingActivity: BackgroundActivity {
  enum Event: Hashable, Sendable {
    case began
    case sent
    case ended
  }

  private let recorded = Mutex<[Event]>([])

  var events: [Event] { recorded.withLock { $0 } }

  func record(_ event: Event) {
    recorded.withLock { $0.append(event) }
  }

  func keepRunning<Value>(
    _ reason: String,
    during work: () async throws -> Value
  ) async rethrows -> Value {
    record(.began)
    defer { record(.ended) }
    return try await work()
  }
}

// Answers every request to its host in process, or leaves it waiting, noting
// each one as it reaches the network.
private final class AnsweringURLProtocol: URLProtocol {
  enum Answer {
    case success
    case failure
    case never
  }

  private struct Listener {
    let events: RecordingActivity
    let answer: Answer
  }

  private static let listeners = Mutex<[String: Listener]>([:])

  static func configuration(
    host: String,
    events: RecordingActivity,
    answer: Answer = .success
  ) -> URLSessionConfiguration {
    listeners.withLock { $0[host] = Listener(events: events, answer: answer) }
    let configuration = URLSessionTransport.configuration()
    configuration.protocolClasses = [AnsweringURLProtocol.self]
    return configuration
  }

  static func forget(_ host: String) {
    _ = listeners.withLock { $0.removeValue(forKey: host) }
  }

  override class func canInit(with request: URLRequest) -> Bool { true }

  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    guard let url = request.url, let host = url.host(),
      let listener = Self.listeners.withLock({ $0[host] }),
      let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)
    else {
      client?.urlProtocol(self, didFailWithError: URLError(.badURL))
      return
    }
    listener.events.record(.sent)
    switch listener.answer {
    case .success:
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: Data("{}".utf8))
      client?.urlProtocolDidFinishLoading(self)
    case .failure:
      client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
    case .never:
      break
    }
  }

  override func stopLoading() {}
}
