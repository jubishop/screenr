import Foundation

// The `screen` action's response: the view model for one member path, with
// the reader's own profile and unread notification count.
public struct Screen: Decodable, Hashable, Sendable {
  public let user: Person
  // Nil only for a redirect.
  public let unreadNotifications: Int?
  public let content: Content

  public enum Content: Hashable, Sendable {
    case feed(FeedScreen)
    case search(SearchScreen)
    case people(PeopleScreen)
    case invites(InvitesScreen)
    case account(AccountScreen)
    case watchTogether(WatchTogetherScreen)
    case watchTogetherInTheaters(WatchTogetherInTheatersScreen)
    case wantToWatch(WantToWatchScreen)
    case wantToWatchInTheaters(WantToWatchInTheatersScreen)
    case watching(WatchingScreen)
    case recommends(RecommendsScreen)
    case title(TitleScreen)
    case filmography(FilmographyScreen)
    case profile(ProfileScreen)
    // A conversation link resolves to the member path of its entry.
    case redirect(path: String)
    // A screen this build does not know. The app asks the member to update.
    case unknown(kind: String)
  }

  private enum CodingKeys: CodingKey {
    case kind
    case user
    case unreadNotifications
    case url
    case mode
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    user = try container.decode(Person.self, forKey: .user)
    unreadNotifications = try container.decodeIfPresent(Int.self, forKey: .unreadNotifications)
    let kind = try container.decode(String.self, forKey: .kind)
    switch kind {
    case "feed": content = .feed(try FeedScreen(from: decoder))
    case "search": content = .search(try SearchScreen(from: decoder))
    case "people": content = .people(try PeopleScreen(from: decoder))
    case "invites": content = .invites(try InvitesScreen(from: decoder))
    case "account": content = .account(try AccountScreen(from: decoder))
    case "watch-together", "want-to-watch":
      let mode = try container.decodeIfPresent(String.self, forKey: .mode)
      content = try Self.list(kind, mode: mode, from: decoder)
    case "watching": content = .watching(try WatchingScreen(from: decoder))
    case "recommends": content = .recommends(try RecommendsScreen(from: decoder))
    case "title": content = .title(try TitleScreen(from: decoder))
    case "filmography": content = .filmography(try FilmographyScreen(from: decoder))
    case "profile": content = .profile(try ProfileScreen(from: decoder))
    case "redirect": content = .redirect(path: try container.decode(String.self, forKey: .url))
    default: content = .unknown(kind: kind)
    }
  }

  // A Want to watch page or Watch together. At home's payload has no mode,
  // and a mode this build does not know is a screen it does not know.
  private static func list(_ kind: String, mode: String?, from decoder: any Decoder) throws
    -> Content
  {
    switch (kind, mode) {
    case ("watch-together", nil): .watchTogether(try WatchTogetherScreen(from: decoder))
    case ("watch-together", "theaters"):
      .watchTogetherInTheaters(try WatchTogetherInTheatersScreen(from: decoder))
    case ("want-to-watch", nil): .wantToWatch(try WantToWatchScreen(from: decoder))
    case ("want-to-watch", "theaters"):
      .wantToWatchInTheaters(try WantToWatchInTheatersScreen(from: decoder))
    default: .unknown(kind: kind)
    }
  }
}

// The friends feed, at `/`.
public struct FeedScreen: Codable, Hashable, Sendable {
  public let conversations: [FeedItem]
  public let target: LinkTarget?
  // Whether the linked entry or reply is missing or not visible to the viewer.
  public let targetUnavailable: Bool
  // A paged read's window; see `HistoryPage`.
  public let since: String?
  public let older: Bool?
  // Nil from a server without picks.
  public let pickFriends: PickFriends?
}

// A screen whose titles' access follows the viewer's Count free services
// setting, which its wording follows too: whether free and ad-supported
// options from services they haven't saved count. Nil from a server without
// the setting, which counts them.
public protocol FreeServicesSetting {
  var countFreeServices: Bool? { get }
}

extension FreeServicesSetting {
  public var countsFreeServices: Bool { countFreeServices ?? true }
}

// Find a title, at `/search`: all of its tabs.
public struct SearchScreen: Decodable, Hashable, Sendable, FreeServicesSetting {
  public let suggestions: [TitleSuggestion]
  public let recommendations: [FriendsRecommendation]
  // The viewer's saved streaming services.
  public let serviceIds: [String]
  public let countFreeServices: Bool?
  // How many Friends recommend titles pass the read's filters, including
  // those past the list's cap, or nil from a server without the count.
  public let recommendationCount: Int?
  // How many Friends recommend titles a read with finished titles hidden
  // left out because the viewer finished them, or nil for a read that keeps
  // them.
  public let finishedRecommendations: Int?
  // What the viewer's own AI agent recommends to them.
  public let forYou: ForYou

  // What decided each title's access, which a search's results follow too.
  public var savedServices: SavedServices {
    SavedServices(serviceIds: serviceIds, countFreeServices: countFreeServices)
  }
}

// Friends, at `/people`.
public struct PeopleScreen: Decodable, Hashable, Sendable {
  public let connections: [Connection]
  public let blocked: [Person]
  public let suggestions: [PersonSuggestion]
}

// Invitations, at `/invites`.
public struct InvitesScreen: Codable, Hashable, Sendable {
  public let invitations: [Invitation]
}

// Account settings, at `/account`.
public struct AccountScreen: Codable, Hashable, Sendable, FreeServicesSetting {
  // The address that receives sign-in codes, such as the one that confirms
  // account deletion.
  public let email: String?
  public let activityEmail: Bool
  public let pushSettings: PushSettings?
  // Every service a member can save, and the viewer's saved ones.
  public let services: [StreamingService]
  public let serviceIds: [String]
  public let countFreeServices: Bool?
  public let googleEnabled: Bool
  public let googleConnected: Bool
  // Sign in with Apple, which only the app offers. Nil from a server that
  // does not report it yet.
  public let appleEnabled: Bool?
  public let appleConnected: Bool?
  // The member's API key, or nil without one, or from a server that does not
  // report it yet.
  public let apiKey: APIKeyDetails?
}

// What Settings shows of the member's API key: its first characters, and
// when it was made and last used. The whole key shows only when it is made.
public struct APIKeyDetails: Codable, Hashable, Sendable {
  public let start: String
  public let createdAt: Date
  public let lastUsedAt: Date?
}

// Watch together, at `/watch-together?with=<username>`.
public struct WatchTogetherScreen: Decodable, Hashable, Sendable, FreeServicesSetting {
  public let participants: [Person]
  public let viewerHasServices: Bool
  // Whether the two people share any Want to watch title, including movies
  // only in theaters, which At home leaves out, so an empty page can say
  // which is the case. Nil from a server that does not report it yet.
  public let hasSharedTitles: Bool?
  // The viewer's own setting, whichever person's services count.
  public let countFreeServices: Bool?
  // The titles either person saved for the two of them, newest first, which
  // lead the page. Nil from a server without picks.
  public let picks: [PickedTitle<SharedTitle>]?
  // Every title both want to watch, including those also in `picks`.
  public let titles: [SharedTitle]
}

// Watch together In theaters, at
// `/watch-together?with=<username>&mode=theaters`: the movies both people
// want to watch that are in US theaters now, newest shared first, and those
// whose release data could not be loaded. Neither person's services count.
public struct WatchTogetherInTheatersScreen: Decodable, Hashable, Sendable {
  public let participants: [Person]
  // The movies either person saved for the two of them, as At home, with the
  // same release statuses as `titles`.
  public let picks: [PickedTitle<ReleaseTitle>]?
  // Every such movie both want to watch, including those also in `picks`.
  public let titles: [ReleaseTitle]
}

// A profile's Want to watch page, at `/people/<username>/want-to-watch`: all
// of the owner's current Want to watch titles but the movies only in
// theaters, newest first, with the viewer's access to each. The viewer's own
// saved services decide, and the owner's are never sent.
public struct WantToWatchScreen: Decodable, Hashable, Sendable, FreeServicesSetting {
  public let owner: Person
  public let viewerHasServices: Bool
  public let countFreeServices: Bool?
  // Whether the owner has any current Want to watch titles, including movies
  // only in theaters, so an empty page can say which is the case.
  public let hasWantToWatch: Bool
  public let titles: [ProfileListTitle]
}

// A Want to watch page In theaters, at
// `/people/<username>/want-to-watch?mode=theaters`: the owner's movies in US
// theaters now, newest first, and those whose release data could not be
// loaded. No one's services count, so every viewer gets the same list.
public struct WantToWatchInTheatersScreen: Decodable, Hashable, Sendable {
  public let owner: Person
  // Whether the owner has any current Want to watch titles, including shows
  // and movies not in theaters, so an empty page can say which is the case.
  public let hasWantToWatch: Bool
  public let titles: [ReleaseTitle]
}

// A profile's Watching page, at `/people/<username>/watching`: the owner's
// current Watching titles and Caught up shows together, newest first, each
// with its status, and the viewer's access to each, as on the Want to watch
// page.
public struct WatchingScreen: Decodable, Hashable, Sendable, FreeServicesSetting {
  public let owner: Person
  public let viewerHasServices: Bool
  public let countFreeServices: Bool?
  // Whether the owner has any current Watching titles or Caught up shows.
  public let hasWatching: Bool
  public let titles: [ProfileListTitle]
}

// A profile's Recommends page, at `/people/<username>/recommends`: the
// owner's current Recommends, newest first by when each was recommended,
// with the viewer's access to each, as on the Want to watch page.
public struct RecommendsScreen: Decodable, Hashable, Sendable, FreeServicesSetting {
  public let owner: Person
  public let viewerHasServices: Bool
  public let countFreeServices: Bool?
  // Whether the owner recommends any title.
  public let hasRecommends: Bool
  public let titles: [ProfileListTitle]
}

// A title page, at `/titles/<kind>/<TMDB ID>`.
public struct TitleScreen: Codable, Hashable, Sendable {
  public let title: Title
  public let trailer: Trailer?
  public let availability: WatchAvailability
  public let release: TitleRelease?
  public let tmdbScore: TMDBScore?
  // The US content rating, such as "PG-13" or "TV-MA", shown as the server
  // sends it, or nil when the title has none or the server sent no field.
  public let contentRating: String?
  // The path of the title's Rotten Tomatoes page, such as "m/fight_club",
  // or nil when the title has none or the server sent no field.
  public let rottenTomatoesId: String?
  // The cast and crew row's people, in its order. Empty when TMDB credits
  // nobody, and nil when the server sent no field.
  public let credits: [CreditedPerson]?
  public let watch: TitleWatch
  // The viewer's own top 10.
  public let topTen: [TopTenEntry]
  public let conversations: [FeedItem]
  // The mentioned-in cards, newest first, which come apart from the entries
  // so that builds that don't know them show none. Nil from a server without
  // them.
  public let mentionedIn: [MentionCard]?
  public let friends: FriendActivity
  public let target: LinkTarget?
  public let targetUnavailable: Bool
  // The user IDs of the friends the viewer's picks save the title with, newest
  // pick first, and the friends to pick from. Nil from a server without picks.
  public let picks: [String]?
  public let pickFriends: PickFriends?

  // The title's Rotten Tomatoes page, which the title page links to beside
  // the TMDB user score.
  public var rottenTomatoesURL: URL? {
    guard let rottenTomatoesId else { return nil }
    return URL(string: "https://www.rottentomatoes.com/\(rottenTomatoesId)")
  }
}

// A profile, at `/people/<username>`. `conversations` is empty unless the
// viewer can read the person's entries.
public struct ProfileScreen: Decodable, Hashable, Sendable {
  public let profile: Profile
  public let topTen: [TopTenEntry]
  public let conversations: [FeedItem]
  // A paged read's window; see `HistoryPage`.
  public let since: String?
  public let older: Bool?
  // Nil from a server without picks.
  public let pickFriends: PickFriends?
}
