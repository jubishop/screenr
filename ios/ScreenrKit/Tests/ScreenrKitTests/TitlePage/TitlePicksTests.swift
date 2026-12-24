import Foundation
import Testing

@testable import ScreenrKit

// Our picks for one title: what its button and lists say, and what each
// change sends.
@MainActor
struct TitlePicksTests {
  private let maya = person("maya", "Maya Chen")
  private let otherMaya = person("mayalee", "Maya Chen")
  private let cam = person("cam", "Cam Rivera")
  private let hana = person("hana", "Hana Ito")

  private nonisolated static func person(_ username: String, _ name: String) -> Person {
    Person(userId: "user-\(username)", username: username, displayName: name, photo: nil)
  }

  private func picks(
    _ saved: [Person] = [],
    among friends: [Person],
    last: Person? = nil
  ) throws -> TitlePicks {
    try #require(
      TitlePicks(
        saved.map(\.userId),
        among: PickFriends(friends: friends, lastId: last?.userId)
      )
    )
  }

  private func model(
    _ api: RecordingAPI,
    placement: TitlePageModel.PickPlacement = .page,
    refresh: RefreshCounter = RefreshCounter()
  ) -> TitlePageModel {
    TitlePageModel(api: api, pickPlacement: placement) { await refresh.refresh() }
  }

  // MARK: - Button

  @Test func offersTheFriendsBeforeTheFirstPick() throws {
    let picks = try picks(among: [cam, maya])

    #expect(picks.label == "Watch together")
    #expect(picks.photos.isEmpty)
    #expect(picks.offered == nil)
    #expect(picks.firstStep == .choose)
    #expect(picks.unsaved == [cam, maya])
  }

  @Test func offersTheLastFriendPicked() throws {
    let picks = try picks(among: [maya, cam], last: maya)

    #expect(picks.label == "Watch with Maya Chen")
    #expect(picks.photos == [maya])
    #expect(picks.offered == maya)
    // The arrow beside it.
    #expect(picks.firstStep == .choose)
  }

  // Once saved, the button names one friend or counts several, whoever was
  // picked last, and shows up to three photos, newest pick first.
  @Test func saysWhomTheTitleIsSavedWith() throws {
    let friends = [maya, cam, hana, Self.person("ben", "Ben Ortiz")]
    let one = try picks([cam], among: friends, last: maya)
    #expect(one.label == "With Cam Rivera")
    #expect(one.photos == [cam])
    #expect(one.offered == nil)
    #expect(one.firstStep == .saved)
    #expect(one.unsaved.map(\.username) == ["maya", "hana", "ben"])

    let all = try picks([hana, cam, maya, friends[3]], among: friends, last: maya)
    #expect(all.label == "With 4 friends")
    #expect(all.photos == [hana, cam, maya])
    #expect(all.saved.map(\.username) == ["hana", "cam", "maya", "ben"])
    #expect(all.unsaved.isEmpty)
  }

  // The button names one friend alone, so any other friend with the same
  // name adds the username, saved or not. No other button has one.
  @Test func tellsFriendsWhoShareANameApartOnTheButton() throws {
    let friends = [otherMaya, cam, maya]

    #expect(
      try picks(among: friends, last: otherMaya).label == "Watch with Maya Chen @mayalee"
    )
    #expect(try picks([otherMaya], among: friends).label == "With Maya Chen @mayalee")
    #expect(try picks([maya], among: friends).label == "With Maya Chen @maya")
    #expect(try picks([cam], among: friends).label == "With Cam Rivera")
    #expect(try picks([maya, otherMaya], among: friends).label == "With 2 friends")
    // Only the same name counts.
    let nearly = Self.person("mayac", "maya chen")
    #expect(try picks([maya], among: [maya, nearly]).label == "With Maya Chen")
  }

  // A member with no friends gets no button, nor does one whose server has no
  // picks.
  @Test func offersNothingWithoutFriendsOrPicks() {
    #expect(TitlePicks([], among: PickFriends(friends: [], lastId: nil)) == nil)
    #expect(TitlePicks(nil, among: nil) == nil)
    #expect(TitlePicks(nil, among: PickFriends(friends: [cam], lastId: nil)) == nil)
  }

  // Someone who is no longer a friend shows nowhere, though a read between
  // the two may still name them.
  @Test func leavesOutAnyoneWhoIsNotAFriend() throws {
    let picks = try picks([hana, cam], among: [cam], last: hana)

    #expect(picks.saved == [cam])
    #expect(picks.label == "With Cam Rivera")
  }

  // MARK: - Lists

  // In the list, only friends who are both in it need a username.
  @Test func tellsFriendsWhoShareANameApartInTheSavedList() throws {
    let friends = [maya, otherMaya, cam]
    let both = try picks([otherMaya, cam, maya], among: friends)
    #expect(
      both.saved.map(both.savedName(of:))
        == ["Maya Chen @mayalee", "Cam Rivera", "Maya Chen @maya"]
    )
    let one = try picks([maya, cam], among: friends)
    #expect(one.saved.map(one.savedName(of:)) == ["Maya Chen", "Cam Rivera"])
  }

  @Test func searchesTheFriendsToPickFrom() throws {
    let picks = try picks([hana], among: [cam, hana, maya, otherMaya])

    #expect(picks.choices(matching: " ") == [cam, maya, otherMaya])
    #expect(picks.choices(matching: "chen") == [maya, otherMaya])
    #expect(picks.choices(matching: " MAYAL ") == [otherMaya])
    #expect(picks.choices(matching: "hen").isEmpty)
    // Already saved.
    #expect(picks.choices(matching: "hana").isEmpty)
  }

  @Test func saysWhoSeesAPick() throws {
    let movie = try TitlePageModelTests.header("movie").title
    let show = try TitlePageModelTests.header("tv").title

    #expect(
      TitlePicks.choiceNote(for: movie)
        == "Pick a friend to save this movie for the two of you. Only you and that friend can "
        + "see the pick."
    )
    #expect(TitlePicks.choiceNote(for: show).hasPrefix("Pick a friend to save this show for"))
  }

  // MARK: - Screens

  @Test(arguments: [
    ("full-top-ten", "Watch together"), ("pick-offered", "Watch with Ben Ortiz"),
    ("pick-saved", "With Ben Ortiz"), ("pick-several", "With 2 friends"),
    ("pick-namesakes", "Watch with Alexandria Montgomery-Fitzgerald @cam"),
    ("pick-namesakes-saved", "With Alexandria Montgomery-Fitzgerald @cam"),
    ("pick-namesakes-both", "With 3 friends"),
  ])
  func readsATitlePagesPicks(fixture: String, label: String) throws {
    #expect(try #require(try TitlePageModelTests.header(fixture).picks).label == label)
  }

  @Test func readsAFeedsPicks() throws {
    guard case .feed(let page) = try screen("screen/feed/pick").content else {
      Issue.record("screen/feed/pick is not a feed")
      return
    }
    let labels = page.conversations.compactMap { item -> [String]? in
      guard let header = TitleHeader(item, pickFriends: page.pickFriends) else { return nil }
      return [header.title.name, header.picks?.label ?? "None"]
    }
    #expect(labels.contains(["Night Crossing", "With Ben Ortiz"]))
    #expect(labels.contains(["Winter Garden", "With Cam Rivera"]))
    #expect(labels.contains(["The Quiet Orchard", "Watch with Cam Rivera"]))
  }

  // An older server sends neither field, which still reads.
  @Test func readsATitlePageWithoutPicks() throws {
    let body = try JSONDecoder()
      .decode(JSONValue.self, from: try TestFixtures.body("screen/title/pick-saved"))
    let older = try ScreenrJSON.decoder()
      .decode(
        Screen.self,
        from: try JSONEncoder().encode(body.merging(["picks": .null, "pickFriends": .null]))
      )
    guard case .title(let page) = older.content else {
      Issue.record("Expected a title page")
      return
    }
    #expect(TitleHeader(page, viewer: "user-alice").picks == nil)
  }

  // MARK: - Changes

  // Each change closes the sheet and names the title and the friend, and
  // Watched together sends the member's own day.
  @Test func sendsEachChange() async throws {
    let api = RecordingAPI(["pick": .success(["ok": true])])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let header = try TitlePageModelTests.header("pick-several")
    let ben = try #require(header.picks?.saved.last)

    for change in [PickChange.save, .watched(finishedOn: "2026-12-23"), .remove] {
      model.sheet = .picks
      await model.changePick(change, with: ben, for: header)
      #expect(model.sheet == nil)
    }

    #expect(
      api.requests.map(\.body) == [
        ["title": "movie:105", "target": "user-ben", "change": "save"],
        [
          "title": "movie:105", "target": "user-ben", "change": "watched",
          "finishedOn": "2026-12-23",
        ],
        ["title": "movie:105", "target": "user-ben", "change": "remove"],
      ]
    )
    #expect(refresh.count == 3)
    #expect(model.write == .idle)
  }

  @Test func reportsAFailedChange() async throws {
    let api = RecordingAPI(["pick": .failure(.rejected(status: 404))])
    let refresh = RefreshCounter()
    let model = model(api, refresh: refresh)
    let header = try TitlePageModelTests.header("pick-offered")

    await model.changePick(.save, with: try #require(header.picks?.offered), for: header)

    #expect(model.failure(for: .pick) == "The pick failed.")
    #expect(model.failure(for: .status) == nil)
    #expect(refresh.count == 0)
  }

  // The open sheet keeps up with each read, and closes once the member has
  // no friends left to pick.
  @Test func closesTheSheetWithoutFriends() throws {
    let model = model(RecordingAPI())
    model.sheet = .picks
    model.reconcile(with: try TitlePageModelTests.header("pick-saved"))
    #expect(model.sheet == .picks)
    #expect(model.header?.picks?.firstStep == .saved)
    model.reconcile(with: try TitlePageModelTests.header("pick-offered"))
    #expect(model.sheet == .picks)
    #expect(model.header?.picks?.firstStep == .choose)

    guard case .feed(let page) = try screen("screen/feed/default").content else {
      Issue.record("screen/feed/default is not a feed")
      return
    }
    let entry = try #require(page.conversations.first { $0.titleId != nil })
    model.reconcile(with: try #require(TitleHeader(entry)))
    #expect(model.sheet == nil)
  }

  // A title page has a button of its own, so only a feed entry's status sheet
  // offers its friends.
  @Test func offersPicksInAFeedEntrysStatusSheet() throws {
    let header = try TitlePageModelTests.header("pick-offered")

    #expect(model(RecordingAPI()).statusSheetPicks(header) == nil)
    #expect(
      model(RecordingAPI(), placement: .statusSheet).statusSheetPicks(header) == header.picks
    )
  }
}
