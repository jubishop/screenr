import Foundation
import Testing

@testable import ScreenrKit

// Find a title's search: typing searches once the member pauses, the Search
// key searches at once, and only the newest search shows.
@MainActor
@Suite(.timeLimit(.hang))
struct FindSearchTests {
  let results: Data
  let titles: [ViewingTitle]

  init() throws {
    results = try TestFixtures.body("actions/search/results")
    titles = try FindData.results()
  }

  // Waits for the typing pause to end and for the search it starts.
  private func settle(_ model: FindModel) async {
    if let pause = model.pauseTask { await finish(pause) }
    if let search = model.searchTask { await finish(search) }
  }

  @Test func searchesWhenTypingPauses() async throws {
    let api = FindAPI(["night": .body(results)])
    let clock = TestClock()
    let model = FindModel(api: api, clock: clock)

    model.edit("night")
    try await clock.waitForSleep(until: FindTiming.typingPause)
    #expect(api.sent.isEmpty)
    #expect(model.search == .none)

    clock.advance(by: FindTiming.typingPause)
    await settle(model)

    #expect(api.sent.map(\.query) == [["q": "night"]])
    #expect(model.search == .found("night", titles))
    #expect(model.query == "night")
  }

  @Test func eachKeystrokeRestartsThePause() async throws {
    let api = FindAPI(["nig": .body(results)])
    let clock = TestClock()
    let model = FindModel(api: api, clock: clock)

    model.edit("ni")
    clock.advance(by: .milliseconds(200))
    model.edit("nig")
    try await clock.waitForSleep(until: .milliseconds(550))
    clock.advance(by: .milliseconds(200))
    #expect(api.sent.isEmpty)

    clock.advance(by: .milliseconds(150))
    await settle(model)
    #expect(api.sent.map(\.query) == [["q": "nig"]])
  }

  @Test func theSearchKeySearchesAtOnce() async throws {
    let api = FindAPI(["night": .body(results)])
    let model = FindModel(api: api, clock: TestClock())

    model.edit("  night ")
    model.submit()
    await settle(model)

    #expect(api.sent.map(\.query) == [["q": "night"]])
    #expect(model.search == .found("night", titles))
    #expect(model.pauseTask?.isCancelled == true)
  }

  // Each result's access is the server's for the services saved when it
  // searched and the Count free services setting, so a read with other saved
  // services or the other setting searches again. The results stay until
  // the new ones arrive, and a failed search keeps them.
  @Test func searchesAgainWhenTheSavedServicesChange() async throws {
    let found = try JSONDecoder().decode(JSONValue.self, from: results)
    let api = RecordingAPI(sequences: [
      "search": [.success(found), .success([]), .success(found), .failure(.offline)]
    ])
    let model = FindModel(api: api, clock: TestClock())
    let saved = { (ids: [String], countFree: Bool?) in
      SavedServices(serviceIds: ids, countFreeServices: countFree)
    }
    model.receive(saved(["service:netflix"], true))
    model.edit("night")
    model.submit()
    await settle(model)
    #expect(model.search == .found("night", titles))

    model.receive(saved(["service:netflix"], true))
    model.receive(nil)
    #expect(model.searchTask == nil)

    model.receive(saved(["service:hulu"], true))
    #expect(model.search == .found("night", titles))
    await settle(model)
    #expect(model.search == .found("night", []))
    #expect(model.countsFreeServices)

    model.receive(saved(["service:hulu"], false))
    #expect(!model.countsFreeServices)
    await settle(model)
    #expect(model.search == .found("night", titles))

    model.receive(saved([], false))
    await settle(model)
    #expect(model.search == .found("night", titles))
    #expect(api.requests.map(\.query) == Array(repeating: ["q": "night"], count: 4))
  }

  @Test func theSearchKeyAsksForTwoCharacters() async throws {
    let api = FindAPI([:])
    let model = FindModel(api: api, clock: TestClock())

    model.submit()
    #expect(model.search == .none)
    model.edit("n")
    model.submit()

    #expect(model.search == .tooShort)
    #expect(api.sent.isEmpty)
  }

  @Test func typingOneCharacterShowsTheLists() async throws {
    let api = FindAPI(["night": .body(results)])
    let clock = TestClock()
    let model = FindModel(api: api, clock: clock)
    model.edit("night")
    model.submit()
    await settle(model)

    model.edit("n")
    try await clock.waitForSleep(until: FindTiming.typingPause)
    clock.advance(by: FindTiming.typingPause)
    await settle(model)

    #expect(model.search == .none)
    #expect(api.sent.count == 1)
  }

  @Test func clearingShowsTheListsAndDropsTheSearch() async throws {
    let api = FindAPI(["night": .hang])
    let model = FindModel(api: api, clock: TestClock())
    model.edit("night")
    model.submit()
    #expect(model.search == .searching("night"))
    let search = try #require(model.searchTask)

    model.edit("   ")
    await finish(search)

    #expect(model.search == .none)
    #expect(search.isCancelled)
  }

  @Test func aLateResponseNeverReplacesANewerSearch() async throws {
    let gate = Gate()
    defer { gate.open() }
    let api = FindAPI(["night": .late(results, gate), "harbor": .body(Data("[]".utf8))])
    let model = FindModel(api: api, clock: TestClock())
    model.edit("night")
    model.submit()
    let stale = try #require(model.searchTask)
    try await api.waitForRequests(1)

    model.edit("harbor")
    model.submit()
    await settle(model)
    gate.open()
    await finish(stale)

    #expect(model.search == .found("harbor", []))
  }

  @Test func spacingAroundTheSearchChangesNothing() async throws {
    let api = FindAPI(["night": .body(results)])
    let clock = TestClock()
    let model = FindModel(api: api, clock: clock)
    model.edit("night")
    model.submit()
    await settle(model)

    model.edit("night ")
    clock.advance(by: FindTiming.typingPause)
    await settle(model)

    #expect(api.sent.count == 1)
    #expect(model.query == "night ")
    #expect(model.search == .found("night", titles))
  }

  @Test func theSearchKeyRepeatsTheSearch() async throws {
    let api = FindAPI(["night": .body(results)])
    let model = FindModel(api: api, clock: TestClock())
    model.edit("night")
    model.submit()
    await settle(model)

    model.submit()
    await settle(model)

    #expect(api.sent.count == 2)
  }

  @Test func givesUpAfterTenSeconds() async throws {
    let api = FindAPI(["night": .hang])
    let clock = TestClock()
    let model = FindModel(api: api, clock: clock)
    model.edit("night")
    model.submit()
    try await clock.waitForSleep(until: FindTiming.deadline)

    clock.advance(by: FindTiming.deadline)
    await settle(model)

    #expect(model.search == .failed("night", message: "Search timed out. Please try again."))
  }

  @Test func explainsAFailedSearch() async throws {
    let api = FindAPI(["night": .failure(.server(status: 502))])
    let model = FindModel(api: api, clock: TestClock())
    model.edit("night")
    model.submit()
    await settle(model)

    #expect(
      model.search
        == .failed(
          "night",
          message: "Screenr is temporarily unavailable. Please try again in a moment."
        )
    )
  }

  @Test func cutsTextToTheServersLimit() {
    let model = FindModel(api: FindAPI([:]), clock: TestClock())

    model.edit(String(repeating: "a", count: 119) + "🎬")
    #expect(model.query == String(repeating: "a", count: 119))
    model.edit(String(repeating: "b", count: 130))
    #expect(model.query == String(repeating: "b", count: 120))
  }

  // The router's `findSearch` reaches the model each time Find's root shows,
  // and again with each open of a link, even one that repeats the last.
  @Test func appliesEachOpenOfALinkOnce() async throws {
    let api = FindAPI(["Lost": .body(Data("[]".utf8))])
    let router = Router()
    let model = FindModel(api: api, clock: TestClock())

    model.apply(router.findSearch)
    #expect(model.list == .suggestions)
    #expect(api.sent.isEmpty)

    let link = Destination.search(query: "Lost", tab: .friendsRecommend)
    router.open(link)
    model.apply(router.findSearch)
    await settle(model)
    #expect(model.query == "Lost")
    #expect(model.list == .friendsRecommend)
    #expect(model.search == .found("Lost", []))

    // Showing the screen again keeps what the member changed.
    model.edit("")
    model.list = .suggestions
    model.apply(router.findSearch)
    #expect(model.query == "")
    #expect(model.list == .suggestions)
    #expect(api.sent.count == 1)

    // Opening the same link again shows it again.
    router.open(link)
    model.apply(router.findSearch)
    await settle(model)
    #expect(model.query == "Lost")
    #expect(model.list == .friendsRecommend)
    #expect(model.search == .found("Lost", []))
    #expect(api.sent.count == 2)

    // So does a link with only a tab, such as Open Friends recommend's.
    router.open(.search(tab: .friendsRecommend))
    model.apply(router.findSearch)
    model.list = .suggestions
    router.open(.search(tab: .friendsRecommend))
    model.apply(router.findSearch)
    #expect(model.list == .friendsRecommend)

    router.open(.search(query: "n"))
    model.apply(router.findSearch)
    #expect(model.search == .tooShort)
    router.open(.search())
    model.apply(router.findSearch)
    #expect(model.search == .none)
    #expect(model.query == "")
  }
}

// Friends recommend's one-tap Want to watch.
@MainActor
@Suite(.timeLimit(.hang))
struct FindWantToWatchTests {
  private let saved = Data(#"{"id":"00000000-0000-4000-8000-000000000001"}"#.utf8)

  @Test func savesAndRefreshes() async throws {
    let page = try FindData.page("screen/search/viewer-statuses")
    let title = try #require(page.recommendations.first { $0.id == "movie:102" })
    let api = FindAPI(["activity": .body(saved)])
    let model = FindModel(api: api, clock: TestClock())
    var refreshes = 0

    await model.toggleWantToWatch(title) { refreshes += 1 }

    #expect(refreshes == 1)
    #expect(model.saving == .idle)
    let body: JSONValue = [
      "title": "movie:102", "field": "want_to_watch", "value": true,
      "surface": "friends_recommend",
    ]
    #expect(api.sent == [FindAPI.Sent(action: "activity", query: [:], body: .json(body))])
  }

  @Test func removesASavedTitle() async throws {
    let page = try FindData.page("screen/search/viewer-statuses")
    let title = try #require(page.recommendations.first { $0.id == "movie:101" })
    #expect(title.action == .removeWantToWatch)
    let api = FindAPI(["activity": .body(saved)])
    let model = FindModel(api: api, clock: TestClock())

    await model.toggleWantToWatch(title) {}

    guard case .json(.object(let body))? = api.sent.first?.body else {
      Issue.record("The save sent no JSON body")
      return
    }
    #expect(body["value"] == false)
  }

  @Test func reportsAFailedSave() async throws {
    let page = try FindData.page("screen/search/default")
    let title = try #require(page.recommendations.first { $0.id == "movie:105" })
    let api = FindAPI(["activity": .failure(.offline)])
    let model = FindModel(api: api, clock: TestClock())
    var refreshes = 0

    await model.toggleWantToWatch(title) { refreshes += 1 }

    #expect(refreshes == 0)
    #expect(
      model.saving == .failed("Could not reach Screenr. Check your connection and try again.")
    )
    model.dismissSaveFailure()
    #expect(model.saving == .idle)
  }

  @Test func waitsForTheSaveInFlight() async throws {
    let page = try FindData.page("screen/search/default")
    let title = try #require(page.recommendations.first { $0.id == "movie:105" })
    let api = FindAPI(["activity": .hang])
    let model = FindModel(api: api, clock: TestClock())

    let first = Task { await model.toggleWantToWatch(title) {} }
    defer { first.cancel() }
    try await api.waitForRequests(1)
    #expect(model.saving == .saving("movie:105"))
    await model.toggleWantToWatch(title) {}

    #expect(api.sent.count == 1)
    first.cancel()
    await first.value
  }
}
