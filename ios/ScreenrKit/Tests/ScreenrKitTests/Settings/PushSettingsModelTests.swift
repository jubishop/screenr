import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

// The per-kind push settings in Settings. Each switch shows the choice being
// saved and ignores changes until its save finishes; the others stay usable.
@MainActor
@Suite(.timeLimit(.hang))
struct PushSettingsModelTests {
  private let saved = PushSettings(
    friendRequest: true,
    friendAccepted: true,
    comment: true,
    reply: true,
    friendActivity: true,
    recommendation: true,
    mention: true,
    pick: true
  )

  @Test func readsTheAccountScreensSettings() throws {
    guard case .account(let page) = try screen("screen/account/default").content else {
      Issue.record("The account fixture is not an account screen")
      return
    }
    let settings = try #require(page.pushSettings)
    #expect(settings.kinds == PushKind.allCases)
    #expect(settings.kinds.map { settings.isOn($0) } == Array(repeating: true, count: 8))
  }

  // A server from before a later kind reports no such setting, so it shows
  // no switch.
  @Test func leavesOutKindsTheServerDoesNotReport() {
    let older = PushSettings(
      friendRequest: true,
      friendAccepted: false,
      comment: true,
      reply: true,
      friendActivity: nil,
      recommendation: nil,
      mention: nil,
      pick: nil
    )
    let model = PushSettingsModel(api: RecordingAPI()) {}

    #expect(older.kinds == [.friendRequest, .friendAccepted, .comment, .reply])
    #expect(model.isOn(.friendActivity, saved: older) == nil)
    #expect(model.isOn(.recommendation, saved: older) == nil)
    #expect(model.isOn(.mention, saved: older) == nil)
    #expect(model.isOn(.pick, saved: older) == nil)
    #expect(model.isOn(.friendAccepted, saved: older) == false)
  }

  @Test func savesOneKindAndReadsAgain() async throws {
    let api = RecordingAPI(["push-settings": try .fixture("actions/push-settings/default")])
    let refresh = RefreshCounter()
    let model = PushSettingsModel(api: api) { await refresh.refresh() }
    #expect(model.isOn(.comment, saved: saved) == true)

    await model.set(.comment, false)

    #expect(
      api.requests == [
        RecordingAPI.Sent(
          method: .post,
          action: "push-settings",
          query: [:],
          body: ["comment": false]
        )
      ]
    )
    #expect(refresh.count == 1)
    #expect(model.failure == nil)
    #expect(model.saving.isEmpty)
  }

  @Test(arguments: [
    (PushKind.friendRequest, "friendRequest"), (.friendAccepted, "friendAccepted"),
    (.comment, "comment"), (.reply, "reply"), (.friendActivity, "friendActivity"),
    (.recommendation, "recommendation"), (.mention, "mention"), (.pick, "pick"),
  ])
  func namesEachKind(kind: PushKind, key: String) async throws {
    let api = RecordingAPI(["push-settings": try .fixture("actions/push-settings/default")])
    let model = PushSettingsModel(api: api) {}

    await model.set(kind, true)

    #expect(api.requests.first?.body == .object([key: true]))
  }

  @Test func showsTheChoiceWhileItSaves() async throws {
    let api = HangingAPI()
    let model = PushSettingsModel(api: api) {}

    let saving = Task { await model.set(.reply, false) }
    defer { saving.cancel() }
    try await api.waitForRequest()
    #expect(model.isOn(.reply, saved: saved) == false)
    #expect(model.isOn(.comment, saved: saved) == true)

    // A second change to the same kind waits for the first.
    await model.set(.reply, true)
    #expect(api.count == 1)

    saving.cancel()
    await saving.value
    #expect(model.isOn(.reply, saved: saved) == true)
    #expect(model.failure == nil)
  }

  @Test func reportsAFailedSave() async {
    let api = RecordingAPI(["push-settings": .failure(.offline)])
    let refresh = RefreshCounter()
    let model = PushSettingsModel(api: api) { await refresh.refresh() }

    await model.set(.friendRequest, false)

    #expect(model.isOn(.friendRequest, saved: saved) == true)
    // The server's message, which the fake names after the action.
    #expect(model.failure == "The push-settings failed.")
    #expect(refresh.count == 0)
  }

  @Test func waitForRequestThrowsWhenCancelled() async {
    let api = HangingAPI()
    let waiting = Task { try await api.waitForRequest() }
    await Task.yield()
    waiting.cancel()

    await #expect(throws: CancellationError.self) { try await waiting.value }
  }
}

// An API whose requests wait until they are cancelled.
private final class HangingAPI: ScreenrAPI {
  private let requests = AsyncStream<Void>.makeStream()
  private let sent = Mutex(0)

  var count: Int { sent.withLock { $0 } }

  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    sent.withLock { $0 += 1 }
    requests.continuation.yield()
    let stream = AsyncStream<Never> { _ in }
    for await _ in stream {}
    throw APIError(kind: .cancelled, requestID: "request")
  }

  func waitForRequest() async throws {
    try Task.checkCancellation()
    var iterator = requests.stream.makeAsyncIterator()
    guard await iterator.next() != nil else { throw CancellationError() }
  }
}
