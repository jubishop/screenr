import Foundation
import Testing
import UserNotifications

@testable import ScreenrKit

// Push notifications on this iPhone: asking for permission at the moments the
// app chooses, registering the device token for the signed-in session,
// keeping the app icon's badge on the unread count, and opening a tapped
// notification's item.
@MainActor
@Suite(.timeLimit(.hang))
struct PushNotificationsTests {
  private let target = PushTarget(
    environment: .sandbox,
    topic: "com.artisanalsoftware.Screenr.dev",
    build: 42
  )
  private let token = Data([0x5c, 0xe7, 0xe1, 0xd2, 0x00, 0x0f, 0xa0, 0xff])
  private let hex = "5ce7e1d2000fa0ff"
  private let entry = "e22cb5a7-a2dd-4582-8f62-db3e31f2761b"
  // The session the app launched with, unless a test chooses another.
  private let session: SessionStore
  // The launch's age check, which let the person in unless a test chooses
  // another.
  private let ageCheck: AgeCheck

  init() async throws {
    session = try SessionStore(keychain: InMemoryKeychain(token: "signed-token"))
    ageCheck = AgeCheck(api: RecordingAPI(), session: session)
    await ageCheck.check(using: FakeAgeAssurance(required: .success(false)))
  }

  private func push(
    _ system: RecordingPushSystem,
    api: RecordingAPI = RecordingAPI(["push-device": .success(["ok": true])]),
    session: SessionStore? = nil,
    ageCheck: AgeCheck? = nil
  ) -> (PushNotifications, ShellModel) {
    let shell = ShellModel(api: api, clock: TestClock())
    let push = PushNotifications(
      api: api,
      shell: shell,
      ageCheck: ageCheck ?? self.ageCheck,
      system: system,
      target: target,
      session: session ?? self.session
    )
    return (push, shell)
  }

  private func register(_ token: String) -> RecordingAPI.Sent {
    RecordingAPI.Sent(
      method: .post,
      action: "push-device",
      query: [:],
      body: [
        "action": "register", "token": .string(token), "environment": "sandbox",
        "topic": "com.artisanalsoftware.Screenr.dev", "build": 42,
      ]
    )
  }

  private func remove(_ token: String) -> RecordingAPI.Sent {
    RecordingAPI.Sent(
      method: .post,
      action: "push-device",
      query: [:],
      body: ["action": "remove", "token": .string(token)]
    )
  }

  // MARK: Registration

  @Test func registersTheDeviceTokenOnceTheMemberIsReady() async {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, _) = push(system, api: api)

    await push.memberReady()
    #expect(push.permission == .allowed)
    #expect(system.registrations == 1)
    #expect(api.requests.isEmpty)

    // APNs answers through the app delegate.
    await push.received(token: token)

    #expect(api.requests == [register(hex)])
  }

  @Test func registersEachTokenOncePerSession() async {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, _) = push(system, api: api)
    await push.memberReady()
    await push.received(token: token)

    // Returning to the foreground asks APNs again, which answers the same.
    await push.memberReady()
    await push.received(token: token)
    #expect(api.requests == [register(hex)])
    #expect(system.registrations == 2)

    // A new token replaces the old one.
    await push.received(token: Data([0x01, 0x02]))
    #expect(api.requests == [register(hex), register("0102")])
  }

  @Test func waitsForTheMemberBeforeRegistering() async {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, _) = push(system, api: api)

    await push.received(token: token)
    #expect(api.requests.isEmpty)

    await push.memberReady()
    #expect(api.requests == [register(hex)])
  }

  // The device's earlier registration ended with the session, so the next
  // member registers it again for theirs.
  @Test func registersAgainForTheNextSession() async {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, shell) = push(system, api: api)
    await push.memberReady()
    await push.received(token: token)

    shell.sessionEnded(.signedOut)
    push.sessionEnded()
    await push.received(token: token)
    #expect(api.requests == [register(hex)])
    #expect(system.clearedDeliveries == 1)

    await push.memberReady()
    #expect(api.requests == [register(hex), register(hex)])
  }

  // A registration that finishes after the session ended went with that
  // session, so the next member's return registers the device again.
  @Test func aRegistrationThatFinishesAfterTheSessionEndedDoesNotCountForTheNext() async throws {
    let api = GatedAPI(RecordingAPI(["push-device": .success(["ok": true])]), holding: [1])
    defer { api.open() }
    let system = RecordingPushSystem(.allowed)
    let shell = ShellModel(api: api, clock: TestClock())
    let push = PushNotifications(
      api: api,
      shell: shell,
      ageCheck: ageCheck,
      system: system,
      target: target,
      session: session
    )
    await push.memberReady()
    let registering = Task { await push.received(token: token) }
    try await api.waitForRequests(1)

    shell.sessionEnded(.signedOut)
    push.sessionEnded()
    api.open()
    await finish(registering)
    await push.memberReady()

    #expect(api.requests == [register(hex), register(hex)])
  }

  // A sign-in while the tabs show replaces the member's session, as
  // confirming it's them before deleting the account does. The device's
  // registration belongs to the replaced session, so it registers for the new
  // one at once. A sign-in from the sign-in screen waits for the tabs.
  @Test func registersAtOnceForASessionThatReplacesTheMembers() async throws {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, shell) = push(system, api: api)
    await push.memberReady()
    await push.received(token: token)

    try session.signIn(token: "fresh-token")
    await push.deviceUpdate?.value
    #expect(api.requests == [register(hex), register(hex)])

    shell.sessionEnded(.signedOut)
    push.sessionEnded()
    try session.signIn(token: "next-token")
    await push.deviceUpdate?.value
    #expect(api.requests == [register(hex), register(hex)])
    await push.memberReady()
    #expect(api.requests == [register(hex), register(hex), register(hex)])
  }

  @Test func triesAFailedRegistrationAgainOnTheNextReturn() async {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(
      sequences: ["push-device": [.failure(.offline), .success(["ok": true])]]
    )
    let (push, _) = push(system, api: api)
    await push.memberReady()
    await push.received(token: token)

    await push.memberReady()

    #expect(api.requests == [register(hex), register(hex)])
  }

  @Test func neverRegistersWithoutPermission() async {
    for permission in [PushPermission.undecided, .denied] {
      let system = RecordingPushSystem(permission)
      let api = RecordingAPI(["push-device": .success(["ok": true])])
      let (push, _) = push(system, api: api)

      await push.memberReady()
      await push.received(token: token)

      #expect(push.permission == permission)
      #expect(system.prompts == 0)
      #expect(!api.requests.contains(register(hex)))
    }
  }

  // A member who has not decided gives the app no reason to ask APNs.
  @Test func asksAPNsForNothingBeforeTheMemberDecides() async {
    let system = RecordingPushSystem(.undecided)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, _) = push(system, api: api)

    await push.memberReady()

    #expect(system.registrations == 0)
    #expect(api.requests.isEmpty)
  }

  // After a relaunch, this launch registered nothing, but an earlier launch
  // in the session may have. APNs issues the token even while notifications
  // are off, so the app asks for it and removes the device with it.
  @Test func removesTheDeviceAfterARelaunchWithNotificationsOff() async {
    let system = RecordingPushSystem(.denied)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, _) = push(system, api: api)

    await push.memberReady()
    #expect(system.registrations == 1)
    #expect(api.requests.isEmpty)
    await push.received(token: token)
    #expect(api.requests == [remove(hex)])

    // Each return asks APNs again, and the device stays removed.
    await push.memberReady()
    await push.received(token: token)
    #expect(system.registrations == 2)
    #expect(api.requests == [remove(hex)])

    // Turning notifications on registers the device again.
    system.current = .allowed
    await push.memberReady()
    await push.received(token: token)
    #expect(api.requests == [remove(hex), register(hex)])
  }

  @Test func triesAFailedRemovalAfterARelaunchAgainOnTheNextReturn() async {
    let system = RecordingPushSystem(.denied)
    let api = RecordingAPI(
      sequences: ["push-device": [.failure(.offline), .success(["ok": true])]]
    )
    let (push, _) = push(system, api: api)
    await push.memberReady()
    await push.received(token: token)

    await push.memberReady()
    await push.memberReady()

    #expect(api.requests == [remove(hex), remove(hex)])
  }

  // Turning Screenr's notifications off in iOS Settings while the app ran
  // removes this session's device, so the server stops sending to it.
  @Test func removesTheDeviceWhenNotificationsAreTurnedOff() async {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, _) = push(system, api: api)
    await push.memberReady()
    await push.received(token: token)

    system.current = .denied
    await push.memberReady()
    #expect(push.permission == .denied)
    #expect(api.requests == [register(hex), remove(hex)])

    // Turning them on again registers the device again.
    system.current = .allowed
    await push.memberReady()
    await push.received(token: token)
    #expect(api.requests == [register(hex), remove(hex), register(hex)])
  }

  // A removal that fails leaves the device registered on the server, so the
  // next return tries again.
  @Test func triesAFailedRemovalAgainOnTheNextReturn() async {
    let system = RecordingPushSystem(.allowed)
    let api = RecordingAPI(
      sequences: [
        "push-device": [.success(["ok": true]), .failure(.offline), .success(["ok": true])]
      ]
    )
    let (push, _) = push(system, api: api)
    await push.memberReady()
    await push.received(token: token)
    system.current = .denied

    await push.memberReady()
    await push.memberReady()
    await push.memberReady()

    #expect(api.requests == [register(hex), remove(hex), remove(hex)])
  }

  // MARK: Permission

  @Test func asksOnlyWhileTheMemberHasNotDecided() async {
    let system = RecordingPushSystem(.undecided, answer: .allowed)
    let api = RecordingAPI(["push-device": .success(["ok": true])])
    let (push, _) = push(system, api: api)
    await push.memberReady()
    #expect(system.prompts == 0)

    await push.askForPermission()
    #expect(system.prompts == 1)
    #expect(push.permission == .allowed)
    #expect(system.registrations == 1)
    await push.received(token: token)
    #expect(api.requests == [register(hex)])

    await push.askForPermission()
    #expect(system.prompts == 1)
  }

  @Test func doesNotAskAgainAfterTheMemberDeclined() async {
    let system = RecordingPushSystem(.undecided, answer: .denied)
    let (push, _) = push(system)

    await push.askForPermission()
    await push.askForPermission()

    #expect(system.prompts == 1)
    #expect(push.permission == .denied)
    #expect(system.registrations == 0)
  }

  @Test func readsThePermissionAgainWhenThePromptFails() async {
    let system = RecordingPushSystem(.undecided, answer: nil)
    let (push, _) = push(system)

    await push.askForPermission()

    #expect(system.prompts == 1)
    #expect(push.permission == .undecided)
  }

  @Test func readsThePermissionForSettings() async {
    let system = RecordingPushSystem(.denied)
    let (push, _) = push(system)
    #expect(push.permission == .unknown)

    await push.readPermission()

    #expect(push.permission == .denied)
    #expect(system.registrations == 0)
  }

  // MARK: Badge

  @Test func keepsTheBadgeOnTheUnreadCountTheAppSees() async {
    let system = RecordingPushSystem(.allowed)
    let (push, shell) = push(system)

    shell.setUnreadNotifications(3)
    await push.badgeUpdate?.value
    shell.setUnreadNotifications(3)
    await push.badgeUpdate?.value
    #expect(system.badges == [3])

    // The first count after a return to the foreground sets the badge, which
    // pushes may have changed meanwhile.
    await push.memberReady()
    shell.setUnreadNotifications(3)
    await push.badgeUpdate?.value
    shell.setUnreadNotifications(1)
    await push.badgeUpdate?.value
    #expect(system.badges == [3, 3, 1])

    // The next member starts without one.
    shell.sessionEnded(.signedOut)
    await push.badgeUpdate?.value
    #expect(system.badges == [3, 3, 1, 0])
  }

  @Test func setsTheBadgeFromTheFirstScreenEvenAtZero() async throws {
    let system = RecordingPushSystem(.allowed)
    let (push, shell) = push(system)

    shell.screenLoaded(try screen("screen/feed/empty"))
    await push.badgeUpdate?.value

    #expect(shell.unreadNotifications == 0)
    #expect(system.badges == [0])
  }

  // A session that an extension ended leaves no token, and no end handler
  // runs at the next launch. So a launch without a session clears the last
  // member's badge and the notifications that show their friends' words.
  @Test func clearsTheBadgeAndNotificationsOnALaunchWithoutASession() async throws {
    let system = RecordingPushSystem(.allowed)
    let (push, _) = push(system, session: try SessionStore(keychain: InMemoryKeychain()))

    await push.badgeUpdate?.value

    #expect(system.badges == [0])
    #expect(system.clearedDeliveries == 1)
  }

  @Test func keepsTheBadgeAndNotificationsOnALaunchWithASession() async {
    let system = RecordingPushSystem(.allowed)
    let (push, _) = push(system)

    await push.badgeUpdate?.value

    #expect(system.badges.isEmpty)
    #expect(system.clearedDeliveries == 0)
  }

  // MARK: Taps

  @Test func openingANotificationOpensItsItemAndMarksItRead() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "read-notification": try .fixture("actions/read-notification/default"),
    ])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)
    let refreshes = shell.liveRefreshes

    await push.open(PushTap(notificationID: "19"))

    #expect(
      api.requests == [
        RecordingAPI.Sent(method: .get, action: "notification", query: ["id": "19"], body: nil),
        RecordingAPI.Sent(
          method: .post,
          action: "read-notification",
          query: [:],
          body: ["id": "19"]
        ),
      ]
    )
    #expect(shell.router.selectedTab == .circle)
    #expect(shell.router[stack: .circle] == [.title(id: "tv:201", item: entry, reply: "3")])
    #expect(shell.router.sheet == nil)
    // The screen beneath reads again, which updates the bell's count.
    #expect(shell.liveRefreshes == refreshes + 1)
  }

  @Test func openingNewRecommendationsOpensForYou() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/recommendation"),
      "read-notification": try .fixture("actions/read-notification/recommendation"),
    ])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)

    await push.open(PushTap(notificationID: "28"))

    #expect(shell.router.selectedTab == .find)
    #expect(shell.router.findSearch.destination == .search(tab: .forYou))
    #expect(api.requests.last?.body == ["id": "28"])
  }

  @Test func openingAFriendRequestShowsTheirProfileOverTheBell() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/friend-request"),
      "read-notification": .success(["href": "/people/fay"]),
    ])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)
    // The bell is open over the tabs, which show once a screen names the viewer.
    shell.router.viewerUsername = "alice"
    shell.router.selectedTab = .friends
    shell.router.sheet = .notifications

    await push.open(PushTap(notificationID: "14"))

    #expect(shell.router.sheet == nil)
    #expect(shell.router[stack: .friends] == [.profile(username: "fay")])
    #expect(api.requests.last?.body == ["id": "14"])
  }

  // A notification the member can no longer see, such as after a block,
  // opens the bell instead, and nothing is marked read.
  @Test func openingAHiddenNotificationOpensTheBell() async throws {
    let api = RecordingAPI(["notification": try .fixture("actions/notification/hidden")])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)

    await push.open(PushTap(notificationID: "2"))

    #expect(shell.router.sheet == .notifications)
    #expect(shell.router[stack: .circle].isEmpty)
    #expect(api.requests.map(\.action) == ["notification"])
  }

  @Test func openingANotificationThatFailsToLoadOpensTheBell() async {
    let api = RecordingAPI(["notification": .failure(.offline)])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)

    await push.open(PushTap(notificationID: "19"))

    #expect(shell.router.sheet == .notifications)
    #expect(api.requests.map(\.action) == ["notification"])
  }

  // While signed out or needing an update, the session's phase shows sign-in
  // or the update instead. A read cut short opens nothing either.
  @Test(arguments: [APIError.Kind.signedOut, .updateRequired(minimumBuild: 9), .cancelled])
  func openingANotificationThatCannotLoadNowDoesNothing(_ failure: APIError.Kind) async {
    let api = RecordingAPI(["notification": .failure(failure)])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)

    await push.open(PushTap(notificationID: "19"))

    #expect(shell.router.sheet == nil)
    #expect(shell.router[stack: .circle].isEmpty)
  }

  @Test func openingAPushWithoutANotificationOpensTheBell() async {
    let api = RecordingAPI()
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)

    await push.open(PushTap(notificationID: nil))

    #expect(shell.router.sheet == .notifications)
    #expect(api.requests.isEmpty)
  }

  // A tap while the launch's age check runs, such as one that launched the
  // app, waits for it, as a link waits in the router, and opens its item
  // once the check lets the person in.
  @Test func aTapWaitsForTheAgeCheck() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "read-notification": try .fixture("actions/read-notification/default"),
    ])
    let ageCheck = AgeCheck(api: api, session: session)
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api, ageCheck: ageCheck)
    // Runs once the tap waits.
    let checking = Task {
      let sentWhileChecking = api.requests
      await ageCheck.check(using: FakeAgeAssurance(answers: [.shared(lowerBound: 18)]))
      return sentWhileChecking
    }

    await push.open(PushTap(notificationID: "19"))

    #expect(await checking.value.isEmpty)
    #expect(ageCheck.phase == .allowed)
    #expect(api.requests.map(\.action) == ["notification", "read-notification"])
    #expect(shell.router[stack: .circle] == [.title(id: "tv:201", item: entry, reply: "3")])
  }

  // A tap the age check refuses opens nothing, not even the bell, so a
  // refused app neither reads the notification nor marks it read. It sends
  // only the sign-out of the saved session that refusing a minor or a
  // decline makes.
  @Test(arguments: [AgeCheck.Refusal.minor, .declined, .failed])
  func aTapTheAgeCheckRefusesOpensNothing(_ refusal: AgeCheck.Refusal) async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "read-notification": try .fixture("actions/read-notification/default"),
      "sign-out": .success(["success": true]),
    ])
    let ageCheck = AgeCheck(api: api, session: session)
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api, ageCheck: ageCheck)
    let service = FakeAgeAssurance()
    switch refusal {
    case .minor: service.answers = [.success(.shared(lowerBound: 16))]
    case .declined: service.answers = [.success(.declined)]
    case .failed: service.answers = [.failure(FakeAgeAssurance.Failure())]
    }
    // Runs once the tap waits.
    let checking = Task { await ageCheck.check(using: service) }

    await push.open(PushTap(notificationID: "19"))
    await checking.value
    await push.open(PushTap(notificationID: nil))

    #expect(ageCheck.phase == .refused(refusal))
    #expect(api.requests.map(\.action) == (refusal == .failed ? [] : ["sign-out"]))
    #expect(shell.router.sheet == nil)
    #expect(shell.router[stack: .circle].isEmpty)
  }

  @Test func aFailedReadStillShowsTheItem() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "read-notification": .failure(.server(status: 503)),
    ])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)

    await push.open(PushTap(notificationID: "19"))

    #expect(shell.router[stack: .circle] == [.title(id: "tv:201", item: entry, reply: "3")])
    #expect(api.requests.map(\.action) == ["notification", "read-notification"])
  }

  // MARK: Actions

  private func respond(_ id: String, _ action: String) -> RecordingAPI.Sent {
    RecordingAPI.Sent(
      method: .post,
      action: "respond-friend-request",
      query: [:],
      body: ["id": .string(id), "action": .string(action)]
    )
  }

  private func lookUp(_ id: String) -> RecordingAPI.Sent {
    RecordingAPI.Sent(method: .get, action: "notification", query: ["id": id], body: nil)
  }

  private func markRead(_ id: String) -> RecordingAPI.Sent {
    RecordingAPI.Sent(
      method: .post,
      action: "read-notification",
      query: [:],
      body: ["id": .string(id)]
    )
  }

  private func replying(_ body: String, to comment: String) -> RecordingAPI.Sent {
    RecordingAPI.Sent(
      method: .post,
      action: "comment",
      query: [:],
      body: [
        "conversation": .string(entry), "body": .string(body), "spoiler": false,
        "replyTo": .string(comment),
      ]
    )
  }

  // Accept and Decline answer the request as the bell's buttons do, which
  // also marks it read, and the live screens read again.
  @Test func acceptingOrDecliningAnswersTheFriendRequest() async throws {
    for (response, action) in [(FriendRequestResponse.accept, "accept"), (.decline, "decline")] {
      let api = RecordingAPI([
        "respond-friend-request": try .fixture("actions/respond-friend-request/accept")
      ])
      let (push, shell) = push(RecordingPushSystem(.allowed), api: api)
      let refreshes = shell.liveRefreshes

      await push.perform(.respond(response), notificationID: "14")

      #expect(api.requests == [respond("14", action)])
      #expect(shell.liveRefreshes == refreshes + 1)
      #expect(shell.router.sheet == nil)
      #expect(shell.router[stack: .circle].isEmpty)
    }
  }

  // A request answered elsewhere, withdrawn, or hidden since the push is no
  // longer pending, and the server changes nothing.
  @Test func answeringARequestThatIsNoLongerPendingChangesNothing() async {
    let api = RecordingAPI(["respond-friend-request": .failure(.notFound)])
    let system = RecordingPushSystem(.allowed)
    let (push, shell) = push(system, api: api)
    let refreshes = shell.liveRefreshes

    await push.perform(.respond(.accept), notificationID: "14")

    #expect(api.requests == [respond("14", "accept")])
    #expect(shell.liveRefreshes == refreshes)
    #expect(system.alerts.isEmpty)
  }

  // An answer that fails for a reason that may pass, such as a server error,
  // posts an alert in its place, which opens the request again.
  @Test func aFailedAnswerPostsAnAlertThatOpensTheRequest() async throws {
    for (response, title) in [
      (FriendRequestResponse.accept, "The friend request wasn’t accepted"),
      (.decline, "The friend request wasn’t declined"),
    ] {
      let api = RecordingAPI(["respond-friend-request": .failure(.server(status: 503))])
      let system = RecordingPushSystem(.allowed)
      let (push, _) = push(system, api: api)

      await push.perform(.respond(response), notificationID: "14")

      let alert = try #require(system.alerts.first)
      #expect(system.alerts.count == 1)
      #expect(alert.title == title)
      #expect(alert.body == "The respond-friend-request failed.")
      #expect(PushTap(userInfo: alert.content.userInfo) == PushTap(notificationID: "14"))
    }
  }

  // Reply answers the notification's comment in its conversation, then marks
  // the notification read, since replying shows the member saw it.
  @Test func replyingPostsTheReplyAndMarksTheNotificationRead() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "comment": try .fixture("actions/comment/reply"),
      "read-notification": try .fixture("actions/read-notification/default"),
    ])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)
    let refreshes = shell.liveRefreshes

    await push.perform(.reply("Season 2 is worth it."), notificationID: "19")

    #expect(
      api.requests == [
        lookUp("19"), replying("Season 2 is worth it.", to: "3"), markRead("19"),
      ]
    )
    #expect(shell.liveRefreshes == refreshes + 1)
    // Replying from the notification opens nothing.
    #expect(shell.router.sheet == nil)
    #expect(shell.router[stack: .circle].isEmpty)
  }

  // A reply to a reply answers that reply, which the server files under its
  // first comment.
  @Test func replyingToAReplyAnswersThatReply() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/spoiler"),
      "comment": try .fixture("actions/comment/reply"),
      "read-notification": try .fixture("actions/read-notification/default"),
    ])
    let (push, _) = push(RecordingPushSystem(.allowed), api: api)

    await push.perform(.reply("No spoilers here."), notificationID: "21")

    #expect(
      api.requests == [lookUp("21"), replying("No spoilers here.", to: "5"), markRead("21")]
    )
  }

  // A notification the member can no longer see, such as after a block,
  // gets no reply and stays as it was.
  @Test func replyingToAHiddenNotificationPostsNothing() async throws {
    let api = RecordingAPI(["notification": try .fixture("actions/notification/hidden")])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)
    let refreshes = shell.liveRefreshes

    await push.perform(.reply("Agreed."), notificationID: "2")

    #expect(api.requests == [lookUp("2")])
    #expect(shell.liveRefreshes == refreshes)
  }

  // A reply that fails leaves the notification unread in the bell, where the
  // member can open the conversation and reply again.
  @Test func aFailedReplyLeavesTheNotificationUnread() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "comment": .failure(.offline),
      "read-notification": try .fixture("actions/read-notification/default"),
    ])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)
    let refreshes = shell.liveRefreshes

    await push.perform(.reply("Agreed."), notificationID: "19")

    #expect(api.requests == [lookUp("19"), replying("Agreed.", to: "3")])
    #expect(shell.liveRefreshes == refreshes)
  }

  // A reply that fails for a reason that may pass, such as being offline,
  // posts an alert in its place. Tapping it opens the conversation at the
  // comment, whose feed opens the reply composer with the text as its draft.
  @Test func aFailedReplyPostsAnAlertThatKeepsItsText() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "comment": .failure(.offline),
      "read-notification": try .fixture("actions/read-notification/default"),
    ])
    let system = RecordingPushSystem(.allowed)
    let (push, shell) = push(system, api: api)

    await push.perform(.reply("Agreed."), notificationID: "19")

    let alert = try #require(system.alerts.first)
    #expect(system.alerts.count == 1)
    #expect(alert.title == "Your reply wasn’t posted")
    #expect(alert.body == "The comment failed.")
    let tap = PushTap(userInfo: alert.content.userInfo)
    #expect(tap == PushTap(notificationID: "19", unpostedReply: "Agreed."))

    await push.open(tap)

    #expect(shell.router[stack: .circle] == [.title(id: "tv:201", item: entry, reply: "3")])
    #expect(shell.keptReplies == [.reply(entry: entry, comment: "3"): "Agreed."])
    // The next member never sees it.
    shell.sessionEnded(.signedOut)
    #expect(shell.keptReplies.isEmpty)
  }

  // A reply that fails before the notification loads still keeps its text,
  // since the tap reads the notification again.
  @Test func aReplyWhoseNotificationFailedToLoadPostsAnAlert() async throws {
    let api = RecordingAPI(["notification": .failure(.timedOut)])
    let system = RecordingPushSystem(.allowed)
    let (push, _) = push(system, api: api)

    await push.perform(.reply("Agreed."), notificationID: "19")

    let alert = try #require(system.alerts.first)
    #expect(alert.title == "Your reply wasn’t posted")
    #expect(
      PushTap(userInfo: alert.content.userInfo)
        == PushTap(notificationID: "19", unpostedReply: "Agreed.")
    )
  }

  // The server takes at most 2,000 UTF-16 code units after trimming, so a
  // longer reply is never sent; its alert keeps the text for the composer.
  @Test func aReplyOverTheLimitPostsAnAlertInstead() async throws {
    let api = RecordingAPI()
    let system = RecordingPushSystem(.allowed)
    let (push, _) = push(system, api: api)
    let text = String(repeating: "🎬", count: 1_001)

    await push.perform(
      .reply(" " + String(repeating: "🎬", count: 1_000) + "\n"),
      notificationID: "19"
    )
    #expect(system.alerts.isEmpty)
    await push.perform(.reply(text), notificationID: "19")

    #expect(api.requests.map(\.action) == ["notification"])
    let alert = try #require(system.alerts.first)
    #expect(system.alerts.count == 1)
    #expect(alert.title == "Your reply wasn’t posted")
    #expect(alert.body == "Replies can have up to 2,000 characters.")
    #expect(PushTap(userInfo: alert.content.userInfo).unpostedReply == text)
  }

  @Test func aReplyStillCountsWhenMarkingItReadFails() async throws {
    let api = RecordingAPI([
      "notification": try .fixture("actions/notification/comment"),
      "comment": try .fixture("actions/comment/reply"),
      "read-notification": .failure(.server(status: 503)),
    ])
    let (push, shell) = push(RecordingPushSystem(.allowed), api: api)
    let refreshes = shell.liveRefreshes

    await push.perform(.reply("Agreed."), notificationID: "19")

    #expect(api.requests == [lookUp("19"), replying("Agreed.", to: "3"), markRead("19")])
    #expect(shell.liveRefreshes == refreshes + 1)
  }

  @Test func anEmptyReplyPostsNothing() async {
    let api = RecordingAPI()
    let (push, _) = push(RecordingPushSystem(.allowed), api: api)

    await push.perform(.reply(" \n "), notificationID: "19")

    #expect(api.requests.isEmpty)
  }

  // While signed out, the client sends nothing and the session's phase shows
  // sign-in; the action stops there.
  @Test func actionsWhileSignedOutStopAtTheirFirstRequest() async {
    let api = RecordingAPI([
      "notification": .failure(.signedOut), "respond-friend-request": .failure(.signedOut),
    ])
    let system = RecordingPushSystem(.allowed)
    let (push, _) = push(system, api: api)

    await push.perform(.reply("Agreed."), notificationID: "19")
    await push.perform(.respond(.decline), notificationID: "14")

    #expect(api.requests == [lookUp("19"), respond("14", "decline")])
    #expect(system.alerts.isEmpty)
  }

  @Test func anActionWithoutANotificationSendsNothing() async {
    let api = RecordingAPI()
    let (push, _) = push(RecordingPushSystem(.allowed), api: api)

    await push.perform(.respond(.accept), notificationID: nil)
    await push.perform(.reply("Agreed."), notificationID: nil)

    #expect(api.requests.isEmpty)
  }

  @Test func aPushThatArrivesWhileOpenRefreshesTheScreen() {
    let (push, shell) = push(RecordingPushSystem(.allowed))
    let refreshes = shell.liveRefreshes

    push.arrived()

    #expect(shell.liveRefreshes == refreshes + 1)
  }

  // MARK: Payloads

  // The worker's alert payload names the notification as a string.
  @Test func readsTheNotificationFromThePayload() {
    let userInfo: [AnyHashable: Any] = [
      "aps": [
        "alert": ["body": "New activity on Screenr"], "badge": 3, "sound": "default",
        "mutable-content": 1, "category": "COMMENT", "thread-id": entry,
      ],
      "notificationId": "42",
    ]
    #expect(PushTap(userInfo: userInfo) == PushTap(notificationID: "42"))
    #expect(PushTap(userInfo: ["aps": ["badge": 2]]) == PushTap(notificationID: nil))
    #expect(PushTap(userInfo: ["notificationId": 42]) == PushTap(notificationID: nil))
  }

  // The alert for a reply that did not post says why, offers no actions of
  // its own, and names its notification and the text for the tap.
  @Test func buildsAFailedActionsAlert() {
    let alert = FailedActionAlert(
      notificationID: "19",
      action: .reply("Agreed."),
      error: APIError(kind: .offline, requestID: "request-1")
    )

    #expect(alert.identifier == "failed-action-19")
    let content = alert.content
    #expect(content.title == "Your reply wasn’t posted")
    #expect(content.body == "Could not reach Screenr. Check your connection and try again.")
    #expect(content.categoryIdentifier.isEmpty)
    #expect(
      PushTap(userInfo: content.userInfo) == PushTap(notificationID: "19", unpostedReply: "Agreed.")
    )
  }

  @Test func registersTheWorkersCategories() {
    #expect(PushCategory.allCases.map(\.rawValue) == ["FRIEND_REQUEST", "COMMENT"])
    #expect(
      Set(PushCategory.notificationCategories.map(\.identifier)) == ["FRIEND_REQUEST", "COMMENT"]
    )
  }

  // Friend requests offer Accept and Decline, and comments and replies a
  // Reply field. Each changes data, so iOS asks for the passcode first on a
  // locked phone, and none opens the app.
  @Test func eachCategoryOffersItsActions() throws {
    let friendRequest = PushCategory.friendRequest.notificationCategory.actions
    #expect(friendRequest.map(\.identifier) == ["ACCEPT", "DECLINE"])
    #expect(friendRequest.map(\.title) == ["Accept", "Decline"])
    #expect(
      friendRequest.map(\.options) == [
        [.authenticationRequired], [.authenticationRequired, .destructive],
      ]
    )
    #expect(!friendRequest.contains { $0 is UNTextInputNotificationAction })

    let comment = PushCategory.comment.notificationCategory.actions
    #expect(comment.map(\.identifier) == ["REPLY"])
    let reply = try #require(comment.first as? UNTextInputNotificationAction)
    #expect(reply.title == "Reply")
    #expect(reply.options == [.authenticationRequired])
    #expect(reply.textInputButtonTitle == "Post")
  }

  // The app delegate hands over the chosen action's identifier and, for
  // Reply, the member's text.
  @Test func readsTheChosenAction() {
    #expect(PushAction(identifier: "ACCEPT", text: nil) == .respond(.accept))
    #expect(PushAction(identifier: "DECLINE", text: nil) == .respond(.decline))
    #expect(PushAction(identifier: "REPLY", text: "Agreed.") == .reply("Agreed."))
    #expect(PushAction(identifier: "REPLY", text: nil) == .reply(""))
    #expect(PushAction(identifier: UNNotificationDefaultActionIdentifier, text: nil) == nil)
    #expect(PushAction(identifier: UNNotificationDismissActionIdentifier, text: nil) == nil)
  }

  @Test func readsALaunchTapOnlyInScreenrDev() {
    let arguments = ["Screenr", "-ScreenrPushTap", "19"]
    #expect(PushTap.launch(arguments, variant: .dev) == PushTap(notificationID: "19"))
    #expect(PushTap.launch(arguments, variant: .release) == nil)
    #expect(PushTap.launch(["Screenr"], variant: .dev) == nil)
    #expect(PushTap.launch(["Screenr", "-ScreenrPushTap"], variant: .dev) == nil)
  }
}
