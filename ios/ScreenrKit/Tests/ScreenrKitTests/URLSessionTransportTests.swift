import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

// The network transport asks iOS to keep the app running while a write is in
// flight, so leaving the app does not cut it off after the server applied it.
// Reads repeat when the app returns, so they ask for nothing. A request waits
// for its whole answer until its sender's deadline, or for 15 seconds without
// one.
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

  // An answer that keeps arriving never idles, so only the total time stops it.
  @Test(arguments: [AnsweringURLProtocol.Answer.never, .unfinished])
  func stopsARequestWithoutADeadlineAfter15Seconds(
    answer: AnsweringURLProtocol.Answer
  ) async throws {
    let activity = RecordingActivity()
    let clock = TestClock()
    let transport = URLSessionTransport(
      configuration: AnsweringURLProtocol.configuration(
        host: host,
        events: activity,
        answer: answer
      ),
      activity: activity,
      clock: clock
    )
    defer { AnsweringURLProtocol.forget(host) }

    let write = try request("POST")
    let sending = Task { try await transport.send(write) }
    defer { sending.cancel() }
    try await clock.waitForSleep(until: .seconds(15))
    try await activity.wait(for: .sent)
    clock.advance(by: .seconds(15))

    let error = await #expect(throws: URLError.self) { try await sending.value }
    #expect(error?.code == .timedOut)
    #expect(activity.events == [.began, .sent, .ended])
  }

  // The share extension's `resolve-title`, beside a request with no deadline.
  @MainActor
  @Test func waitsForADeadlineLongerThanItsLimit() async throws {
    let clock = TestClock()
    let configuration = AnsweringURLProtocol.configuration(
      host: host,
      events: RecordingActivity(),
      answer: .never
    )
    defer { AnsweringURLProtocol.forget(host) }
    let client = ScreenrClient(
      serverURL: try #require(URL(string: "https://\(host)")),
      clientHeader: "ios/1.0/7",
      session: try SessionStore(keychain: InMemoryKeychain(token: "signed-token")),
      transport: URLSessionTransport(configuration: configuration, clock: clock)
    )

    let resolving = Task {
      await client.send(
        .resolveTitle(url: "https://www.imdb.com/title/tt0000101/", text: ""),
        within: ShareTiming.deadline,
        clock: TestClock()
      )
    }
    defer { resolving.cancel() }
    let reading = Task { try await client.send(.screen(path: "/")) }
    defer { reading.cancel() }
    try await clock.waitForSleep(until: ShareTiming.deadline)
    try await clock.waitForSleep(until: .seconds(15))

    clock.advance(by: .seconds(15))
    let read = await #expect(throws: APIError.self) { try await reading.value }
    #expect(read?.kind == .timedOut)
    #expect(clock.sleeping == 1)

    clock.advance(by: ShareTiming.deadline - .seconds(15))
    let resolved = await #expect(throws: APIError.self) { try await resolving.value.get() }
    #expect(resolved?.kind == .timedOut)
  }

  @Test func reportsARequestItsSenderGaveUpOnAsCancelled() async throws {
    let clock = TestClock()
    let transport = URLSessionTransport(
      configuration: AnsweringURLProtocol.configuration(
        host: host,
        events: RecordingActivity(),
        answer: .never
      ),
      clock: clock
    )
    defer { AnsweringURLProtocol.forget(host) }

    let read = try request("GET")
    let sending = Task { try await transport.send(read) }
    try await clock.waitForSleep(until: .seconds(15))
    sending.cancel()

    let error = await #expect(throws: URLError.self) { try await sending.value }
    #expect(error?.code == .cancelled)
  }

  @Test(arguments: [nil, ShareTiming.deadline])
  func sendsNothingOnceClosed(deadline: Duration?) async throws {
    let activity = RecordingActivity()
    let end = SessionEnd()
    let transport = URLSessionTransport(
      configuration: AnsweringURLProtocol.configuration(host: host, events: activity),
      delegate: end,
      activity: activity
    )
    defer { AnsweringURLProtocol.forget(host) }
    let write = try request("POST")

    transport.close()
    try await end.wait()

    let error = await #expect(throws: URLError.self) {
      if let deadline {
        try await transport.send(write, within: deadline)
      } else {
        try await transport.send(write)
      }
    }
    #expect(error?.code == .cancelled)
    #expect(activity.events.isEmpty)
  }

  @Test func endsItsSessionOnceTheRequestInFlightFinishes() async throws {
    let hold = Hold()
    defer { hold.release() }
    let server = try KeepAliveServer { _ in
      await hold.hold()
      return Data("{}".utf8)
    }
    defer { server.stop() }
    let read = URLRequest(url: try await server.start())
    let end = SessionEnd()
    let transport = URLSessionTransport(delegate: end, clock: TestClock())
    let sending = Task { try await transport.send(read) }
    defer { sending.cancel() }
    try await hold.arrival()

    transport.close()
    hold.release()

    let (data, _) = try await sending.value
    #expect(data == Data("{}".utf8))
    try await end.wait()
  }
}

// Tells a test when a URLSession is invalidated, which closes its connections.
// The server can't tell, since URLSession also closes any that sit idle.
private final class SessionEnd: NSObject, URLSessionDelegate {
  private struct State {
    var ended = false
    var waiters = Waiters<Void>()
  }

  private let state = Mutex(State())

  func urlSession(_ session: URLSession, didBecomeInvalidWithError error: (any Error)?) {
    let waiters = state.withLock { state in
      state.ended = true
      return state.waiters.wake()
    }
    for waiter in waiters { waiter.resume() }
  }

  func wait() async throws {
    try await state.wait(in: \.waiters) { $0.ended }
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

  private struct State {
    var events: [Event] = []
    var waiters = Waiters<Event>()
  }

  private let state = Mutex(State())

  var events: [Event] { state.withLock { $0.events } }

  func record(_ event: Event) {
    let waiters = state.withLock { state in
      state.events.append(event)
      return state.waiters.wake { $0 == event }
    }
    for waiter in waiters { waiter.resume() }
  }

  // Waits until `event` is recorded.
  func wait(for event: Event) async throws {
    try await state.wait(in: \.waiters, for: event) { $0.events.contains(event) }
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
final class AnsweringURLProtocol: URLProtocol {
  enum Answer {
    case success
    case failure
    case never
    // The first bytes of an answer whose rest never comes.
    case unfinished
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
    // These bytes go first, so a test that waits for the request has them too.
    if listener.answer == .unfinished {
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: Data("{".utf8))
    }
    listener.events.record(.sent)
    switch listener.answer {
    case .success:
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: Data("{}".utf8))
      client?.urlProtocolDidFinishLoading(self)
    case .failure:
      client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
    case .never, .unfinished:
      break
    }
  }

  override func stopLoading() {}
}
