import Foundation
import Testing

@testable import ScreenrKit

// The page that lists a person's movies and shows, as the server sends it,
// with the All, Movies, and TV filter and the web's words where it shows no
// titles.
struct FilmographyTests {
  private static func page(_ name: String) throws -> FilmographyScreen {
    guard case .filmography(let page) = try screen("screen/filmography/\(name)").content else {
      throw FixtureError("not a person's page")
    }
    return page
  }

  @Test func readsAPersonsPage() throws {
    let page = try Self.page("actor")
    #expect(page.person.id == 9002)
    #expect(page.person.name == "Katarina Wintersteiger")
    #expect(page.person.department == "Acting")
    #expect(page.person.biography?.hasSuffix("one very patient mapmaker.") == true)
    #expect(page.person.photoPath == "/katarina-wintersteiger.jpg")
    #expect(
      page.knownFor.map(\.name) == [
        "The Mapmaker’s Daughter", "Understudies", "Extraordinary Weather", "Salt Road",
        "Quiet Hours", "Night Crossing", "Polar Station", "The Long Winter",
      ]
    )
    #expect(page.knownFor.first?.id == "movie:403")
    #expect(page.knownFor.filter { $0.posterPath == nil }.map(\.name) == ["Quiet Hours"])

    let titles = page.titles(.all)
    #expect(titles.count == 11)
    let understudies = try #require(titles.first { $0.id == "movie:402" })
    #expect(understudies.title.kind == .movie)
    #expect(understudies.title.kindAndYear == "Movie · 2025")
    #expect(understudies.title.posterPath == "/understudies.jpg")
    #expect(understudies.role == "as Elsa Brandt, Frieda Brandt")
    #expect(understudies.tmdbScore?.text == "68%")
    #expect(titles.first?.tmdbScore == nil)
    #expect(titles.filter { $0.role == nil }.map(\.title.name) == ["Quiet Hours"])
    // TMDB has no date for it.
    #expect(titles.last?.title.kindAndYear == "Movie")
  }

  @Test func readsAPersonWithLittleToShow() throws {
    let few = try Self.page("few-titles")
    #expect(few.person.photoPath == nil)
    #expect(few.person.biography == nil)
    #expect(few.knownFor.isEmpty)
    #expect(few.titles(.all).map(\.role) == ["as Jonas Vale", "as Reporter"])

    let none = try Self.page("no-titles")
    #expect(none.person.department == nil)
    #expect(none.titles(.all).isEmpty)
  }

  // Each type keeps the server's order, newest first.
  @Test func filtersTheTitlesByType() throws {
    let page = try Self.page("actor")
    #expect(
      page.titles(.tv).map(\.title.name) == ["Polar Station", "The Long Winter", "Harbor Patrol"]
    )
    #expect(
      page.titles(.movies).map(\.id)
        == page.titles(.all).map(\.id).filter { $0.hasPrefix("movie:") }
    )
    #expect(page.titles(.movies).count == 8)
  }

  @Test func saysWhyNoTitleShows() throws {
    let actor = try Self.page("actor")
    #expect(TitleKindFilter.allCases.allSatisfy { actor.emptyMessage($0) == nil })

    let director = try Self.page("director")
    #expect(director.titles(.tv).isEmpty)
    #expect(
      director.emptyMessage(.tv)
        == "No TV shows on this list. Try All to see the other titles."
    )
    #expect(director.emptyMessage(.movies) == nil)

    let none = try Self.page("no-titles")
    #expect(
      none.emptyMessage(.all)
        == "There are no movies or shows to list that Wren Adeyemi acted in, directed, or created."
    )
  }

  // Titles open without the list that led there, since no list of titles to
  // save did, so a save reports the title page.
  @Test func opensAndSharesPages() throws {
    let page = try Self.page("actor")
    #expect(page.person.destination == .filmography(id: "9002"))
    #expect(
      page.person.destination.shareURL.absoluteString == "https://screenr.club/filmography/9002"
    )
    #expect(page.titles(.all).first?.destination == .title(id: "tv:401"))
    #expect(page.knownFor.first?.destination == .title(id: "movie:403"))
    #expect(page.knownFor.first?.destination.saveSurface == .title)
  }
}
