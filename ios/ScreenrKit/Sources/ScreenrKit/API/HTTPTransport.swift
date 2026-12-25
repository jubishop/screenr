import Foundation
import Synchronization

// Sends one HTTP request. The client uses URLSession on the network; tests
// and the fixture API answer requests in process.
public protocol HTTPTransport: Sendable {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
  // Sends a request whose sender gives up on it at `deadline`. The transport
  // never gives up on it sooner.
  func send(
    _ request: URLRequest,
    within deadline: Duration
  ) async throws -> (Data, HTTPURLResponse)
  // Lets the requests in flight finish, then releases the connections. The
  // transport sends nothing after.
  func close()
}

extension HTTPTransport {
  // An in-process transport has no time limit of its own.
  public func send(
    _ request: URLRequest,
    within deadline: Duration
  ) async throws -> (Data, HTTPURLResponse) {
    try await send(request)
  }

  // An in-process transport holds no connections.
  public func close() {}
}

// Sends requests through one URLSession, whose connections they reuse. A
// write, any request but a GET, keeps the process running until it answers,
// through `activity`, so leaving the app does not cut it off after the server
// applied it. A read repeats when the app returns, so it asks for nothing.
public final class URLSessionTransport: HTTPTransport {
  private enum Phase {
    case open
    case closed
  }

  private struct State {
    var phase = Phase.open
    var sending = 0

    var isFinished: Bool { phase == .closed && sending == 0 }
  }

  // How long a request without a deadline may take, as on the web.
  static let limit = Duration.seconds(15)

  private let session: URLSession
  private let activity: any BackgroundActivity
  private let clock: any Clock<Duration>
  private let state = Mutex(State())

  // `delegate` lets tests see the session end.
  public init(
    configuration: URLSessionConfiguration = URLSessionTransport.configuration(),
    delegate: (any URLSessionDelegate)? = nil,
    activity: any BackgroundActivity = ProcessActivity(),
    clock: any Clock<Duration> = ContinuousClock()
  ) {
    session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    self.activity = activity
    self.clock = clock
  }

  // An ephemeral configuration that neither sends nor stores cookies, since
  // Better Auth checks the Origin of any POST that carries one. The client
  // keeps its own screen cache, so URLSession caches nothing. A session's time
  // limits are the same for all its requests, so these are longer than any
  // request may take, and the transport stops each one itself.
  public static func configuration() -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 3600
    configuration.timeoutIntervalForResource = 3600
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.waitsForConnectivity = false
    return configuration
  }

  public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    try await send(request, within: Self.limit)
  }

  // Fails as `.timedOut` once `deadline` passes, even while the answer is
  // still arriving, and as `.cancelled` once the transport has closed.
  public func send(
    _ request: URLRequest,
    within deadline: Duration
  ) async throws -> (Data, HTTPURLResponse) {
    try start()
    defer { end() }
    let (data, response) =
      if request.httpMethod == "GET" {
        try await answer(to: request, within: deadline)
      } else {
        try await activity.keepRunning("Screenr write") {
          try await answer(to: request, within: deadline)
        }
      }
    guard let response = response as? HTTPURLResponse else {
      throw URLError(.badServerResponse)
    }
    return (data, response)
  }

  private func answer(
    to request: URLRequest,
    within deadline: Duration
  ) async throws -> (Data, URLResponse) {
    try await withThrowingTaskGroup(of: (Data, URLResponse)?.self) { [session, clock] group in
      defer { group.cancelAll() }
      group.addTask { try await session.data(for: request) }
      group.addTask {
        do {
          try await clock.sleep(for: deadline)
        } catch {
          // The sender gave up, which ends the request too.
          return nil
        }
        throw URLError(.timedOut)
      }
      for try await case let answer? in group { return answer }
      throw URLError(.cancelled)
    }
  }

  public func close() {
    let finished = state.withLock { state in
      state.phase = .closed
      return state.isFinished
    }
    if finished { session.finishTasksAndInvalidate() }
  }

  // Counts a request about to go out, or refuses it once the transport
  // closed. URLSession raises an exception for a request it gets after it is
  // invalidated, so that waits until no request is in flight.
  private func start() throws {
    try state.withLock { state in
      guard state.phase == .open else { throw URLError(.cancelled) }
      state.sending += 1
    }
  }

  private func end() {
    let finished = state.withLock { state in
      state.sending -= 1
      return state.isFinished
    }
    if finished { session.finishTasksAndInvalidate() }
  }
}
