import Foundation
import Network
import Synchronization
import Testing

// An HTTP server on this device that keeps its connections open between
// requests, so tests see how URLSession uses them, which a URLProtocol never
// does. It answers each request, any without a body, with 200 and what
// `answer` returns for its path.
final class KeepAliveServer: Sendable {
  private struct State {
    var accepted: [NWConnection] = []
    var paths: [String] = []
    var open = 0
    var closes = Waiters<Void>()
  }

  private let answer: @Sendable (_ path: String) async -> Data
  private let listener: NWListener
  private let queue = DispatchQueue(label: "KeepAliveServer")
  private let state = Mutex(State())

  init(answer: @escaping @Sendable (_ path: String) async -> Data) throws {
    self.answer = answer
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
    listener = try NWListener(using: parameters)
  }

  // How many connections clients have opened.
  var connections: Int { state.withLock { $0.accepted.count } }
  // The path of each request, in the order they arrived.
  var paths: [String] { state.withLock { $0.paths } }

  // Listens on a free port, and returns the server's URL.
  func start() async throws -> URL {
    let (states, update) = AsyncStream<NWListener.State>.makeStream()
    listener.stateUpdateHandler = { update.yield($0) }
    listener.newConnectionHandler = { [weak self] in self?.accept($0) }
    listener.start(queue: queue)
    for await state in states {
      switch state {
      case .ready:
        let port = try #require(listener.port)
        return try #require(URL(string: "http://127.0.0.1:\(port.rawValue)"))
      case .waiting(let error), .failed(let error): throw error
      case .setup, .cancelled: continue
      @unknown default: continue
      }
    }
    // The stream ends early only once the test is cancelled.
    throw CancellationError()
  }

  func stop() {
    listener.cancel()
    for connection in state.withLock({ $0.accepted }) { connection.cancel() }
  }

  // Waits until clients have closed every connection they opened.
  func clientsLeft() async throws {
    try await state.wait(in: \.closes) { $0.open == 0 }
  }

  private func accept(_ connection: NWConnection) {
    state.withLock { state in
      state.accepted.append(connection)
      state.open += 1
    }
    connection.start(queue: queue)
    Task {
      do {
        while let path = try await connection.readRequest() {
          state.withLock { $0.paths.append(path) }
          try await connection.write(await answer(path))
        }
      } catch {
        // The client dropped the connection, or the test stopped the server.
      }
      connection.cancel()
      let left = state.withLock { state in
        state.open -= 1
        return state.open == 0 ? state.closes.wake() : []
      }
      for waiter in left { waiter.resume() }
    }
  }
}

extension NWConnection {
  // The next request's path, without its query, or nil once the client closes
  // the connection.
  fileprivate func readRequest() async throws -> String? {
    var head = Data()
    while head.suffix(4) != Data("\r\n\r\n".utf8) {
      guard let received = try await readData() else { return nil }
      head += received
    }
    let target = String(decoding: head, as: UTF8.self).split(separator: " ").dropFirst().first
    return target?.split(separator: "?").first.map(String.init)
  }

  private func readData() async throws -> Data? {
    try await withCheckedThrowingContinuation { continuation in
      receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { data, _, _, error in
        if let error {
          continuation.resume(throwing: error)
        } else {
          continuation.resume(returning: data)
        }
      }
    }
  }

  // Answers a request with 200 and `body`.
  fileprivate func write(_ body: Data) async throws {
    let head = "HTTP/1.1 200 OK\r\nContent-Length: \(body.count)\r\n\r\n"
    try await withCheckedThrowingContinuation {
      (continuation: CheckedContinuation<Void, any Error>) in
      send(
        content: Data(head.utf8) + body,
        completion: .contentProcessed { error in
          if let error { continuation.resume(throwing: error) } else { continuation.resume() }
        }
      )
    }
  }
}
