import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

@MainActor
@Suite(.timeLimit(.hang))
struct ShellModelTests {
  // The real client against the fixture API.
  private func shell(
    _ scenario: FixtureScenario = FixtureScenario(),
    token: String = FixtureTransport.token,
    clock: TestClock = TestClock()
  ) throws -> (ShellModel, SessionStore) {
    let session = try SessionStore(keychain: InMemoryKeychain(token: token))
    let client = ScreenrClient(
      serverURL: try #require(URL(string: "http://localhost:3000")),
      clientHeader: "ios/1.0/7",
      session: session,
      transport: try FixtureTransport(directory: TestFixtures.directory, scenario: scenario)
    )
    return (ShellModel(api: client, clock: clock), session)
  }

  @Test func readsTheFeedToFindTheViewer() async throws {
    let (shell, _) = try shell()
    #expect(shell.account == .checking)

    await shell.checkAccount()

    #expect(shell.account == .ready)
    #expect(shell.viewer?.username == "alice")
    #expect(shell.router.viewerUsername == "alice")
    #expect(shell.router.root(of: .you) == .profile(username: "alice"))
    #expect(shell.unreadNotifications == 9)
  }

  @Test func sendsAMemberWithoutAProfileToSetup() async throws {
    let (shell, _) = try shell(
      FixtureScenario(viewer: "pat", failure: "errors/incomplete-profile")
    )

    await shell.checkAccount()

    #expect(shell.account == .needsSetup)
    #expect(shell.viewer == nil)
  }

  // The terms come before setup, so a new member who hasn't agreed is asked
  // to agree first, and then to set up a profile.
  @Test func sendsAMemberWhoHasNotAgreedToTheTermsFirst() async throws {
    let (shell, _) = try shell(
      FixtureScenario(viewer: "pat", profile: .pending, terms: .pending)
    )

    await shell.checkAccount()
    #expect(shell.account == .needsTerms)
    #expect(shell.viewer == nil)

    _ = try await shell.api.send(.agreeTerms)
    await shell.checkAccount()
    #expect(shell.account == .needsSetup)
  }

  // A refusal mid-session, such as after the terms changed, replaces the tabs
  // with the agreement, and agreeing brings them back.
  @Test func showsTheAgreementWhenTheTermsChangeWhileReady() async throws {
    let (shell, _) = try shell()
    shell.termsRequired()
    #expect(shell.account == .checking)

    await shell.checkAccount()
    shell.termsRequired()
    #expect(shell.account == .needsTerms)

    await shell.checkAccount()
    #expect(shell.account == .ready)
  }

  // A refusal during setup, such as of the setup request or a photo after
  // the terms changed, replaces setup with the agreement, and agreeing
  // brings setup back.
  @Test func showsTheAgreementWhenTheTermsChangeDuringSetup() async throws {
    let (shell, _) = try shell(FixtureScenario(viewer: "pat", profile: .pending))
    await shell.checkAccount()
    #expect(shell.account == .needsSetup)

    shell.termsRequired()
    #expect(shell.account == .needsTerms)

    _ = try await shell.api.send(.agreeTerms)
    await shell.checkAccount()
    #expect(shell.account == .needsSetup)
  }

  @Test func offersToTryAgainWhenTheCheckFails() async throws {
    let api = ScriptedAPI([.failure(.offline), .screen(try screen("screen/feed/default"))])
    let shell = ShellModel(api: api, clock: TestClock())

    await shell.checkAccount()
    guard case .failed(let error) = shell.account else {
      Issue.record("The failed check left \(shell.account)")
      return
    }
    #expect(error.kind == .offline)

    await shell.checkAccount()
    #expect(shell.account == .ready)
  }

  // As a live read does, the check runs again every three seconds after a
  // passing failure while the app is active, and the failure shows until
  // one succeeds.
  @Test func checksAgainEveryThreeSecondsAfterAPassingFailure() async throws {
    let api = ScriptedAPI([
      .failure(.offline), .failure(.timedOut), .screen(try screen("screen/feed/default")),
    ])
    let clock = TestClock()
    let shell = ShellModel(api: api, clock: clock)
    shell.appActivityChanged(true)

    await shell.checkAccount()
    #expect(failure(of: shell) == .offline)
    let first = try #require(shell.accountRetry)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    await finish(first)
    #expect(failure(of: shell) == .timedOut)

    let second = try #require(shell.accountRetry)
    try await clock.waitForSleep(until: .seconds(6))
    clock.advance(by: .seconds(3))
    await finish(second)
    #expect(shell.account == .ready)
    #expect(shell.accountRetry == nil)
    #expect(clock.sleeping == 0)
    #expect(api.reads.count == 3)
  }

  // In the background the check waits, and it runs again as the app
  // returns. Try again replaces a check that waits.
  @Test func checksAgainOnReturningRatherThanInTheBackground() async throws {
    let api = ScriptedAPI([
      .failure(.offline), .failure(.server(status: 503)), .failure(.offline),
      .screen(try screen("screen/feed/default")),
    ])
    let clock = TestClock()
    let shell = ShellModel(api: api, clock: clock)
    shell.appActivityChanged(true)
    await shell.checkAccount()
    let waiting = try #require(shell.accountRetry)
    try await clock.waitForSleep(until: .seconds(3))

    shell.appActivityChanged(false)
    await finish(waiting)
    #expect(shell.accountRetry == nil)
    #expect(clock.sleeping == 0)

    shell.appActivityChanged(true)
    await finish(try #require(shell.accountRetry))
    #expect(api.reads.count == 2)
    #expect(failure(of: shell) == .server(status: 503))

    let replaced = try #require(shell.accountRetry)
    await shell.checkAccount()
    await finish(replaced)
    #expect(api.reads.count == 3)
    let retry = try #require(shell.accountRetry)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    await finish(retry)
    #expect(shell.account == .ready)
    #expect(api.reads.count == 4)
  }

  // A permanent failure waits for Try again or the app's return, as a live
  // read's does.
  @Test func checksAgainAfterAPermanentFailureOnlyWhenTheAppReturns() async throws {
    let api = ScriptedAPI([
      .failure(.rejected(status: 400)), .screen(try screen("screen/feed/default")),
    ])
    let clock = TestClock()
    let shell = ShellModel(api: api, clock: clock)
    shell.appActivityChanged(true)

    await shell.checkAccount()
    #expect(failure(of: shell) == .rejected(status: 400))
    #expect(shell.accountRetry == nil)

    shell.appActivityChanged(false)
    shell.appActivityChanged(true)
    await finish(try #require(shell.accountRetry))
    #expect(shell.account == .ready)
    #expect(clock.sleeping == 0)
  }

  // A check that waits to run again belongs to the session that failed it.
  @Test func stopsCheckingAgainWhenTheSessionEnds() async throws {
    let api = ScriptedAPI([.failure(.offline)])
    let clock = TestClock()
    let shell = ShellModel(api: api, clock: clock)
    shell.appActivityChanged(true)
    await shell.checkAccount()
    let waiting = try #require(shell.accountRetry)
    try await clock.waitForSleep(until: .seconds(3))

    shell.sessionEnded(.signedOut)
    await finish(waiting)

    #expect(shell.accountRetry == nil)
    #expect(clock.sleeping == 0)
    #expect(api.reads.count == 1)
  }

  // Try again while a check that ran again still waits on a slow network:
  // the newer check's answer stands, so the older one's failure, answering
  // later, leaves the tabs showing.
  @Test func keepsTheNewestAccountChecksAnswer() async throws {
    let api = GatedAPI(
      RecordingAPI(sequences: [
        "screen": [.failure(.offline), .failure(.timedOut), try .fixture("screen/feed/default")]
      ]),
      holding: [2]
    )
    defer { api.open() }
    let clock = TestClock()
    let shell = ShellModel(api: api, clock: clock)
    shell.appActivityChanged(true)
    await shell.checkAccount()
    let retry = try #require(shell.accountRetry)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await api.waitForRequests(2)

    await shell.checkAccount()
    #expect(shell.account == .ready)
    api.open()
    await finish(retry)

    #expect(shell.account == .ready)
    #expect(shell.accountRetry == nil)
    #expect(clock.sleeping == 0)
  }

  private func failure(of shell: ShellModel) -> APIError.Kind? {
    guard case .failed(let error) = shell.account else { return nil }
    return error.kind
  }

  @Test func leavesAnEndedSessionToTheSessionPhase() async throws {
    let api = ScriptedAPI([.failure(.signedOut)])
    let shell = ShellModel(api: api, clock: TestClock())

    await shell.checkAccount()

    #expect(shell.account == .checking)
  }

  @Test func followsTheUnreadCountOfEveryLoadedScreen() async throws {
    let clock = TestClock()
    let (shell, _) = try shell(FixtureScenario(viewer: "nora"), clock: clock)
    await shell.checkAccount()
    #expect(shell.unreadNotifications == 0)
    let model = try #require(shell.screenModel(for: .people))
    #expect(model.path == "/people")

    let alice = try screen("screen/people/default")
    shell.screenLoaded(alice)

    #expect(shell.unreadNotifications == 9)
    #expect(shell.viewer?.username == "alice")
    shell.setUnreadNotifications(2)
    #expect(shell.unreadNotifications == 2)
  }

  // The server counts at most 100 unread notifications, which the bell shows
  // as "99+", as the web's does.
  @Test func labelsTheBellsBadgeWithTheUnreadCountUpTo99() throws {
    let (shell, _) = try shell()
    for (count, badge) in [(0, nil), (1, "1"), (99, "99"), (100, "99+"), (101, "99+")] {
      shell.setUnreadNotifications(count)
      #expect(shell.unreadBadge == badge)
    }
  }

  @Test func makesScreenModelsThatReportToTheShell() async throws {
    let clock = TestClock()
    let (shell, _) = try shell(clock: clock)
    let model = try #require(shell.screenModel(for: .title(id: "tv:201")))

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))

    #expect(model.path == "/titles/tv/201")
    #expect(shell.unreadNotifications == 9)
    #expect(shell.screenModel(for: .join(token: "token")) == nil)
    #expect(shell.screenModel(for: .notFound(path: "/unknown")) == nil)
    // The friends feed and profiles start from their newest page.
    #expect(shell.screenModel(for: .feed(item: "post"))?.path == "/?item=post&before=now")
    #expect(shell.screenModel(for: .profile(username: "ben"))?.path == "/people/ben?before=now")
  }

  // The app names the signed-in member's opaque user ID in error reports.
  @Test func reportsEachNewViewerOnce() async throws {
    let viewers = Mutex<[String]>([])
    let api = ScriptedAPI([
      .screen(try screen("screen/feed/default")), .screen(try screen("screen/people/default")),
      .screen(try screen("screen/feed/empty")),
    ])
    let shell = ShellModel(api: api, clock: TestClock()) { person in
      viewers.withLock { $0.append(person.userId) }
    }

    await shell.checkAccount()
    await shell.checkAccount()
    shell.sessionEnded(.signedOut)
    await shell.checkAccount()

    #expect(viewers.withLock { $0 } == ["user-alice", "user-nora"])
  }

  // Spotlight sees each screen that loads, and a poll only when its screen
  // changed. An unchanged poll still reports the unread count, which keeps
  // the badge on it after pushes moved it while the app was away.
  @Test func reportsEachChangedScreenAndEveryUnreadCount() async throws {
    let seen = Mutex<[String]>([])
    let title = try screen("screen/title/tv")
    let api = ScriptedAPI([
      .screen(try screen("screen/feed/default")), .screen(title), .screen(title),
      .screen(try screen("screen/title/movie")),
    ])
    let clock = TestClock()
    let shell = ShellModel(
      api: api,
      clock: clock,
      onScreen: { screen in
        let name = if case .title(let page) = screen.content { page.title.id } else { "feed" }
        seen.withLock { $0.append(name) }
      }
    )
    let counts = Mutex<[Int]>([])
    shell.onUnreadCount { count in counts.withLock { $0.append(count) } }

    await shell.checkAccount()
    let model = try #require(shell.screenModel(for: .title(id: "tv:201")))
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    clock.advance(by: .seconds(3))
    try await api.waitForReads(3)
    try await clock.waitForSleep(until: .seconds(6))
    clock.advance(by: .seconds(3))
    try await api.waitForReads(4)
    try await clock.waitForSleep(until: .seconds(9))
    model.disappeared()

    #expect(seen.withLock { $0 } == ["feed", "tv:201", "movie:101"])
    #expect(counts.withLock { $0 }.count == 4)
  }

  @Test func followsTheAppsActivity() throws {
    let (shell, _) = try shell()
    #expect(!shell.isAppActive)

    shell.appActivityChanged(true)
    #expect(shell.isAppActive)
    shell.appActivityChanged(false)
    #expect(!shell.isAppActive)
  }

  @Test func asksLiveScreensToRefreshWhenAPushArrives() throws {
    let (shell, _) = try shell()
    let before = shell.liveRefreshes

    shell.pushArrived()

    #expect(shell.liveRefreshes == before + 1)
  }

  // A link that arrives at launch, before the account check names the viewer,
  // opens where it would for a member already using the app.
  @Test(arguments: [
    (Destination.title(id: "tv:201"), AppTab.circle, [Destination.title(id: "tv:201")]),
    (.profile(username: "alice"), .you, []),
    (.wantToWatch(username: "alice"), .you, [.wantToWatch(username: "alice")]),
  ])
  func opensALinkFromLaunchOnceTheAccountCheckNamesTheViewer(
    _ link: Destination,
    in tab: AppTab,
    above path: [Destination]
  ) async throws {
    let (shell, _) = try shell()
    shell.router.open(link)

    await shell.checkAccount()

    #expect(shell.account == .ready)
    #expect(shell.router.selectedTab == tab)
    #expect(shell.router[stack: tab] == path)
  }

  // A member whose saved session expired follows a link. The account check's
  // 401 ends the session, and the link opens once they sign in again.
  @Test(arguments: [
    (Destination.title(id: "tv:201"), AppTab.circle, [Destination.title(id: "tv:201")]),
    (.profile(username: "alice"), .you, []),
    (.wantToWatch(username: "alice"), .you, [.wantToWatch(username: "alice")]),
  ])
  func opensALinkAfterSigningInAgainWhenTheSessionExpired(
    _ link: Destination,
    in tab: AppTab,
    above path: [Destination]
  ) async throws {
    let (shell, session) = try shell(
      FixtureScenario(session: .expired),
      token: FixtureTransport.expiredToken
    )
    session.onEnd { shell.sessionEnded($0) }
    shell.router.open(link)

    await shell.checkAccount()
    #expect(session.phase == .signedOut)
    _ = try await shell.api.send(.signIn(email: "alice@example.test", code: "123456"))
    await shell.checkAccount()

    #expect(shell.account == .ready)
    #expect(shell.router.selectedTab == tab)
    #expect(shell.router[stack: tab] == path)
  }

  // A link whose screen loaded reached the member, so the next sign-in
  // starts at Circle.
  @Test func forgetsALinkWhoseScreenLoadedWhenTheSessionExpires() async throws {
    let clock = TestClock()
    let (shell, _) = try shell(clock: clock)
    await shell.checkAccount()
    shell.router.open(.title(id: "tv:201"))
    let model = try #require(shell.screenModel(for: .title(id: "tv:201")))

    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))
    model.disappeared()
    shell.sessionEnded(.expired)

    #expect(shell.router.paths.values.allSatisfy { $0.isEmpty })
  }

  // A link to the screen already showing reaches the member when that screen
  // reads again, even unchanged.
  @Test func forgetsALinkToTheShowingScreenOnceItReadsAgain() async throws {
    let clock = TestClock()
    let (shell, _) = try shell(clock: clock)
    await shell.checkAccount()
    let model = try #require(shell.screenModel(for: .title(id: "tv:201")))
    model.appeared(appActive: true)
    try await clock.waitForSleep(until: .seconds(3))

    shell.router.open(.title(id: "tv:201"))
    clock.advance(by: .seconds(3))
    try await clock.waitForSleep(until: .seconds(6))
    model.disappeared()
    shell.sessionEnded(.expired)

    #expect(shell.router.paths.values.allSatisfy { $0.isEmpty })
  }

  // A screen can answer just after the session ends, such as the one beneath
  // Settings as the member signs out. It reports nothing to the shell, so the
  // member does not come back.
  @Test func ignoresAScreenThatAnswersAfterTheSessionEnds() async throws {
    let api = GatedAPI(
      RecordingAPI(sequences: [
        "screen": [try .fixture("screen/feed/default"), try .fixture("screen/people/default")]
      ]),
      holding: [2]
    )
    defer { api.open() }
    let clock = TestClock()
    var viewers: [String] = []
    let shell = ShellModel(api: api, clock: clock) { viewers.append($0.userId) }
    await shell.checkAccount()
    let model = try #require(shell.screenModel(for: .people))
    model.appeared(appActive: true)
    try await api.waitForRequests(2)

    shell.sessionEnded(.signedOut)
    api.open()
    try await clock.waitForSleep(until: .seconds(3))

    #expect(shell.viewer == nil)
    #expect(shell.router.viewerUsername == nil)
    #expect(shell.unreadNotifications == 0)
    #expect(viewers == ["user-alice"])
  }

  @Test func ignoresAnAccountCheckThatAnswersAfterTheSessionEnds() async throws {
    let api = GatedAPI(RecordingAPI(["screen": try .fixture("screen/feed/default")]), holding: [1])
    defer { api.open() }
    let shell = ShellModel(api: api, clock: TestClock())
    let check = Task { await shell.checkAccount() }
    try await api.waitForRequests(1)

    shell.sessionEnded(.signedOut)
    api.open()
    await check.value

    #expect(shell.account == .checking)
    #expect(shell.viewer == nil)
    // The next session's check is its own.
    await shell.checkAccount()
    #expect(shell.account == .ready)
  }

  @Test func startsOverWhenTheMemberSignsOut() async throws {
    let (shell, _) = try shell()
    await shell.checkAccount()
    shell.router.open(.title(id: "tv:201"))
    shell.leaveNotice("You blocked Ben Ortiz.", on: .people)

    shell.sessionEnded(.signedOut)

    #expect(shell.notices.isEmpty)
    #expect(shell.account == .checking)
    #expect(shell.viewer == nil)
    #expect(shell.unreadNotifications == 0)
    #expect(shell.router.paths.values.allSatisfy { $0.isEmpty })
    #expect(shell.router.root(of: .you) == nil)
  }

  // A result waits for its screen until the reader dismisses it.
  @Test func keepsANoticeForItsScreen() throws {
    let (shell, _) = try shell()

    shell.leaveNotice("You blocked Ben Ortiz.", on: .people)
    #expect(shell.notices == [.people: "You blocked Ben Ortiz."])
    shell.dismissNotice(on: .feed())
    #expect(shell.notices[.people] == "You blocked Ben Ortiz.")

    shell.dismissNotice(on: .people)
    #expect(shell.notices.isEmpty)
  }
}
