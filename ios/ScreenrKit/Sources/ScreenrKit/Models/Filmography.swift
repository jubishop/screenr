import Foundation

// The page of someone in a title's cast and crew, at
// `/filmography/<TMDB person ID>`: who they are, and the movies and shows they
// acted in, directed, or created. The server chooses both lists and their
// orders.
public struct FilmographyScreen: Decodable, Hashable, Sendable {
  public let person: FilmographyPerson
  // The posters of the titles they are best known for, or empty for someone
  // with few titles.
  public let knownFor: [KnownForTitle]
  // Every title, newest first, then those without a date.
  private let titles: [FilmographyTitle]

  // The titles of the chosen type, in the server's order.
  public func titles(_ filter: TitleKindFilter) -> [FilmographyTitle] {
    titles.filter { filter.includes($0.title) }
  }

  // Why the list shows no titles, or nil while it shows any.
  public func emptyMessage(_ filter: TitleKindFilter) -> String? {
    guard titles(filter).isEmpty else { return nil }
    guard !titles.isEmpty else {
      return "There are no movies or shows to list that \(person.name) acted in, directed, "
        + "or created."
    }
    let kind = filter == .movies ? "movies" : "TV shows"
    return "No \(kind) on this list. Try All to see the other titles."
  }
}

// Someone in a title's cast and crew, by their TMDB person ID. A department,
// such as Acting, a bio, or a photo that TMDB lacks is nil.
public struct FilmographyPerson: Decodable, Hashable, Sendable, Identifiable {
  public let id: Int
  public let name: String
  public let department: String?
  public let biography: String?
  public let photoPath: String?

  public var destination: Destination { .filmography(id: String(id)) }
}

// A poster in a person's Known for row.
public struct KnownForTitle: Decodable, Hashable, Sendable, Identifiable {
  public let id: String
  public let name: String
  public let posterPath: String?

  public var destination: Destination { .title(id: id) }
}

// A title on a person's page, with everything they did on it, such as
// "Director, as Mr. Skip", which is nil when TMDB names no part.
public struct FilmographyTitle: Decodable, Hashable, Sendable, Identifiable {
  public let title: Title
  public let role: String?
  public let tmdbScore: TMDBScore?

  public var id: String { title.id }
  // It names no list as its origin, since the page isn't one of titles to save.
  public var destination: Destination { .title(id: id) }

  private enum CodingKeys: CodingKey {
    case id
    case kind
    case name
    case posterPath
    case releaseDate
    case role
    case tmdbScore
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    // The server sends no overview, which only a title page shows.
    title = Title(
      id: try container.decode(String.self, forKey: .id),
      kind: try container.decode(TitleKind.self, forKey: .kind),
      name: try container.decode(String.self, forKey: .name),
      overview: "",
      posterPath: try container.decodeIfPresent(String.self, forKey: .posterPath),
      releaseDate: try container.decode(String.self, forKey: .releaseDate)
    )
    role = try container.decodeIfPresent(String.self, forKey: .role)
    tmdbScore = try container.decodeIfPresent(TMDBScore.self, forKey: .tmdbScore)
  }
}
