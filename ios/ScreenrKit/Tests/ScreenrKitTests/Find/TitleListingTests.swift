import Foundation
import Testing

@testable import ScreenrKit

// How title lists describe each title and where it streams.
struct TitleListingTests {
  @Test func namesTheKindAndYear() throws {
    let results = try FindData.results()
    #expect(results.map(\.title.kindAndYear) == ["Movie · 2024", "TV show · 2018"])
    let undated: ViewingTitle = try FindData.decode(
      FindData.title("tv:9", "Undated", fields: ["release_date": ""])
    )
    #expect(undated.title.kindAndYear == "TV show")
  }

  // The server decides whether the viewer can watch each title, and which of
  // their saved services offer it.
  @Test func readsTheViewersAccessFromTheServer() throws {
    let cam = try FindData.page("screen/search/viewer-statuses")
    let access = Dictionary(uniqueKeysWithValues: cam.suggestions.map { ($0.id, $0.access) })
    let results = try FindData.results()

    // Alice saved Netflix and Hulu.
    #expect(results.map(\.access) == [.available, .unmatched])
    #expect(results.map(\.matchingServiceIds) == [["service:netflix"], []])
    #expect(access["movie:102"] == .available)
    #expect(access["movie:104"] == .unknown)
    #expect(access["movie:301"] == .unmatched)
    let alice = try FindData.page("screen/search/default")
    #expect(
      alice.recommendations.map(\.matchingServiceIds) == [
        ["service:netflix"], [], ["service:netflix"],
      ]
    )

    // A payload from a server older than this build marks nothing and counts
    // as unknown.
    let older: ViewingTitle = try FindData.decode(
      FindData.title(
        "movie:9",
        "Older",
        fields: ["viewing": FindData.viewing("ok", ["free": ["x"]])]
      )
    )
    #expect(older.access == .unknown)
    #expect(older.matchingServiceIds.isEmpty)
    #expect(older.comingServices.isEmpty)
  }

  @Test func summarizesWhereATitleStreams() throws {
    let cam = try FindData.page("screen/search/viewer-statuses")
    let viewing = Dictionary(uniqueKeysWithValues: cam.suggestions.map { ($0.id, $0.viewing) })
    let night = try #require(try FindData.results().first).viewing

    // A saved service is marked, with no line about it, and only the label says
    // so in words.
    let saved = night.lines(matchingServices: ["service:netflix"])
    #expect(saved == [.offers(.subs, [ListedService(name: "Netflix", saved: true)])])
    #expect(saved.map(\.text) == ["On Netflix"])
    #expect(saved.map(\.label) == ["On Netflix saved service"])
    #expect(night.lines(matchingServices: []).map(\.label) == ["On Netflix"])
    let some = viewing["movie:102"]?.lines(matchingServices: ["service:tubi-tv"])
    #expect(some?.map(\.label) == ["Free on Pluto TV, Tubi TV saved service"])
    #expect(
      viewing["movie:102"]?.lines(matchingServices: []).map(\.text) == ["Free on Pluto TV, Tubi TV"]
    )
    #expect(viewing["movie:104"]?.lines(matchingServices: []) == [.unknown])
    #expect(viewing["movie:301"]?.lines(matchingServices: []) == [.noOptions])

    let stale: TitleViewing = try FindData.decode(FindData.viewing("stale", ["subs": ["Hulu"]]))
    #expect(
      stale.lines(matchingServices: ["Hulu"]).map(\.text) == [
        "On Hulu", "Older availability. Check title details.",
      ]
    )
  }
}

// A title's US release status, as the server worded it for today.
struct TitleReleaseTests {
  private func release(
    _ status: String,
    inTheaters: Bool = false,
    _ upcoming: [(kind: String, label: String)] = []
  ) -> JSONValue {
    [
      "status": .string(status),
      "in_theaters": .bool(inTheaters),
      "upcoming": .array(
        upcoming.map { date in
          ["kind": .string(date.kind), "date": "2026-12-09", "label": .string(date.label)]
        }
      ),
    ]
  }

  @Test func readsTheFixturesReleaseStatus() throws {
    guard case .watchTogether(let together) = try screen("screen/watch-together/default").content,
      case .title(let orchard) = try screen("screen/title/in-theaters").content,
      case .title(let unknown) = try screen("screen/title/unknown-availability").content
    else { throw FeedFixtureError(description: "not the expected screens") }

    let shared = together.titles.map { $0.release?.text }
    #expect(together.titles.map(\.id) == ["movie:104", "movie:103"])
    #expect(shared == [nil, "In theaters · Digital Nov 20"])
    #expect(together.titles.first?.release?.status == .unavailable)
    #expect(orchard.release?.text == "In theaters · Digital Nov 20")
    #expect(orchard.release?.upcoming.map(\.kind) == [.digital])
    #expect(unknown.release?.status == .unavailable)
    #expect(unknown.release?.text == nil)

    let lists = try FindData.page("screen/search/default")
    #expect(lists.suggestions.map { $0.release?.text } == [nil, "Season 2 premieres Nov 4"])
    #expect(lists.recommendations.map { $0.release?.text } == [nil, nil, nil])
    #expect(try FindData.results().map { $0.release?.status } == [.ok, .ok])
  }

  // The server's labels show in its order after In theaters, whatever their
  // kind. Only release data the server could load shows, and a server that
  // sends none shows nothing.
  @Test func showsOnlyTheServersLabels() throws {
    let dates: TitleRelease = try FindData.decode(
      release("ok", [("theatrical", "In theaters Nov 21"), ("streaming_debut", "Streaming Jan 2")])
    )
    #expect(dates.upcoming.map(\.kind) == [.theatrical, .unknown])
    #expect(dates.text == "In theaters Nov 21 · Streaming Jan 2")
    let theaters: TitleRelease = try FindData.decode(release("ok", inTheaters: true))
    #expect(theaters.text == "In theaters")
    let none: TitleRelease = try FindData.decode(release("ok"))
    #expect(none.text == nil)
    let unavailable: TitleRelease = try FindData.decode(
      release("unavailable", inTheaters: true, [("digital", "Digital Dec 9")])
    )
    #expect(unavailable.text == nil)
    let future: TitleRelease = try FindData.decode(release("partial", inTheaters: true))
    #expect(future.status == .unknown)
    #expect(future.text == nil)

    let older: ViewingTitle = try FindData.decode(FindData.title("movie:9", "Older", fields: [:]))
    #expect(older.release == nil)
    let recommendation: FriendsRecommendation = try FindData.decode(
      FindData.recommendation("movie:9", "Older")
    )
    #expect(recommendation.release == nil)
  }
}

// A title page's TMDB user score, as the server rounded it.
struct TMDBScoreTests {
  // The server's whole percentage shows as it is. A payload without a score,
  // or with none, decodes and shows nothing.
  @Test func showsOnlyTheServersScore() throws {
    let body = try JSONDecoder()
      .decode(JSONValue.self, from: TestFixtures.body("screen/title/in-theaters"))
    guard case .object(let fields) = body else {
      throw FeedFixtureError(description: "not an object")
    }
    let scored = { (score: JSONValue?) throws -> String? in
      var fields = fields
      fields["tmdb_score"] = score
      let screen: Screen = try FindData.decode(.object(fields))
      guard case .title(let page) = screen.content else {
        throw FeedFixtureError(description: "not a title page")
      }
      return page.tmdbScore?.text
    }
    #expect(fields["tmdb_score"] == .integer(73))
    #expect(try scored(.integer(73)) == "73%")
    #expect(try scored(.integer(100)) == "100%")
    #expect(try scored(.integer(0)) == "0%")
    #expect(try scored(.null) == nil)
    #expect(try scored(nil) == nil)
  }
}
