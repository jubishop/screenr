import Foundation
import Observation
import Synchronization
import Testing

@testable import ScreenrKit

// The visible screen polls every three seconds while the app is active, as the
// web's open pages do while visible. A wait the clock never reaches fails the
// test at its time limit instead of hanging.
@MainActor
@Suite(.timeLimit(.hang))
struct ScreenModelTests {
  let feed: Screen
  let emptyFeed: Screen

  init() throws {
    feed = try screen("screen/feed/default")
    emptyFeed = try screen("screen/feed/empty")
  }

  // A screen that does not page keeps reading its own path, even when the
  // feed it reads names a window.
  @Test func readsWhenItAppearsAndPollsEveryThreeSeconds() async throws {
    let api = ScriptedAPI([.screen(feed), .screen(feed), .screen(emptyFeed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    #expect(model.phase == .loading)

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    #expect(api.reads == ["/"])
    #expect(model.phase == .loaded(feed))

    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(9))

    #expect(api.reads == ["/", "/", "/"])
    #expect(model.phase == .loaded(emptyFeed))
  }

  // A paged feed reads its newest page, then polls the window that page
  // named; Show older reads the window extended by the page before it, and
  // later polls keep that window.
  @Test func pollsAPagedFeedsWindowAndShowsOlder() async throws {
    let newest = try screen("screen/feed/newest-page")
    let older = try screen("screen/feed/older-page")
    let api = ScriptedAPI([.screen(newest), .screen(newest), .screen(older), .screen(older)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", paged: true, api: api, clock: clock)
    let since = "/?since=2026-10-13T12%3A00%3A00.000Z"

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    #expect(api.reads == ["/?before=now"])
    #expect(model.path == since)
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))
    #expect(api.reads == ["/?before=now", since])

    await model.showOlder()
    #expect(api.reads.last == "/?before=2026-10-13T12%3A00%3A00.000Z")
    #expect(model.screen == older)
    #expect(model.path == since)
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(9))
    #expect(api.reads.count == 4)
    #expect(api.reads.last == since)
    #expect(model.screen == older)
  }

  // A paged history without entries names no window, so polls read the
  // newest page again, and Show older has nothing to read.
  @Test func readsTheNewestPageAgainWithoutEntries() async throws {
    let api = ScriptedAPI([.screen(emptyFeed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", paged: true, api: api, clock: clock)

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))
    await model.showOlder()

    #expect(api.reads == ["/?before=now", "/?before=now"])
  }

  @Test func stopsPollingInTheBackgroundAndRefreshesOnReturning() async throws {
    let api = ScriptedAPI([.screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))
    let polling = try #require(model.pollTask)

    model.appActivityChanged(false)
    await finish(polling)
    clock.advance(by: .seconds(30))

    #expect(model.pollTask == nil)
    #expect(clock.sleeping == 0)
    #expect(api.reads.count == 2)

    model.appActivityChanged(true)
    try await clock.waitForSleep(until: .seconds(36))
    #expect(api.reads.count == 3)
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(39))
    #expect(api.reads.count == 4)
  }

  @Test func waitsForTheAppToBecomeActive() async throws {
    let api = ScriptedAPI([.screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)

    model.appeared(appActive: false)
    #expect(model.pollTask == nil)
    model.appActivityChanged(true)
    try await clock.waitForSleep(until: .seconds(3))

    #expect(api.reads == ["/"])
  }

  @Test func stopsPollingWhenItDisappearsAndRefreshesWhenItReturns() async throws {
    let api = ScriptedAPI([.screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    let polling = try #require(model.pollTask)

    model.disappeared()
    await finish(polling)
    clock.advance(by: .seconds(30))
    #expect(api.reads.count == 1)
    // A screen that disappears keeps its data for its return.
    #expect(model.phase == .loaded(feed))

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(33))
    #expect(api.reads.count == 2)
  }

  // A read already answered can still arrive after its screen disappears,
  // such as as the member signs out. It applies to nothing.
  @Test func ignoresAReadThatAnswersAfterItDisappears() async throws {
    let api = GatedAPI(RecordingAPI(["screen": try .fixture("screen/feed/default")]))
    defer { api.open() }
    let clock = TestClock()
    var loaded: [Screen] = []
    let model = ScreenModel(path: "/", api: api, clock: clock) { screen, _ in
      loaded.append(screen)
    }
    model.appeared(appActive: true)
    try await api.waitForRequests(1)
    let polling = try #require(model.pollTask)

    model.disappeared()
    api.open()
    await finish(polling)

    #expect(model.phase == .loading)
    #expect(loaded.isEmpty)
  }

  // A failed read's phase drops the old content; `lastLoaded` keeps it for
  // the view to keep beneath the error.
  @Test func keepsPollingThroughPassingFailuresWithoutTheOldContent() async throws {
    let api = ScriptedAPI([.screen(feed), .failure(.offline), .screen(emptyFeed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    #expect(model.lastLoaded == nil)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))

    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))
    guard case .failed(let error) = model.phase else {
      Issue.record("The failed refresh kept \(model.phase)")
      return
    }
    #expect(error.kind == .offline)
    #expect(model.screen == nil)
    #expect(model.lastLoaded == feed)

    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(9))
    #expect(model.phase == .loaded(emptyFeed))
    #expect(model.lastLoaded == emptyFeed)
  }

  @Test func stopsPollingAfterAPermanentErrorUntilARefreshSucceeds() async throws {
    let api = ScriptedAPI([.screen(feed), .failure(.notFound), .screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    let polling = try #require(model.pollTask)

    clock.advance(by: .seconds(3))
    await finish(polling)
    clock.advance(by: .seconds(30))
    #expect(model.pollTask == nil)
    #expect(api.reads.count == 2)
    guard case .failed(let error) = model.phase else {
      Issue.record("The permanent error kept \(model.phase)")
      return
    }
    #expect(error.kind == .notFound)

    await model.refresh()
    #expect(model.phase == .loaded(feed))
    try await clock.waitForSleep(until: .seconds(36))
    #expect(api.reads.count == 3)
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(39))
    #expect(api.triggers == [.demand, .poll, .demand, .poll])
  }

  @Test func givesUpOnARefreshAfterTenSeconds() async throws {
    let api = ScriptedAPI([.screen(feed), .hang, .screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))

    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(13))
    clock.advance(by: .seconds(10))
    try await clock.waitForSleep(until: .seconds(16))

    guard case .failed(let error) = model.phase else {
      Issue.record("The stalled refresh kept \(model.phase)")
      return
    }
    #expect(error.kind == .timedOut)
    #expect(error.requestID == "request-2")
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(19))
    #expect(model.phase == .loaded(feed))
  }

  // A poll that started before a write may have missed it, so a refresh after
  // the write reads again instead of joining it.
  @Test func refreshesWithANewReadInsteadOfJoiningOneInFlight() async throws {
    let api = ScriptedAPI([.screen(feed), .hang, .screen(emptyFeed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await api.waitForReads(2)

    await model.refresh()

    #expect(api.reads.count == 3)
    #expect(model.phase == .loaded(emptyFeed))
  }

  // The server may still answer a read that a refresh replaced, after the
  // newer read; the newer read's content stays.
  @Test func aReplacedReadThatAnswersLateKeepsTheNewerContent() async throws {
    let feedReply = try RecordingAPI.Reply.fixture("screen/feed/default")
    let emptyReply = try RecordingAPI.Reply.fixture("screen/feed/empty")
    let api = GatedAPI(
      RecordingAPI(sequences: ["screen": [feedReply, feedReply, emptyReply]]),
      holding: [2]
    )
    defer { api.open() }
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await api.waitForRequests(2)

    await model.refresh()
    #expect(model.phase == .loaded(emptyFeed))

    api.open()
    // The poll that waited for the replaced read sleeps again once it ends.
    try await clock.waitForSleep(until: .seconds(6))
    #expect(model.phase == .loaded(emptyFeed))
  }

  // Leaving the foreground cuts off the read in flight, which keeps the
  // content for the return.
  @Test func aReadCutOffByTheBackgroundKeepsTheContent() async throws {
    let api = ScriptedAPI([.screen(feed), .hang])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await api.waitForReads(2)
    let polling = try #require(model.pollTask)

    model.appActivityChanged(false)
    await finish(polling)

    #expect(model.phase == .loaded(feed))
  }

  @Test func keepsItsDataWhenTheScreenIsUnchanged() async throws {
    let api = ScriptedAPI([.screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    let changes = Mutex(0)
    withObservationTracking {
      _ = model.phase
    } onChange: {
      changes.withLock { $0 += 1 }
    }

    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))

    #expect(api.reads.count == 2)
    #expect(changes.withLock { $0 } == 0)
  }

  @Test func refreshesAtOnceWhenAPushArrives() async throws {
    let api = ScriptedAPI([.screen(feed), .screen(emptyFeed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))

    model.refreshIfLive()
    try await api.waitForReads(2)
    try await clock.waitForSleep(until: .seconds(3))

    #expect(model.phase == .loaded(emptyFeed))
  }

  // A push, or a write elsewhere in the app such as reading notifications,
  // can follow a poll already in flight, so reading at once replaces that
  // read instead of joining it.
  @Test func refreshesAtOnceWithANewReadInsteadOfJoiningOneInFlight() async throws {
    let api = ScriptedAPI([.screen(feed), .hang, .screen(emptyFeed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await api.waitForReads(2)

    model.refreshIfLive()
    try await clock.waitForSleep(until: .seconds(6))

    #expect(api.reads.count == 3)
    #expect(model.phase == .loaded(emptyFeed))
  }

  // Telemetry records polls quietly, so only a read that repeats the last one on schedule is a
  // poll: never the first read, a refresh, a push's read, or the read on returning to the app.
  @Test func marksOnlyTheScheduledRepeatsAsPolls() async throws {
    let api = ScriptedAPI([.screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))

    await model.refresh()
    model.refreshIfLive()
    try await api.waitForReads(4)
    try await clock.waitForSleep(until: .seconds(6))
    model.appActivityChanged(false)
    model.appActivityChanged(true)
    try await api.waitForReads(5)
    try await clock.waitForSleep(until: .seconds(6))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(9))

    #expect(api.triggers == [.demand, .poll, .demand, .demand, .demand, .poll])
    model.disappeared()
  }

  @Test func ignoresAPushWhileHidden() async throws {
    let api = ScriptedAPI([.screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    let polling = try #require(model.pollTask)
    model.disappeared()
    await finish(polling)

    model.refreshIfLive()

    #expect(model.pollTask == nil)
    #expect(api.reads.count == 1)
  }

  // A screen read with a new path, such as Find a title's with changed
  // filters, reads at once in place of the read in flight, keeps the screen
  // shown until it answers, and polls the new path after.
  @Test func readsAChangedPathAtOnceAndKeepsTheScreenUntilItAnswers() async throws {
    let api = ScriptedAPI([.screen(feed), .hang, .screen(emptyFeed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/search", api: api, clock: clock)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await api.waitForReads(2)

    model.change(path: "/search?type=tv")
    #expect(model.phase == .loaded(feed))
    try await clock.waitForSleep(until: .seconds(6))

    #expect(model.path == "/search?type=tv")
    #expect(api.reads == ["/search", "/search", "/search?type=tv"])
    #expect(model.phase == .loaded(emptyFeed))

    // The same path again reads nothing new.
    model.change(path: "/search?type=tv")
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(9))
    #expect(api.reads == ["/search", "/search", "/search?type=tv", "/search?type=tv"])
    #expect(api.triggers == [.demand, .poll, .demand, .poll])
    model.disappeared()
  }

  // A hidden screen reads a changed path once it shows again.
  @Test func readsAPathChangedWhileHiddenWhenItShows() async throws {
    let api = ScriptedAPI([.screen(feed)])
    let clock = TestClock()
    let model = ScreenModel(path: "/search?finished=hidden", api: api, clock: clock)

    model.change(path: "/search")
    #expect(api.reads.isEmpty)
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))

    #expect(api.reads == ["/search"])
    model.disappeared()
  }

  @Test func namesTheScreenARedirectOpens() async throws {
    let redirect = try screen("screen/conversation/redirect")
    let api = ScriptedAPI([.screen(redirect)])
    let clock = TestClock()
    let model = ScreenModel(path: "/conversations/legacy", api: api, clock: clock)
    #expect(model.screen == nil)

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))

    #expect(model.screen == redirect)
    #expect(model.redirectPath == "/titles/movie/101?item=0601645c-005d-450f-8b22-ae05a508119d")
  }

  // Other live reads, such as the notifications sheet's, poll the same way.
  @Test func pollsAnyRead() async throws {
    let session = try SessionStore(keychain: InMemoryKeychain(token: FixtureTransport.token))
    let observer = RecordingObserver()
    let client = ScreenrClient(
      serverURL: try #require(URL(string: "http://localhost:3000")),
      clientHeader: "ios/1.0/7",
      session: session,
      transport: try FixtureTransport(directory: TestFixtures.directory),
      observer: observer
    )
    let clock = TestClock()
    let model = LiveRead(.notifications(), api: client, clock: clock)

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))

    #expect(model.value?.items.isEmpty == false)
    #expect(
      observer.records.map(\.route) == ["/api/screenr/notifications", "/api/screenr/notifications"]
    )
    #expect(observer.records.map(\.status) == [200, 304])
    #expect(observer.records.map(\.trigger) == [.demand, .poll])
    model.disappeared()
  }

  // Each read's screen, and whether it changed since the read before.
  @Test func reportsEachLoadedScreen() async throws {
    let api = ScriptedAPI([.screen(feed), .screen(feed), .screen(emptyFeed)])
    let clock = TestClock()
    let screens = Mutex<[Screen]>([])
    let changes = Mutex<[ReadChange]>([])
    let model = ScreenModel(path: "/", api: api, clock: clock) { screen, change in
      screens.withLock { $0.append(screen) }
      changes.withLock { $0.append(change) }
    }
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(9))

    #expect(screens.withLock { $0 } == [feed, feed, emptyFeed])
    #expect(changes.withLock { $0 } == [.changed, .unchanged, .changed])
  }
}
