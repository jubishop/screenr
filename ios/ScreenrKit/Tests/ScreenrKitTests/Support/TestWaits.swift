import Synchronization
import Testing

// Bounds that only a hang reaches. Parallel checks and Simulators booting
// beside the tests have starved the whole test process for over a minute, so a
// bound sized for an idle Mac fails healthy tests.
enum TestWaits {
  // How long a test waits for something outside it, such as an envelope that
  // Sentry sends from its own queues.
  static let hang: Duration = .seconds(180)
}

extension TimeLimitTrait.Duration {
  // A test's time limit. It is longer than TestWaits.hang, so a bounded wait
  // that hangs fails first and says what it waited for.
  static let hang: Self = .minutes(5)
}

// The tasks waiting for a fake's state to meet a condition, such as a count of
// requests. A fake keeps them in the state its Mutex guards, waits with
// Mutex.wait(in:for:until:onRegister:), and wakes them as that state changes.
struct Waiters<Condition: Sendable>: Sendable {
  private struct Waiter: Sendable {
    let id: Int
    let condition: Condition
    let continuation: CheckedContinuation<Void, any Error>
  }

  private var nextID = 0
  private var waiting: [Waiter] = []

  // How many tasks wait.
  var count: Int { waiting.count }
  // What each waiting task waits for.
  var conditions: [Condition] { waiting.map(\.condition) }

  // Removes the waiters whose condition `met` accepts, every one by default,
  // and returns them to resume once the fake releases its lock.
  mutating func wake(
    where met: (Condition) -> Bool = { _ in true }
  ) -> [CheckedContinuation<Void, any Error>] {
    let woken = waiting.filter { met($0.condition) }.map(\.continuation)
    waiting.removeAll { met($0.condition) }
    return woken
  }

  fileprivate mutating func newID() -> Int {
    nextID += 1
    return nextID
  }

  fileprivate mutating func add(
    _ id: Int,
    _ condition: Condition,
    _ continuation: CheckedContinuation<Void, any Error>
  ) {
    waiting.append(Waiter(id: id, condition: condition, continuation: continuation))
  }

  fileprivate mutating func remove(_ id: Int) -> CheckedContinuation<Void, any Error>? {
    guard let index = waiting.firstIndex(where: { $0.id == id }) else { return nil }
    return waiting.remove(at: index).continuation
  }
}

// What a wait found under its fake's lock.
private enum WaitOutcome {
  case cancelled
  case met
  // Its waiter is registered, and these other waiters are woken by it.
  case waiting(woken: [CheckedContinuation<Void, any Error>])
}

extension Mutex where Value: Sendable {
  // Returns once `met` holds for the state, and throws CancellationError once
  // the waiting task is cancelled, before or during the wait, so a test whose
  // time limit fires stops there rather than going on into a fake it releases
  // only later. While `met` fails, it keeps a waiter for `condition` in
  // `waiters` for the fake to wake, and under the same lock runs `onRegister`,
  // which returns any other waiters this wait wakes, as a sleep wakes a test
  // waiting for it.
  func wait<Condition>(
    in waiters: any WritableKeyPath<Value, Waiters<Condition>> & Sendable,
    for condition: Condition,
    until met: (Value) -> Bool,
    onRegister: (inout Value) -> [CheckedContinuation<Void, any Error>] = { _ in [] }
  ) async throws {
    let id = withLock { $0[keyPath: waiters].newID() }
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation {
        (continuation: CheckedContinuation<Void, any Error>) in
        let outcome = withLock { state -> WaitOutcome in
          if Task.isCancelled { return .cancelled }
          if met(state) { return .met }
          state[keyPath: waiters].add(id, condition, continuation)
          return .waiting(woken: onRegister(&state))
        }
        switch outcome {
        case .cancelled: continuation.resume(throwing: CancellationError())
        case .met: continuation.resume()
        case .waiting(let woken): for waiter in woken { waiter.resume() }
        }
      }
    } onCancel: {
      withLock { $0[keyPath: waiters].remove(id) }?.resume(throwing: CancellationError())
    }
  }

  // Returns once `met` holds for the state, as wait(in:for:until:onRegister:)
  // does, for waiters that need no condition of their own.
  func wait(
    in waiters: any WritableKeyPath<Value, Waiters<Void>> & Sendable,
    until met: (Value) -> Bool,
    onRegister: (inout Value) -> [CheckedContinuation<Void, any Error>] = { _ in [] }
  ) async throws {
    try await wait(in: waiters, for: (), until: met, onRegister: onRegister)
  }
}
