import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

// A test's waits on its fakes throw CancellationError once the test is
// cancelled, as its time limit does. A wait that returned instead let the test
// go on into a fake it would release only later, so it never ended, and the
// whole run waited for it. Every fake waits through Mutex.wait, so these tests
// cover them all.
struct TestWaitsTests {
  // A fake whose condition never holds, which lets a test see the wait hold
  // its waiter.
  private final class Waiting: Sendable {
    private struct State {
      var waiters = Waiters<Void>()
      var watchers = Waiters<Void>()
    }

    private let state = Mutex(State())

    // How many waits hold a waiter.
    var waiting: Int { state.withLock { $0.waiters.count } }

    // Waits for a condition that never holds.
    func wait() async throws {
      try await state.wait(in: \.waiters, until: { _ in false }, onRegister: { $0.watchers.wake() })
    }

    // Waits until wait() holds its waiter.
    func waitForWaiter() async throws {
      try await state.wait(in: \.watchers) { $0.waiters.count > 0 }
    }
  }

  @Test func waitThrowsWhenCancelledBeforeItStarts() async throws {
    let fake = Waiting()
    let start = Hold()
    defer { start.release() }
    let task = Task {
      await start.hold()
      try await fake.wait()
    }
    try await start.arrival()
    task.cancel()
    start.release()

    await #expect(throws: CancellationError.self) { try await task.value }
    #expect(fake.waiting == 0)
  }

  @Test func waitThrowsWhenCancelledWhileItHoldsItsWaiter() async throws {
    let fake = Waiting()
    let task = Task { try await fake.wait() }
    try await fake.waitForWaiter()
    #expect(fake.waiting == 1)
    task.cancel()

    await #expect(throws: CancellationError.self) { try await task.value }
    #expect(fake.waiting == 0)
  }

  // A test cancelled before its request arrives stops at waitForRequests. Had
  // the wait returned, the test's own send would wait at the closed gate, and
  // its deferred open() would never run.
  @Test @MainActor func cancelledGatedTestUnwindsInsteadOfDeadlocking() async throws {
    let api = GatedAPI(RecordingAPI(["report": .success(["ok": true])]))
    let erin = Person(userId: "user-erin", username: "erin", displayName: "Erin Walsh", photo: nil)
    let subject = try #require(ReportSubject(profile: erin, .none))
    let start = Hold()
    defer { start.release() }
    var background: Task<Void, Never>?

    let test = Task { @MainActor in
      defer { api.open() }
      let model = ReportModel(api: api) {}
      model.open(subject)
      model.choose(.spam)
      await start.hold()
      background = Task { await model.send() }
      try await api.waitForRequests(1)
      await model.send()
    }
    try await start.arrival()
    test.cancel()
    start.release()
    // Should the wait return, opening the gate once a hang shows fails this
    // test instead of leaving it, and the whole run, waiting.
    let opener = Task {
      try await Task.sleep(for: TestWaits.hang)
      api.open()
    }
    defer { opener.cancel() }

    await #expect(throws: CancellationError.self) { try await test.value }
    await background?.value
  }
}
