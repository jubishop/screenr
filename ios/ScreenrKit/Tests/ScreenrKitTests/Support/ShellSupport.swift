import Foundation
import ScreenrKit
import Synchronization

// A fixture's response body decoded as a screen.
func screen(_ fixture: String) throws -> Screen {
  try ScreenrJSON.decoder().decode(Screen.self, from: try TestFixtures.body(fixture))
}

// Waits for a task, and cancels it if the test is cancelled, such as at its
// time limit, so a task that never ends fails the test instead of hanging it.
func finish(_ task: Task<Void, Never>) async {
  await withTaskCancellationHandler {
    await task.value
  } onCancel: {
    task.cancel()
  }
}

// A clock that moves only when a test advances it, so polling tests never wait
// for real time. Cancelling a test that waits on it, as its time limit does,
// ends the wait with CancellationError, so the test stops there instead of
// going on past a wait that was never met.
final class TestClock: Clock {
  struct Instant: InstantProtocol {
    let offset: Duration

    func advanced(by duration: Duration) -> Instant { Instant(offset: offset + duration) }
    func duration(to other: Instant) -> Duration { other.offset - offset }
    static func < (left: Instant, right: Instant) -> Bool { left.offset < right.offset }
  }

  private struct State {
    var now = Instant(offset: .zero)
    // Sleeps, by deadline.
    var sleepers = Waiters<Instant>()
    // Waits for a sleep, by its deadline.
    var watchers = Waiters<Instant>()
  }

  private let state = Mutex(State())

  var now: Instant { state.withLock { $0.now } }
  var minimumResolution: Duration { .zero }
  // How many sleeps are waiting.
  var sleeping: Int { state.withLock { $0.sleepers.count } }

  func sleep(until deadline: Instant, tolerance: Duration?) async throws {
    try await state.wait(in: \.sleepers, for: deadline) {
      deadline <= $0.now
    } onRegister: {
      $0.watchers.wake { $0 == deadline }
    }
  }

  // Moves time forward and wakes every sleep that is due.
  func advance(by duration: Duration) {
    let due = state.withLock { state in
      state.now = state.now.advanced(by: duration)
      let now = state.now
      return state.sleepers.wake { $0 <= now }
    }
    for sleeper in due { sleeper.resume() }
  }

  // Waits until something sleeps until `offset` from the clock's start,
  // throwing if the waiting task is cancelled.
  func waitForSleep(until offset: Duration) async throws {
    let deadline = Instant(offset: offset)
    try await state.wait(in: \.watchers, for: deadline) {
      $0.sleepers.conditions.contains(deadline)
    }
  }
}

// A screen API that answers from a script and records each screen path it
// reads. The last reply repeats once the script runs out.
final class ScriptedAPI: ScreenrAPI {
  enum Reply: Sendable {
    case screen(Screen)
    case failure(APIError.Kind)
    // Waits until the request is cancelled.
    case hang
  }

  private struct State {
    var replies: [Reply]
    var reads: [String] = []
    var triggers: [RequestTrigger] = []
    var watchers = Waiters<Int>()
  }

  private let state: Mutex<State>

  init(_ replies: [Reply]) {
    state = Mutex(State(replies: replies))
  }

  var reads: [String] { state.withLock { $0.reads } }
  // Why each read was sent, in order.
  var triggers: [RequestTrigger] { state.withLock { $0.triggers } }

  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    let (reply, requestID, watchers) = state.withLock { state in
      state.reads.append(request.query["path"] ?? request.endpoint.path)
      state.triggers.append(request.trigger)
      let reply = state.replies.count > 1 ? state.replies.removeFirst() : state.replies.first
      let count = state.reads.count
      return (reply, "request-\(count)", state.watchers.wake { $0 <= count })
    }
    for watcher in watchers { watcher.resume() }
    switch reply {
    case .screen(let screen):
      guard let response = screen as? Response else {
        throw APIError(kind: .invalidResponse, requestID: requestID)
      }
      return response
    case .failure(let kind):
      throw APIError(kind: kind, requestID: requestID)
    case .hang, nil:
      // An empty stream ends only when the task is cancelled.
      let stream = AsyncStream<Never> { _ in }
      for await _ in stream {}
      throw APIError(kind: .cancelled, requestID: requestID)
    }
  }

  // Waits until the API has received `count` reads, throwing if the waiting
  // task is cancelled.
  func waitForReads(_ count: Int) async throws {
    try await state.wait(in: \.watchers, for: count) { $0.reads.count >= count }
  }
}
