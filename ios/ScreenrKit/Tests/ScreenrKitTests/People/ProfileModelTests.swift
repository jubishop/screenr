import Foundation
import Testing

@testable import ScreenrKit

// A profile's relationship actions, as on the web: the visible action, More
// actions with their confirmations, and Block, which leaves for Friends.
@MainActor
@Suite(.timeLimit(.hang))
struct ProfileModelTests {
  private func profile(_ fixture: String) throws -> (Profile, String) {
    let screen = try screen(fixture)
    guard case .profile(let page) = screen.content else {
      throw FeedFixtureError(description: "\(fixture) is not a profile")
    }
    return (page.profile, screen.user.userId)
  }

  private let ben = Person(
    userId: "user-ben",
    username: "ben",
    displayName: "Ben Ortiz",
    photo: nil
  )

  @Test(arguments: [
    ("screen/profile/own", Relationship.own), ("screen/profile/joined", .own),
    ("screen/profile/empty-top-ten", .own), ("screen/profile/friend", .friend),
    ("screen/profile/full-top-ten", .none), ("screen/profile/pending-request", .requestReceived),
    ("screen/profile/sent-request", .requestSent),
  ])
  func readsTheRelationship(_ fixture: String, _ expected: Relationship) throws {
    let (profile, viewer) = try profile(fixture)
    #expect(Relationship(profile, viewer: viewer) == expected)
  }

  @Test func offersEachRelationshipItsActions() {
    #expect(Relationship.own.action == nil)
    #expect(Relationship.own.menu.isEmpty)
    #expect(Relationship.friend.action == .watchTogether)
    #expect(Relationship.friend.menu == [.unfriend, .block])
    #expect(Relationship.requestSent.action?.label == "Cancel friend request")
    #expect(Relationship.requestReceived.action?.label == "Accept friend request")
    #expect(Relationship.none.action?.label == "Send friend request")
    for relationship in [Relationship.requestSent, .requestReceived, .none] {
      #expect(relationship.menu == [.block])
    }
  }

  @Test(arguments: [
    (ProfileAction.sendRequest, "request"), (.acceptRequest, "accept"), (.cancelRequest, "remove"),
  ])
  func sendsTheVisibleActionAndReadsAgain(_ action: ProfileAction, _ sent: String) async {
    let api = RecordingAPI(["relationship": .success(["ok": true])])
    let refreshes = RefreshCounter()
    let model = ProfileModel(shell: ShellModel(api: api)) { await refreshes.refresh() }

    await model.run(action, for: ben)

    #expect(api.requests.map(\.body) == [["target": "user-ben", "action": .string(sent)]])
    #expect(refreshes.count == 1)
    #expect(model.activity == .idle)
  }

  @Test func watchTogetherSendsNothing() async {
    let api = RecordingAPI()
    let model = ProfileModel(shell: ShellModel(api: api)) {}
    await model.run(.watchTogether, for: ben)
    #expect(api.requests.isEmpty)
  }

  @Test func unfriendsOnceConfirmed() async throws {
    let api = RecordingAPI(["relationship": .success(["ok": true])])
    let refreshes = RefreshCounter()
    let model = ProfileModel(shell: ShellModel(api: api)) { await refreshes.refresh() }

    model.ask(.unfriend, about: ben, .friend)
    let confirmation = try #require(model.confirmation)
    #expect(confirmation.title == "Unfriend Ben Ortiz?")
    #expect(
      confirmation.message == "You’ll both lose access to each other’s posts and discussions."
    )
    #expect(confirmation.action == "Unfriend")
    #expect(api.requests.isEmpty)

    await model.confirm(confirmation)

    #expect(api.requests.map(\.body) == [["target": "user-ben", "action": "remove"]])
    #expect(refreshes.count == 1)
    #expect(model.confirmation == nil)
  }

  @Test func cancellingChangesNothing() {
    let api = RecordingAPI()
    let model = ProfileModel(shell: ShellModel(api: api)) {}
    model.ask(.block, about: ben, .none)
    model.cancelConfirmation()
    #expect(model.confirmation == nil)
    #expect(api.requests.isEmpty)
  }

  // A friendship that ended elsewhere no longer offers Unfriend, and a read
  // that keeps it leaves the confirmation open.
  @Test func unfriendClosesWhenTheFriendshipEnds() {
    let model = ProfileModel(shell: ShellModel(api: RecordingAPI())) {}
    model.ask(.unfriend, about: ben, .friend)
    model.reconcile(with: .friend)
    #expect(model.confirmation == .unfriend(ben))
    model.reconcile(with: .none)
    #expect(model.confirmation == nil)
    // Unfriend is only for friends.
    model.ask(.unfriend, about: ben, .requestSent)
    #expect(model.confirmation == nil)
  }

  // Block applies whatever the relationship becomes.
  @Test func blockStaysOpenWhenTheFriendshipEnds() {
    let model = ProfileModel(shell: ShellModel(api: RecordingAPI())) {}
    model.ask(.block, about: ben, .friend)
    model.reconcile(with: .none)
    #expect(model.confirmation == .block(ben, .friend))
  }

  @Test(arguments: [
    (Relationship.friend, "This ends your friendship. "),
    (.requestSent, "This removes the pending friend request. "),
    (.requestReceived, "This removes the pending friend request. "), (.none, ""),
  ])
  func blockSaysWhatItEnds(_ relationship: Relationship, _ effect: String) throws {
    let model = ProfileModel(shell: ShellModel(api: RecordingAPI())) {}
    model.ask(.block, about: ben, relationship)
    let confirmation = try #require(model.confirmation)
    #expect(confirmation.title == "Block Ben Ortiz?")
    #expect(
      confirmation.message
        == effect
        + "You won’t see each other’s profiles, posts, or comments, and neither of you can "
        + "send a friend request until you unblock them."
    )
    #expect(confirmation.action == "Block")
  }

  // Block closes the profile on every tab, with their title lists, Watch
  // together, and anything opened above them, and opens Friends with the
  // result instead of reading a profile that no longer loads.
  @Test func blockLeavesForFriends() async throws {
    let api = RecordingAPI(["relationship": .success(["ok": true])])
    let shell = ShellModel(api: api)
    let refreshes = RefreshCounter()
    let model = ProfileModel(shell: shell) { await refreshes.refresh() }
    shell.router.selectedTab = .circle
    shell.router[stack: .circle] = [.title(id: "tv:201"), .profile(username: "Ben"), .feed()]
    shell.router[stack: .friends] = [
      .watchTogether(with: ["ben"], mode: .inTheaters), .title(id: "movie:101"),
    ]
    shell.router[stack: .you] = [
      .profile(username: "cam"), .watching(username: "cam"), .recommends(username: "Ben"),
      .wantToWatch(username: "BEN", mode: .inTheaters),
    ]
    shell.router[stack: .find] = [
      .wantToWatch(username: "cam"), .title(id: "tv:202"), .watching(username: "ben"),
    ]

    model.ask(.block, about: ben, .friend)
    await model.confirm(try #require(model.confirmation))

    #expect(api.requests.map(\.body) == [["target": "user-ben", "action": "block"]])
    #expect(refreshes.count == 0)
    #expect(model.activity == .leaving)
    #expect(shell.router.selectedTab == .friends)
    #expect(shell.router[stack: .friends] == [])
    #expect(shell.router[stack: .circle] == [.title(id: "tv:201")])
    #expect(shell.router[stack: .you] == [.profile(username: "cam"), .watching(username: "cam")])
    #expect(shell.router[stack: .find] == [.wantToWatch(username: "cam"), .title(id: "tv:202")])
    #expect(shell.notices[.people] == "You blocked Ben Ortiz.")
  }

  // The bell is only on an accepted friend's profile, from a server that
  // reports the setting.
  @Test(arguments: [
    ("screen/profile/friend", true), ("screen/profile/own", nil),
    ("screen/profile/full-top-ten", nil), ("screen/profile/pending-request", nil),
    ("screen/profile/sent-request", nil),
  ])
  func offersTheBellOnlyToAFriend(_ fixture: String, _ expected: Bool?) throws {
    let (profile, viewer) = try profile(fixture)
    let model = ProfileModel(shell: ShellModel(api: RecordingAPI())) {}
    #expect(model.activityNotifications(profile, Relationship(profile, viewer: viewer)) == expected)
  }

  @Test func showsNoBellFromAServerWithoutTheSetting() throws {
    let body = try JSONDecoder()
      .decode(JSONValue.self, from: try TestFixtures.body("screen/profile/friend"))
    guard case .object(var fields) = try #require(body.member("profile")) else {
      throw FeedFixtureError(description: "screen/profile/friend has no profile")
    }
    fields["activity_notifications"] = nil
    let profile = try ScreenrJSON.decoder()
      .decode(Profile.self, from: try JSONEncoder().encode(JSONValue.object(fields)))
    let model = ProfileModel(shell: ShellModel(api: RecordingAPI())) {}

    #expect(profile.activityNotifications == nil)
    #expect(model.activityNotifications(profile, .friend) == nil)
  }

  @Test(arguments: [
    (true, "on", "You’ll be notified about Ben Ortiz’s activity."),
    (false, "off", "You won’t be notified about Ben Ortiz’s activity."),
  ])
  func turnsTheBellOnOrOffAndSaysWhichItDid(
    _ enabled: Bool,
    _ fixture: String,
    _ notice: String
  ) async throws {
    let api = RecordingAPI([
      "activity-notifications": try .fixture("actions/activity-notifications/\(fixture)")
    ])
    let refreshes = RefreshCounter()
    let model = ProfileModel(shell: ShellModel(api: api)) { await refreshes.refresh() }

    await model.setActivityNotifications(enabled, for: ben)

    #expect(
      api.requests == [
        RecordingAPI.Sent(
          method: .post,
          action: "activity-notifications",
          query: [:],
          body: ["target": "user-ben", "enabled": .bool(enabled)]
        )
      ]
    )
    #expect(refreshes.count == 1)
    #expect(model.notice == notice)
    #expect(model.failure == nil)
    #expect(model.activity == .idle)
  }

  // The bell shows the choice being saved until the profile reads again,
  // and every action waits for it.
  @Test func showsTheBellsChoiceUntilTheProfileReadsAgain() async throws {
    let (friend, _) = try profile("screen/profile/friend")
    #expect(friend.activityNotifications == true)
    let api = RecordingAPI([
      "activity-notifications": try .fixture("actions/activity-notifications/off"),
      "relationship": .success(["ok": true]),
    ])
    let reads = AsyncStream<Void>.makeStream()
    let release = AsyncStream<Void>.makeStream()
    defer { release.continuation.finish() }
    let model = ProfileModel(shell: ShellModel(api: api)) {
      reads.continuation.yield()
      for await _ in release.stream { break }
    }

    let saving = Task { await model.setActivityNotifications(false, for: ben) }
    defer { saving.cancel() }
    var started = reads.stream.makeAsyncIterator()
    // The read stream ends early only once the test is cancelled.
    guard await started.next() != nil else { throw CancellationError() }
    #expect(model.activityNotifications(friend, .friend) == false)
    #expect(model.notice == "You won’t be notified about Ben Ortiz’s activity.")
    await model.setActivityNotifications(true, for: ben)
    await model.run(.sendRequest, for: ben)
    model.ask(.unfriend, about: ben, .friend)
    #expect(api.requests.count == 1)
    #expect(model.confirmation == nil)

    release.continuation.yield()
    await finish(saving)
    #expect(model.activity == .idle)
    // The read's value, which the fixture keeps on.
    #expect(model.activityNotifications(friend, .friend) == true)
  }

  @Test func aFailedBellChangeShowsItsMessage() async {
    let api = RecordingAPI(["activity-notifications": .failure(.notFound)])
    let refreshes = RefreshCounter()
    let model = ProfileModel(shell: ShellModel(api: api)) { await refreshes.refresh() }

    await model.setActivityNotifications(true, for: ben)

    #expect(model.failure == "The activity-notifications failed.")
    #expect(model.notice == nil)
    #expect(model.activity == .idle)
    #expect(refreshes.count == 0)
  }

  // The bell's notice stays until another action starts or the friendship
  // ends.
  @Test func theBellsNoticeLastsUntilTheNextActionOrTheFriendshipEnds() async throws {
    let api = RecordingAPI([
      "activity-notifications": try .fixture("actions/activity-notifications/on"),
      "relationship": .success(["ok": true]),
    ])
    let model = ProfileModel(shell: ShellModel(api: api)) {}

    await model.setActivityNotifications(true, for: ben)
    model.reconcile(with: .friend)
    #expect(model.notice == "You’ll be notified about Ben Ortiz’s activity.")
    await model.run(.sendRequest, for: ben)
    #expect(model.notice == nil)

    await model.setActivityNotifications(true, for: ben)
    #expect(model.notice != nil)
    model.reconcile(with: .none)
    #expect(model.notice == nil)
  }

  @Test func aFailedActionShowsItsMessageAndStays() async throws {
    let api = RecordingAPI(["relationship": .failure(.server(status: 503))])
    let shell = ShellModel(api: api)
    shell.router[stack: .friends] = [.profile(username: "ben")]
    let refreshes = RefreshCounter()
    let model = ProfileModel(shell: shell) { await refreshes.refresh() }

    model.ask(.block, about: ben, .friend)
    await model.confirm(try #require(model.confirmation))

    #expect(model.failure == "The relationship failed.")
    #expect(model.activity == .idle)
    #expect(shell.router[stack: .friends] == [.profile(username: "ben")])
    #expect(shell.notices.isEmpty)

    await model.run(.sendRequest, for: ben)
    #expect(model.failure == "The relationship failed.")
    #expect(refreshes.count == 0)
  }
}
