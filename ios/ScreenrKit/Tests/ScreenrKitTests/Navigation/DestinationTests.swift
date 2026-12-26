import Foundation
import ScreenrKit
import Testing

// The shared member paths, which the web's routes read too, and the same
// cases as the web's member route tests, so a destination and the web's route
// agree on every path.
struct DestinationTests {
  // Each shared path reads as the web reads it: the same canonical path, which
  // reads back as the same destination, and the same route.
  @Test func readsTheSharedMemberPathsAsTheWebDoes() throws {
    let cases = try SharedMemberRoutes.cases()
    #expect(!cases.isEmpty)
    for example in cases {
      let destination = Destination(path: example.path)
      #expect(destination.path == example.canonical, "\(example.path)")
      #expect(Destination(path: example.canonical) == destination, "\(example.canonical)")
      #expect(route(of: destination) == example.route, "\(example.path)")
    }
  }

  // The route pattern of each destination's path, or nil for a path that names
  // no screen.
  private func route(of destination: Destination) -> String? {
    switch destination {
    case .feed: "/"
    case .search: "/search"
    case .people: "/people"
    case .invites: "/invites"
    case .account: "/account"
    case .watchTogether: "/watch-together"
    case .title: "/titles/:kind/:id"
    case .filmography: "/filmography/:id"
    case .profile: "/people/:username"
    case .wantToWatch: "/people/:username/want-to-watch"
    case .watching: "/people/:username/watching"
    case .recommends: "/people/:username/recommends"
    case .conversation: "/conversations/:id"
    case .join: "/join/:token"
    case .notFound: nil
    }
  }

  @Test(
    arguments: [
      ("/", Destination.feed()),
      ("/?item=post&reply=answer", .feed(item: "post", reply: "answer")),
      ("/search", .search()),
      ("/search?q=Severance", .search(query: "Severance")),
      ("/search?q=+The%20Office+", .search(query: "The Office")),
      ("/search?tab=friends-recommend", .search(tab: .friendsRecommend)),
      ("/search?q=Lost&tab=friends-recommend", .search(query: "Lost", tab: .friendsRecommend)),
      ("/search?tab=for-you", .search(tab: .forYou)),
      ("/people", .people),
      ("/invites", .invites),
      ("/account?error=access_denied", .account),
      ("/watch-together", .watchTogether(with: [])),
      ("/watch-together?with=ben&with=&with=cam", .watchTogether(with: ["ben", "", "cam"])),
      ("/watch-together?with=ben&mode=theaters", .watchTogether(with: ["ben"], mode: .inTheaters)),
      ("/titles/movie/42", .title(id: "movie:42")),
      ("/titles/tv/7?item=post&reply=answer", .title(id: "tv:7", item: "post", reply: "answer")),
      ("/titles/movie/42?from=suggestion", .title(id: "movie:42", from: .suggestion)),
      ("/titles/movie/42?from=watch_together", .title(id: "movie:42", from: .watchTogether)),
      ("/filmography/31", .filmography(id: "31")),
      ("/filmography/31?item=post&from=for_you", .filmography(id: "31")),
      ("/people/Alice", .profile(username: "Alice")),
      ("/people/a%20b", .profile(username: "a b")),
      ("/people/Alice/want-to-watch", .wantToWatch(username: "Alice")),
      ("/people/a%20b/want-to-watch?item=x", .wantToWatch(username: "a b")),
      (
        "/people/Alice/want-to-watch?mode=theaters",
        .wantToWatch(username: "Alice", mode: .inTheaters)
      ),
      ("/people/Alice/watching", .watching(username: "Alice")),
      ("/people/a%20b/watching?mode=theaters", .watching(username: "a b")),
      ("/people/Alice/recommends", .recommends(username: "Alice")),
      ("/people/a%20b/recommends?services=mine", .recommends(username: "a b")),
      ("/conversations/legacy?reply=old", .conversation(id: "legacy", reply: "old")),
      ("/join/AbC_123-xyz", .join(token: "AbC_123-xyz")),
      ("/?item=&reply=", .feed()),
      ("/search?q=%20%20", .search()),
      ("/search?tab=", .search()),
      ("/search?tab=suggestions", .search()),
      ("/search?tab=Friends-Recommend", .search()),
      ("/titles/movie/42?item=", .title(id: "movie:42")),
      // Only the surfaces that open title pages count; others are ignored.
      ("/titles/movie/42?from=title", .title(id: "movie:42")),
      ("/titles/movie/42?from=friend_entry", .title(id: "movie:42")),
      ("/titles/movie/42?from=nowhere", .title(id: "movie:42")),
      ("/people/alice#friends", .profile(username: "alice")),
    ]
  )
  func namesEachScreenAndItsParameters(path: String, destination: Destination) {
    #expect(Destination(path: path) == destination)
  }

  // At home is the default mode, so only In theaters is named.
  @Test(arguments: ["", "home", "Theaters", "other"])
  func readsAnyOtherModeAsAtHome(mode: String) {
    #expect(
      Destination(path: "/people/alice/want-to-watch?mode=\(mode)")
        == .wantToWatch(username: "alice")
    )
    #expect(
      Destination(path: "/watch-together?with=ben&mode=\(mode)") == .watchTogether(with: ["ben"])
    )
  }

  @Test(
    arguments: [
      "/unknown", "/search/extra", "/watch-together/ben", "/titles/movie", "/titles/movie/42/extra",
      "/filmography", "/filmography/31/extra", "/Filmography/31",
      "/people/alice/friends", "/people/alice/want-to-watch/extra", "/people/alice/Want-To-Watch",
      "/people/alice/watching/extra", "/people/alice/Watching", "/people/alice/recommended",
      "/conversations", "/join", "/join/token/extra", "/login", "/setup",
      "/credits", "/terms", "/privacy", "/api/screenr/screen", "/%E0%A4%A",
    ]
  )
  func rejectsUnknownPathsAndExtraSegments(path: String) {
    guard case .notFound = Destination(path: path) else {
      Issue.record("\(path) names a screen")
      return
    }
  }

  @Test func keepsAnUnknownPathWithoutItsQuery() {
    #expect(Destination(path: "/unknown?item=post") == .notFound(path: "/unknown"))
    #expect(Destination(path: "/%E0%A4%A") == .notFound(path: "/%E0%A4%A"))
  }

  // An invitation link is not a member route, so the shared paths leave it
  // out.
  @Test func keepsOnlyAnInvitationLinksToken() {
    let invitation = Destination(path: "/join/AbC_123-xyz?source=friend")
    #expect(invitation.path == "/join/AbC_123-xyz")
    #expect(Destination(path: invitation.path) == invitation)
  }

  @Test(
    arguments: [
      Destination.feed(), .feed(item: "post"), .feed(item: "post", reply: "answer"),
      .search(), .search(query: "The Office"), .search(query: "Lost", tab: .friendsRecommend),
      .people, .invites, .account, .watchTogether(with: ["ben", "cam"]),
      .watchTogether(with: ["ben"], mode: .inTheaters),
      .title(id: "movie:42"), .title(id: "tv:7", item: "post", reply: "answer"),
      .search(tab: .forYou), .title(id: "movie:42", from: .friendsRecommend),
      .title(id: "movie:42", from: .forYou), .filmography(id: "31"),
      .profile(username: "a b"), .wantToWatch(username: "a b"),
      .wantToWatch(username: "a b", mode: .inTheaters), .watching(username: "a b"),
      .recommends(username: "a b"),
      .conversation(id: "legacy", reply: "old"), .join(token: "AbC_123-xyz"),
      .notFound(path: "/unknown"),
    ]
  )
  func convertsEveryDestinationToAPathAndBack(destination: Destination) {
    #expect(Destination(path: destination.path) == destination)
  }

  @Test(
    arguments: [
      ("https://screenr.club/", Destination.feed()),
      ("https://screenr.club", .feed()),
      ("https://screenr.club/?item=post&reply=answer", .feed(item: "post", reply: "answer")),
      ("https://screenr.club/titles/tv/201?item=post", .title(id: "tv:201", item: "post")),
      ("https://screenr.club/filmography/31", .filmography(id: "31")),
      ("https://Screenr.Club/people/ben#top", .profile(username: "ben")),
      ("https://screenr.club/people/ben/want-to-watch", .wantToWatch(username: "ben")),
      (
        "https://screenr.club/people/ben/want-to-watch?mode=theaters",
        .wantToWatch(username: "ben", mode: .inTheaters)
      ),
      ("https://screenr.club/people/ben/watching", .watching(username: "ben")),
      ("https://screenr.club/people/ben/recommends", .recommends(username: "ben")),
      ("https://screenr.club/search?q=Lost", .search(query: "Lost")),
      ("https://screenr.club/join/AbC_123-xyz", .join(token: "AbC_123-xyz")),
      ("https://screenr.club/conversations/legacy", .conversation(id: "legacy")),
      ("https://screenr.club/unknown", .notFound(path: "/unknown")),
      (
        "screenr-dev://titles/movie/42?item=post&reply=answer",
        .title(
          id: "movie:42",
          item: "post",
          reply: "answer"
        )
      ),
      ("screenr-dev://filmography/31", .filmography(id: "31")),
      ("screenr-dev:///people/ben", .profile(username: "ben")),
      ("screenr-dev://people", .people),
      ("screenr-dev://", .feed()),
      ("screenr-dev://?item=post", .feed(item: "post")),
      ("screenr-dev://watch-together?with=ben", .watchTogether(with: ["ben"])),
      (
        "screenr-dev://watch-together?with=ben&mode=theaters",
        .watchTogether(with: ["ben"], mode: .inTheaters)
      ),
      ("screenr-dev://people/ben/want-to-watch", .wantToWatch(username: "ben")),
      ("screenr-dev://people/ben/watching", .watching(username: "ben")),
      ("screenr-dev://people/ben/recommends", .recommends(username: "ben")),
      ("screenr-dev://join/AbC_123-xyz", .join(token: "AbC_123-xyz")),
    ]
  )
  func opensUniversalLinksAndTheDevScheme(link: String, destination: Destination) throws {
    #expect(Destination(url: try #require(URL(string: link))) == destination)
  }

  @Test(
    arguments: [
      "https://example.com/titles/tv/201", "http://screenr.club/people/ben",
      "https://screenr.club.example.com/people", "https://screenr.club:8443/people/ben",
      "mailto:ben@example.com", "screenr://people",
    ]
  )
  func ignoresOtherLinks(link: String) throws {
    #expect(Destination(url: try #require(URL(string: link))) == nil)
  }

  // Where a title page was opened from matters only to its own Want to watch
  // save, so the screen it reads and the link it shares leave it out.
  @Test func keepsATitlesOriginOutOfItsScreenAndSharedLink() {
    let title = Destination.title(id: "tv:201", item: "post", from: .suggestionRecommendation)
    #expect(title.path == "/titles/tv/201?item=post&from=suggestion_recommendation")
    #expect(title.screenPath == "/titles/tv/201?item=post")
    #expect(title.shareURL.absoluteString == "https://screenr.club/titles/tv/201?item=post")
    #expect(title.saveSurface == .suggestionRecommendation)
    #expect(Destination.title(id: "tv:201").saveSurface == .title)
    #expect(Destination.feed().saveSurface == nil)
  }

  // Find's and Watch together's lists open title pages with the web's
  // `?from=`: a suggestion naming a recommending friend, another suggestion,
  // Friends recommend, For you, and Watch together.
  @Test func opensTitlesFromListsWithTheirSurface() throws {
    guard case .search(let find) = try screen("screen/search/default").content,
      case .search(let past) = try screen("screen/search/for-you-past").content,
      case .watchTogether(let together) = try screen("screen/watch-together/default").content
    else { throw FeedFixtureError(description: "not Find or Watch together") }
    let suggestions = Dictionary(uniqueKeysWithValues: find.suggestions.map { ($0.id, $0) })

    #expect(
      suggestions["movie:105"]?.destination
        == .title(id: "movie:105", from: .suggestionRecommendation)
    )
    #expect(suggestions["tv:204"]?.destination == .title(id: "tv:204", from: .suggestion))
    #expect(
      find.recommendations.first?.destination == .title(id: "movie:101", from: .friendsRecommend)
    )
    #expect(past.forYou.waiting.first?.destination == .title(id: "tv:202", from: .forYou))
    #expect(past.forYou.past.first?.destination == .title(id: "movie:104", from: .forYou))
    #expect(past.forYou.past.first?.destination.path == "/titles/movie/104?from=for_you")
    #expect(together.titles.first?.destination == .title(id: "movie:104", from: .watchTogether))
    #expect(together.titles.first?.destination.path == "/titles/movie/104?from=watch_together")
  }

  // A list's mode is part of the screen it reads and the link it shares.
  // Switching modes keeps the list's owner or participants.
  @Test func switchesAListsMode() {
    let theaters = Destination.wantToWatch(username: "ben", mode: .inTheaters)
    #expect(theaters.screenPath == "/people/ben/want-to-watch?mode=theaters")
    #expect(
      theaters.shareURL.absoluteString
        == "https://screenr.club/people/ben/want-to-watch?mode=theaters"
    )
    #expect(theaters.listMode == .inTheaters)
    #expect(theaters.inMode(.atHome) == .wantToWatch(username: "ben"))
    #expect(Destination.wantToWatch(username: "ben").listMode == .atHome)

    let together = Destination.watchTogether(with: ["ben"])
    #expect(together.listMode == .atHome)
    #expect(together.inMode(.inTheaters) == .watchTogether(with: ["ben"], mode: .inTheaters))
    #expect(together.inMode(.inTheaters).screenPath == "/watch-together?with=ben&mode=theaters")

    // Other screens have no modes.
    #expect(Destination.profile(username: "ben").listMode == nil)
    #expect(Destination.watching(username: "ben").listMode == nil)
    #expect(
      Destination.recommends(username: "ben").inMode(.inTheaters) == .recommends(username: "ben")
    )
    #expect(Destination.profile(username: "ben").inMode(.inTheaters) == .profile(username: "ben"))
    #expect(Destination.ListMode.allCases.map(\.label) == ["At home", "In theaters"])
  }

  @Test func sharesScreenrClubLinks() {
    #expect(
      Destination.title(id: "tv:201", item: "post").shareURL.absoluteString
        == "https://screenr.club/titles/tv/201?item=post"
    )
    #expect(Destination.feed().shareURL.absoluteString == "https://screenr.club/")
    #expect(
      Destination.profile(username: "a b").shareURL.absoluteString
        == "https://screenr.club/people/a%20b"
    )
    #expect(
      Destination.search(query: "The Office").shareURL.absoluteString
        == "https://screenr.club/search?q=The+Office"
    )
  }

  @Test(
    arguments: [
      (Destination.feed(), "Your circle"), (.feed(item: "post"), "Your circle"),
      (.search(query: "Lost"), "Find a title"), (.people, "Friends"),
      (.invites, "Invite friends"), (.account, "Settings"),
      (.watchTogether(with: ["ben"]), "Watch together"),
      (.wantToWatch(username: "ben"), "Want to watch"),
      (.wantToWatch(username: "ben", mode: .inTheaters), "Want to watch"),
      (.watching(username: "ben"), "Watching"), (.recommends(username: "ben"), "Recommends"),
      (.watchTogether(with: ["ben"], mode: .inTheaters), "Watch together"),
      (.conversation(id: "legacy"), "Conversation"),
      (.notFound(path: "/unknown"), "Page not found"),
      (.title(id: "movie:42"), "Movie"), (.title(id: "tv:7"), "TV show"),
      (.filmography(id: "31"), "Movies and shows"),
      (.profile(username: "a b"), "@a b"), (.join(token: "token"), "Invitation"),
    ]
  )
  func namesEachPageBeforeItLoads(destination: Destination, name: String) {
    #expect(destination.pageName(for: nil) == name)
  }

  @Test func namesTitlesAndPeopleFromTheirScreens() throws {
    let title = try screen("screen/title/movie")
    let profile = try screen("screen/profile/friend")
    let filmography = try screen("screen/filmography/actor")
    guard case .title(let page) = title.content, case .profile(let person) = profile.content
    else {
      Issue.record("The fixtures are not a title and a profile")
      return
    }

    #expect(Destination.title(id: page.title.id).pageName(for: title) == page.title.name)
    #expect(
      Destination.profile(username: person.profile.person.username).pageName(for: profile)
        == person.profile.person.displayName
    )
    #expect(
      Destination.filmography(id: "9002").pageName(for: filmography) == "Katarina Wintersteiger"
    )
    // Another screen's data never names the page.
    #expect(Destination.title(id: "tv:7").pageName(for: profile) == "TV show")
    #expect(Destination.profile(username: "alice").pageName(for: title) == "@alice")
    #expect(Destination.filmography(id: "9002").pageName(for: title) == "Movies and shows")
  }

  // A profile's title lists read their own screens, as a universal link and
  // a Dev link name them, rather than showing Page not found.
  @Test(arguments: [
    ("want-to-watch", "Want to watch"), ("watching", "Watching"), ("recommends", "Recommends"),
  ])
  func opensAProfilesTitleList(list: String, name: String) throws {
    let path = "/people/ben/" + list
    let page = Destination(path: path)
    #expect(page.path == path)
    #expect(page.screenPath == path)
    #expect(page.pageName(for: nil) == name)
    #expect(page.shareURL.absoluteString == "https://screenr.club" + path)
    for link in ["https://screenr.club" + path, "screenr-dev:/" + path] {
      let url = try #require(URL(string: link))
      let opened = try #require(Destination(url: url))
      #expect(opened == page, "\(link)")
      #expect(opened.screenPath == path, "\(link)")
    }
  }

  @Test func asksTheScreenAPIForEachMemberScreen() {
    #expect(Destination.title(id: "tv:7", item: "post").screenPath == "/titles/tv/7?item=post")
    #expect(Destination.filmography(id: "31").screenPath == "/filmography/31")
    #expect(Destination.feed().screenPath == "/")
    #expect(Destination.join(token: "token").screenPath == nil)
    #expect(Destination.notFound(path: "/unknown").screenPath == nil)
  }
}
