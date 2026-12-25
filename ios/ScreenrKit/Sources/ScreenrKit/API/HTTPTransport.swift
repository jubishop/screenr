import Foundation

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

// Sends requests through URLSession. A write, any request but a GET, keeps
// the process running until it answers, through `activity`, so leaving the
// app does not cut it off after the server applied it. A read repeats when
// the app returns, so it asks for nothing.
public struct URLSessionTransport: HTTPTransport {
  private let session: URLSession
  private let activity: any BackgroundActivity

  public init(
    configuration: URLSessionConfiguration = URLSessionTransport.configuration(),
    activity: any BackgroundActivity = ProcessActivity()
  ) {
    session = URLSession(configuration: configuration)
    self.activity = activity
  }

  // An ephemeral configuration that neither sends nor stores cookies, since
  // Better Auth checks the Origin of any POST that carries one. The client
  // keeps its own screen cache, so URLSession caches nothing. A request stops
  // waiting after 15 seconds, as on the web, unless its sender's deadline is
  // longer.
  public static func configuration() -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 15
    configuration.timeoutIntervalForResource = 15
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.waitsForConnectivity = false
    return configuration
  }

  public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    try await send(request, through: session)
  }

  // Only a session's configuration can lengthen the time a request may take,
  // so a request with a deadline past the limit gets a session of its own.
  public func send(
    _ request: URLRequest,
    within deadline: Duration
  ) async throws -> (Data, HTTPURLResponse) {
    let configuration = session.configuration
    let seconds = deadline / .seconds(1)
    guard seconds > configuration.timeoutIntervalForResource else {
      return try await send(request)
    }
    configuration.timeoutIntervalForRequest = seconds
    configuration.timeoutIntervalForResource = seconds
    let longer = URLSession(configuration: configuration)
    defer { longer.finishTasksAndInvalidate() }
    return try await send(request, through: longer)
  }

  private func send(
    _ request: URLRequest,
    through session: URLSession
  ) async throws -> (Data, HTTPURLResponse) {
    let (data, response) =
      if request.httpMethod == "GET" {
        try await session.data(for: request)
      } else {
        try await activity.keepRunning("Screenr write") { try await session.data(for: request) }
      }
    guard let response = response as? HTTPURLResponse else {
      throw URLError(.badServerResponse)
    }
    return (data, response)
  }

  public func close() {
    session.finishTasksAndInvalidate()
  }
}
