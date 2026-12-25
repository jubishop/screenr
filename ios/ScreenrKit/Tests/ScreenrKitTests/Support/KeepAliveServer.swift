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
    serve(connection)
  }

  // Answers the connection's requests in turn, until the client closes it or
  // the test stops the server. `received` is the start of the next request.
  private func serve(_ connection: NWConnection, after received: Data = Data()) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { data, _, _, _ in
      guard let data else { return self.leave(connection) }
      let head = received + data
      guard head.suffix(4) == Data("\r\n\r\n".utf8) else {
        return self.serve(connection, after: head)
      }
      guard let path = Self.path(of: head) else { return self.leave(connection) }
      self.state.withLock { $0.paths.append(path) }
      Task {
        let body = await self.answer(path)
        let head = "HTTP/1.1 200 OK\r\nContent-Length: \(body.count)\r\n\r\n"
        connection.send(
          content: Data(head.utf8) + body,
          completion: .contentProcessed { error in
            if error == nil { self.serve(connection) } else { self.leave(connection) }
          }
        )
      }
    }
  }

  private func leave(_ connection: NWConnection) {
    connection.cancel()
    let left = state.withLock { state in
      state.open -= 1
      return state.open == 0 ? state.closes.wake() : []
    }
    for waiter in left { waiter.resume() }
  }

  // The path that a request's head asks for, without its query.
  private static func path(of head: Data) -> String? {
    let target = String(decoding: head, as: UTF8.self).split(separator: " ").dropFirst().first
    return target?.split(separator: "?").first.map(String.init)
  }
}
