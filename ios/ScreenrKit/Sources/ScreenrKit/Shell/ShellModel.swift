import Foundation
import Observation

// The signed-in app around the screens: whether the member can use it yet,
// who they are, the bell's unread count, and the router. The app builds one
// and injects it into the environment; feature screens read it with
// `@Environment(ShellModel.self)`.
@MainActor
@Observable
public final class ShellModel {
  public enum Account: Hashable, Sendable {
    // Reading the friends feed to learn whether setup is done.
    case checking
    // A member, new or existing, who hasn't agreed to the current terms of
    // use, which comes before setup.
    case needsTerms
    // A new member who has not chosen a name and username.
    case needsSetup
    case ready
    // The check failed, such as offline. The app offers Try again, and the
    // check runs again as a live read does; see `checkAccount()`.
    case failed(APIError)
  }

  public let router: Router
  public private(set) var account: Account = .checking
  // The signed-in member, from the latest screen.
  public private(set) var viewer: Person?
  public private(set) var unreadNotifications = 0
  // The bell's badge: the unread count, "99+" past 99 as on the web, or none.
  public var unreadBadge: String? {
    switch unreadNotifications {
    case ...0: nil
    case ...99: String(unreadNotifications)
    default: "99+"
    }
  }
  // Counts the requests for the visible screen to read again, such as when a
  // push notification arrives. Each live screen reads when it changes.
  public private(set) var liveRefreshes = 0
  // Whether the app's scene is active, which live screens poll only while it
  // is. The root view reports it once for every screen, so a screen that
  // appears during a change reads the current value.
  public private(set) var isAppActive = false
  // Results that a screen shows when it next appears, such as "You blocked
  // Ben Ortiz." on Friends after Block closes the profile.
  public private(set) var notices: [Destination: String] = [:]
  // Replies that a notification's Reply did not post, each waiting for the
  // first feed that shows its entry to open its composer with the text.
  @ObservationIgnored private(set) var keptReplies: [ComposerTarget: String] = [:]

  @ObservationIgnored public let api: any ScreenrAPI
  @ObservationIgnored private let clock: any Clock<Duration>
  @ObservationIgnored private let onViewer: @MainActor (Person) -> Void
  @ObservationIgnored private let onScreen: @MainActor (Screen) -> Void
  @ObservationIgnored private var unreadHandlers: [@MainActor (Int) -> Void] = []
  // Counts the sessions that ended, so a read that an ended session started
  // reports nothing when it answers.
  @ObservationIgnored private var endedSessions = 0
  // Counts the account checks that started, so only the newest one's answer
  // applies, such as Try again's over a slower check that ran again.
  @ObservationIgnored private var accountChecks = 0
  // A failed account check's next run, until that run starts its check.
  @ObservationIgnored private(set) var accountRetry: Task<Void, Never>?

  // `onViewer` learns who is signed in each time a new member's first screen
  // loads, such as to name the opaque user ID in error reports. `onScreen`
  // sees every screen that loads, and a screen read again only when it
  // changed, such as for Spotlight.
  public init(
    api: any ScreenrAPI,
    router: Router = Router(),
    clock: any Clock<Duration> = ContinuousClock(),
    onViewer: @escaping @MainActor (Person) -> Void = { _ in },
    onScreen: @escaping @MainActor (Screen) -> Void = { _ in }
  ) {
    self.api = api
    self.router = router
    self.clock = clock
    self.onViewer = onViewer
    self.onScreen = onScreen
  }

  // Reads the friends feed's newest page. A member who hasn't agreed to the
  // current terms gets 403 with the terms code from every screen, which
  // sends them to the agreement, and then a member without a profile gets
  // 403, which sends them to setup. The agreement and setup call this again
  // when they are done.
  //
  // As a live read does, a failed check runs again when the app returns to
  // the foreground, and after a passing failure, such as a timeout or lost
  // network, every three seconds while the app is active. A permanent one
  // waits for Try again or the app's return.
  public func checkAccount() async {
    cancelAccountRetry()
    accountChecks += 1
    let check = accountChecks
    let session = endedSessions
    do throws(APIError) {
      let screen = try await api.send(.screen(path: HistoryWindow.newest.path("/")))
      guard session == endedSessions, check == accountChecks else { return }
      screenLoaded(screen)
      account = .ready
    } catch {
      guard session == endedSessions, check == accountChecks else { return }
      switch error.kind {
      case .forbidden: account = error.asksForTerms ? .needsTerms : .needsSetup
      // The session's phase shows sign-in or the required update.
      case .signedOut, .updateRequired, .cancelled: account = .checking
      default:
        account = .failed(error)
        if !error.isPermanent, isAppActive { retryAccountCheck(after: LiveReadTiming.interval) }
      }
    }
  }

  // Runs the account check again, after `delay` when one is given. A check
  // that starts meanwhile, the app leaving the foreground, or the session
  // ending cancels it.
  private func retryAccountCheck(after delay: Duration? = nil) {
    accountRetry?.cancel()
    accountRetry = Task { [weak self, clock] in
      if let delay {
        do {
          try await clock.sleep(for: delay)
        } catch {
          return
        }
      }
      guard let self, !Task.isCancelled else { return }
      // The check it starts must not cancel itself.
      accountRetry = nil
      await checkAccount()
    }
  }

  private func cancelAccountRetry() {
    accountRetry?.cancel()
    accountRetry = nil
  }

  // The server refused a request until the member agrees to the current
  // terms, such as after the terms changed while the app was open, so the
  // tabs or setup give way to the agreement, as any page does on the web.
  // Agreeing checks the account again, which brings them back. The account
  // check finds out on its own. The app calls this from
  // `SessionStore.onTermsRequired(_:)`.
  public func termsRequired() {
    if account == .ready || account == .needsSetup { account = .needsTerms }
  }

  // The session ended, by signing out or on the server: the member leaves
  // nothing behind for the next one, except a link the router keeps when the
  // server ended the session before the link showed. The app calls this from
  // `SessionStore.onEnd(_:)`.
  public func sessionEnded(_ ending: SessionStore.Ending) {
    endedSessions += 1
    cancelAccountRetry()
    account = .checking
    viewer = nil
    setUnreadNotifications(0)
    notices = [:]
    keptReplies = [:]
    router.sessionEnded(ending)
  }

  // Runs `handler` with every unread count a read reports, changed or not,
  // and with 0 when the session ends, such as to keep the app icon's badge on
  // the count the app sees.
  public func onUnreadCount(_ handler: @escaping @MainActor (Int) -> Void) {
    unreadHandlers.append(handler)
  }

  // A model for a member screen that reports what it loads to the shell and
  // the router while its session lasts, or nil for a destination without a
  // screen.
  public func screenModel(for destination: Destination) -> ScreenModel? {
    guard let path = destination.screenPath else { return nil }
    let session = endedSessions
    return ScreenModel(path: path, paged: destination.pagesHistory, api: api, clock: clock) {
      [weak self] screen, change in
      guard let self, session == endedSessions else { return }
      switch change {
      case .changed:
        screenLoaded(screen)
      // Nothing the screen names changed, but pushes may have moved the badge
      // meanwhile.
      case .unchanged:
        if let unread = screen.unreadNotifications { setUnreadNotifications(unread) }
      }
      router.screenLoaded(destination)
    }
  }

  // Every screen names the reader and their unread notification count.
  public func screenLoaded(_ screen: Screen) {
    let newViewer = viewer?.userId != screen.user.userId
    if viewer != screen.user { viewer = screen.user }
    if newViewer { onViewer(screen.user) }
    if router.viewerUsername != screen.user.username {
      router.viewerUsername = screen.user.username
    }
    if let unread = screen.unreadNotifications { setUnreadNotifications(unread) }
    onScreen(screen)
  }

  // Such as after marking notifications read, or from a push's badge.
  public func setUnreadNotifications(_ count: Int) {
    if unreadNotifications != count { unreadNotifications = count }
    for handler in unreadHandlers { handler(count) }
  }

  // A push notification arrived while the app is open: the visible screen
  // reads again at once.
  public func pushArrived() {
    refreshLiveReads()
  }

  // The visible screen reads again at once, such as after reading
  // notifications, which changes the unread count every screen carries.
  public func refreshLiveReads() {
    liveRefreshes += 1
  }

  // Leaves a result for the screen at `destination`, which shows it until
  // the reader dismisses it or leaves that screen.
  public func leaveNotice(_ message: String, on destination: Destination) {
    notices[destination] = message
  }

  public func dismissNotice(on destination: Destination) {
    if notices[destination] != nil { notices[destination] = nil }
  }

  // Keeps a reply that did not post for the composer `target` names.
  func keepReply(_ text: String, for target: ComposerTarget) {
    keptReplies[target] = text
  }

  // Hands over the kept reply for `target`, once.
  func takeReply(for target: ComposerTarget) -> String? {
    keptReplies.removeValue(forKey: target)
  }

  // A failed account check runs again as the app returns, and one that
  // waits stops as it leaves.
  public func appActivityChanged(_ isActive: Bool) {
    guard isAppActive != isActive else { return }
    isAppActive = isActive
    if !isActive {
      cancelAccountRetry()
    } else if case .failed = account {
      retryAccountCheck()
    }
  }
}
