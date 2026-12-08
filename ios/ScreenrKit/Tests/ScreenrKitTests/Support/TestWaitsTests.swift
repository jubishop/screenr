import Foundation
import Testing

@testable import ScreenrKit

// A test's waits on its fakes throw CancellationError once the test is
// cancelled, as its time limit does. A wait that returned instead let the test
// go on into a fake it would release only later, so it never ended, and the
// whole run waited for it.
struct TestWaitsTests {
  // Runs `operation` in a task cancelled before the operation starts, or once
  // it may be waiting, and requires it to throw CancellationError.
  private func expectCancelled(
    alreadyCancelled: Bool,
    _ operation: @escaping @Sendable () async throws -> Void
  ) async throws {
    let start = Hold()
    defer { start.release() }
    let task = Task {
      await start.hold()
      try await operation()
    }
    try await start.arrival()
    if alreadyCancelled {
      task.cancel()
      start.release()
    } else {
      start.release()
      await Task.yield()
      task.cancel()
    }
    await #expect(throws: CancellationError.self) { try await task.value }
  }

  @Test(arguments: [true, false])
  func gatedAPIWaitThrowsWhenCancelled(alreadyCancelled: Bool) async throws {
    let api = GatedAPI(RecordingAPI(["report": .success(["ok": true])]), holding: [1])
    defer { api.open() }

    try await expectCancelled(alreadyCancelled: alreadyCancelled) {
      try await api.waitForRequests(1)
    }
  }

  @Test(arguments: [true, false])
  func holdArrivalThrowsWhenCancelled(alreadyCancelled: Bool) async throws {
    let hold = Hold()
    defer { hold.release() }

    try await expectCancelled(alreadyCancelled: alreadyCancelled) {
      try await hold.arrival()
    }
  }

  @Test(arguments: [true, false])
  func testClockWaitForSleepThrowsWhenCancelled(alreadyCancelled: Bool) async throws {
    let clock = TestClock()

    try await expectCancelled(alreadyCancelled: alreadyCancelled) {
      try await clock.waitForSleep(until: .seconds(3))
    }
  }

  @Test(arguments: [true, false])
  func scriptedAPIWaitForReadsThrowsWhenCancelled(alreadyCancelled: Bool) async throws {
    let api = ScriptedAPI([.hang])

    try await expectCancelled(alreadyCancelled: alreadyCancelled) {
      try await api.waitForReads(1)
    }
  }

  @Test(arguments: [true, false])
  func findAPIWaitForRequestsThrowsWhenCancelled(alreadyCancelled: Bool) async throws {
    let api = FindAPI([:])

    try await expectCancelled(alreadyCancelled: alreadyCancelled) {
      try await api.waitForRequests(1)
    }
  }

  @Test(arguments: [true, false])
  func photoRequestsWaitThrowsWhenCancelled(alreadyCancelled: Bool) async throws {
    let photos = PhotoRequests(answer: nil)

    try await expectCancelled(alreadyCancelled: alreadyCancelled) {
      try await photos.waitForRequest()
    }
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
