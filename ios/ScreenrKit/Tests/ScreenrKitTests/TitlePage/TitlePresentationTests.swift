import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

// The friend line, viewing options, finished dates, and trailers read and
// behave as on the web.
struct TitlePresentationTests {
  private static func friend(_ name: String, rank: Int? = nil) -> FriendAction {
    FriendAction(userId: "user-\(name)", displayName: name, item: "item-\(name)", rank: rank)
  }

  private static func line(recommended: [FriendAction], wanted: [FriendAction]) -> FriendActivity {
    FriendActivity(recommended: recommended, wantToWatch: wanted)
  }

  @Test func namesRecommendersWithRanksThenWanters() {
    let maya = Self.friend("Maya", rank: 1)
    let sam = Self.friend("Sam")
    let theo = Self.friend("Theo")
    let activity = Self.line(recommended: [maya, sam], wanted: [theo])

    #expect(
      activity.lineParts == [
        .text("Recommended by "), .name(maya), .text(" (#1) and "), .name(sam), .text(" · "),
        .name(theo), .text(" wants to watch"),
      ]
    )
    #expect(activity.sentence == "Recommended by Maya (#1) and Sam · Theo wants to watch")
  }

  // Each group starts its own line, words wrap one at a time, and spaces end
  // the piece before them.
  @Test func splitsTheLineIntoWrappingGroups() {
    let ben = Self.friend("Ben", rank: 1)
    let cam = Self.friend("Cam")
    let dee = Self.friend("Dee")
    let line = Self.line(recommended: [ben], wanted: [cam, dee])

    #expect(
      line.lineGroups == [
        [.word("Recommended "), .word("by "), .name(ben, spaced: true), .word("(#1)")],
        [
          .name(cam, spaced: true), .word("and "), .name(dee, spaced: true), .word("want "),
          .word("to "), .word("watch"),
        ],
      ]
    )
    let eve = Self.friend("Eve")
    let three = Self.line(recommended: [], wanted: [eve, cam, dee])
    #expect(three.lineGroups.count == 1)
    #expect(
      Array(three.lineGroups.joined().prefix(4)) == [
        .name(eve, spaced: false), .word(", "), .name(cam, spaced: false), .word(", "),
      ]
    )
    #expect(Self.line(recommended: [], wanted: []).lineGroups.isEmpty)
  }

  @Test func listsThreeNamesAndCountsTheRest() {
    let people = ["A", "B", "C", "D", "E"].map { Self.friend($0) }
    #expect(
      Self.line(recommended: [], wanted: people).sentence == "A, B, C, and 2 more want to watch"
    )
    #expect(
      Self.line(recommended: Array(people.prefix(3)), wanted: []).sentence
        == "Recommended by A, B, and C"
    )
    #expect(
      Self.line(recommended: [], wanted: Array(people.prefix(2))).sentence
        == "A and B want to watch"
    )
    #expect(Self.line(recommended: [], wanted: []).isEmpty)
    #expect(Self.line(recommended: [], wanted: []).lineParts.isEmpty)
  }

  @Test func readsTheFixturesFriendLine() throws {
    guard case .title(let page) = try screen("screen/title/movie").content else {
      throw FeedFixtureError(description: "not a title page")
    }
    #expect(
      page.friends.sentence == "Recommended by Ben Ortiz (#1) · Cam Rivera wants to watch"
    )
  }

  // The server's US content rating shows as it is. A title without one, or a
  // page from a server that sends no rating, decodes with none.
  @Test func readsTheContentRating() throws {
    guard case .title(let movie) = try screen("screen/title/movie").content,
      case .title(let show) = try screen("screen/title/tv").content,
      case .title(let unrated) = try screen("screen/title/finished-review").content
    else { throw FeedFixtureError(description: "not a title page") }
    #expect(movie.contentRating == "PG-13")
    #expect(show.contentRating == "TV-MA")
    #expect(unrated.contentRating == nil)

    let body = try JSONDecoder()
      .decode(JSONValue.self, from: TestFixtures.body("screen/title/movie"))
    guard case .object(var fields) = body else {
      throw FeedFixtureError(description: "not an object")
    }
    #expect(fields.removeValue(forKey: "content_rating") == "PG-13")
    let older = try ScreenrJSON.decoder()
      .decode(Screen.self, from: JSONEncoder().encode(JSONValue.object(fields)))
    guard case .title(let page) = older.content else {
      throw FeedFixtureError(description: "not a title page")
    }
    #expect(page.title.name == "Night Crossing")
    #expect(page.contentRating == nil)
  }

  // The server's Rotten Tomatoes ID names the title's page there. A title
  // without one, or a page from a server that sends no ID, has no page.
  @Test func linksTheRottenTomatoesPage() throws {
    guard case .title(let movie) = try screen("screen/title/movie").content,
      case .title(let show) = try screen("screen/title/tv").content,
      case .title(let unlinked) = try screen("screen/title/finished-review").content
    else { throw FeedFixtureError(description: "not a title page") }
    #expect(movie.rottenTomatoesId == "m/night_crossing")
    #expect(
      movie.rottenTomatoesURL == URL(string: "https://www.rottentomatoes.com/m/night_crossing")
    )
    #expect(
      show.rottenTomatoesURL == URL(string: "https://www.rottentomatoes.com/tv/harbor_lights")
    )
    #expect(unlinked.rottenTomatoesId == nil)
    #expect(unlinked.rottenTomatoesURL == nil)

    let body = try JSONDecoder()
      .decode(JSONValue.self, from: TestFixtures.body("screen/title/movie"))
    guard case .object(var fields) = body else {
      throw FeedFixtureError(description: "not an object")
    }
    #expect(fields.removeValue(forKey: "rotten_tomatoes_id") == "m/night_crossing")
    let older = try ScreenrJSON.decoder()
      .decode(Screen.self, from: JSONEncoder().encode(JSONValue.object(fields)))
    guard case .title(let page) = older.content else {
      throw FeedFixtureError(description: "not a title page")
    }
    #expect(page.title.name == "Night Crossing")
    #expect(page.rottenTomatoesURL == nil)
  }

  // The cast and crew row shows the server's people as sent: their order,
  // their roles, and who has no photo or no role. A title without anyone, or a
  // page from a server that sends no people, has none.
  @Test func readsTheCastAndCrew() throws {
    guard case .title(let movie) = try screen("screen/title/movie").content,
      case .title(let show) = try screen("screen/title/tv").content,
      case .title(let uncredited) = try screen("screen/title/finished-review").content
    else { throw FeedFixtureError(description: "not a title page") }
    let people = try #require(movie.credits)
    #expect(
      people.map(\.name) == [
        "Ines Calloway", "Katarina Wintersteiger", "Theo Marsh", "Priya Raman", "Owen Blackwood",
        "Mei Tanaka", "Lucas Ferreira",
      ]
    )
    #expect(people.first?.role == "Director, Ferry Pilot")
    #expect(people.first?.photoPath == "/ines-calloway.jpg")
    #expect(people.first?.destination == .filmography(id: "9001"))
    #expect(people.filter { $0.photoPath == nil }.map(\.name) == ["Theo Marsh"])
    #expect(people.filter { $0.role == nil }.map(\.name) == ["Priya Raman"])
    #expect(
      show.credits?.map(\.role) == [
        "Creator", "Creator", "Nell Harrow", "Keeper Tom Abbot", nil, "Sheriff Pike", "Marguerite",
      ]
    )
    #expect(show.credits?.filter { $0.photoPath == nil }.map(\.name) == ["Samuel Oyelaran"])
    #expect(uncredited.credits == [])

    let body = try JSONDecoder()
      .decode(JSONValue.self, from: TestFixtures.body("screen/title/movie"))
    guard case .object(var fields) = body else {
      throw FeedFixtureError(description: "not an object")
    }
    #expect(fields.removeValue(forKey: "credits") != nil)
    let older = try ScreenrJSON.decoder()
      .decode(Screen.self, from: JSONEncoder().encode(JSONValue.object(fields)))
    guard case .title(let page) = older.content else {
      throw FeedFixtureError(description: "not a title page")
    }
    #expect(page.title.name == "Night Crossing")
    #expect(page.credits == nil)
  }

  @Test func explainsMissingAndOldViewingOptions() throws {
    guard case .title(let unknown) = try screen("screen/title/unknown-availability").content,
      case .title(let stale) = try screen("screen/title/stale-availability").content,
      case .title(let current) = try screen("screen/title/full-top-ten").content
    else { throw FeedFixtureError(description: "not a title page") }

    #expect(
      unknown.availability.notice
        == "Viewing options could not be loaded. Please check again later."
    )
    #expect(unknown.availability.emptyMessage == nil)
    #expect(unknown.availability.checkedLabel() == nil)

    #expect(stale.availability.notice == "Could not refresh viewing options.")
    #expect(stale.availability.emptyMessage == nil)
    #expect(
      stale.availability.checkedLabel(
        timeZone: try #require(TimeZone(identifier: "America/Los_Angeles"))
      ) == "Last checked Oct 13, 2026 at 5:00\u{202F}AM PDT."
    )

    #expect(current.availability.notice == nil)
    #expect(current.availability.emptyMessage == nil)
    #expect(current.availability.checkedLabel() == nil)
  }

  @Test func writesCalendarDaysInTheReadersTimeZone() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
    // 3 AM UTC on Oct 14 is still Oct 13 in Pacific time.
    let instant = try #require(ISO8601DateFormatter().date(from: "2026-10-14T03:00:00Z"))

    #expect(CalendarDay.today(now: instant, calendar: calendar) == "2026-10-13")
    let day = try #require(CalendarDay.date(from: "1900-01-01", calendar: calendar))
    #expect(CalendarDay.string(from: day, calendar: calendar) == "1900-01-01")
    #expect(CalendarDay.date(from: "2026-02-30", calendar: calendar) == nil)
    #expect(CalendarDay.date(from: "yesterday", calendar: calendar) == nil)
  }

  // The server stores Gregorian days, so a phone set to another calendar still
  // sends and reads them, and the date picker's range still runs forward.
  @Test(arguments: [
    Calendar.Identifier.buddhist, .japanese, .hebrew, .islamic, .islamicUmmAlQura, .persian,
    .republicOfChina, .chinese,
  ])
  func writesGregorianDaysWhateverTheReadersCalendar(_ identifier: Calendar.Identifier) throws {
    var calendar = Calendar(identifier: identifier)
    calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
    calendar.locale = Locale(identifier: "ar_SA")
    let instant = try #require(ServerTimestamp.date(from: "2026-10-14T03:00:00Z"))

    #expect(CalendarDay.today(now: instant, calendar: calendar) == "2026-10-13")
    let day = try #require(CalendarDay.date(from: "2026-09-21", calendar: calendar))
    #expect(day == ServerTimestamp.date(from: "2026-09-21T07:00:00Z"))
    #expect(CalendarDay.string(from: day, calendar: calendar) == "2026-09-21")
    let earliest = try #require(CalendarDay.date(from: CalendarDay.earliest, calendar: calendar))
    #expect(earliest == ServerTimestamp.date(from: "1900-01-01T08:00:00Z"))
    #expect(earliest < instant)
    #expect(CalendarDay.date(from: "2026-02-30", calendar: calendar) == nil)
  }

  // MARK: - Trailers

  @Test func linksToTheEmbedAndTheVideo() throws {
    let trailer = Trailer(key: "nightCross1", name: "Official Trailer")
    #expect(
      TrailerLinks.embed(trailer)?.absoluteString
        == "https://www.youtube.com/embed/nightCross1"
        + "?playsinline=1&enablejsapi=1&origin=https://screenr.club"
    )
    #expect(
      TrailerLinks.watch(trailer)?.absoluteString
        == "https://www.youtube.com/watch?v=nightCross1"
    )
    #expect(TrailerLinks.page.absoluteString == "https://screenr.club/")
  }

  @Test func loadsThePageAndItsFramesAndOpensOtherLinksOutside() throws {
    let embed = try #require(URL(string: "https://www.youtube.com/embed/k"))
    let channel = try #require(URL(string: "https://www.youtube.com/@screenr"))
    let other = try #require(URL(string: "intent://watch"))
    let loading = TrailerLoading.network

    #expect(loading.decide(TrailerLinks.page, isMainFrame: true) == .load)
    #expect(loading.decide(embed, isMainFrame: false) == .load)
    #expect(loading.decide(channel, isMainFrame: true) == .openOutside(channel))
    #expect(loading.decide(other, isMainFrame: true) == .cancel)
    #expect(loading.decide(nil, isMainFrame: true) == .cancel)
  }

  // Against the fixture API, the player loads the app's own page, and records
  // what that asks for without loading it.
  @Test func recordsAndCancelsEveryLoadAgainstFixtures() throws {
    let embed = try #require(URL(string: "https://www.youtube.com/embed/k"))
    let recorded = RecordedURLs()
    let loading = TrailerLoading.recording { url in recorded.urls.withLock { $0.append(url) } }

    #expect(loading.decide(TrailerLinks.page, isMainFrame: true) == .load)
    #expect(loading.decide(embed, isMainFrame: false) == .cancel)
    #expect(recorded.urls.withLock { $0 } == [embed])
    #expect(loading.playerAPI.hasPrefix("data:"))
  }

  @Test func logsTrailerLoadsInTheFixtureRequestLog() throws {
    let file = FileManager.default.temporaryDirectory
      .appending(path: "trailer-\(UUID().uuidString).log")
    let transport = try FixtureTransport(
      directory: TestFixtures.directory,
      scenario: FixtureScenario(requestLog: file)
    )
    let embed = try #require(URL(string: "https://www.youtube.com/embed/nightCross1"))

    try transport.recordWebLoad(embed)

    #expect(
      try String(contentsOf: file, encoding: .utf8)
        == "WEB https://www.youtube.com/embed/nightCross1\n"
    )
    try FileManager.default.removeItem(at: file)
  }
}

private final class RecordedURLs: Sendable {
  let urls = Mutex<[URL]>([])
}
