import Foundation
import Testing

@testable import ScreenrKit

struct RoutePatternTests {
  @Test(arguments: [
    ("/", "/"),
    ("", "/"),
    ("/search?q=dune&tab=friends-recommend", "/search"),
    ("/people", "/people"),
    ("/invites", "/invites"),
    ("/account", "/account"),
    ("/terms", "/terms"),
    ("/watch-together?with=alice&with=bob", "/watch-together"),
    ("/titles/movie/438631?item=9&reply=4", "/titles/:kind/:id"),
    ("/filmography/500", "/filmography/:id"),
    ("/people/alice", "/people/:username"),
    ("/people/alice/want-to-watch", "/people/:username/want-to-watch"),
    ("/people/alice/watching", "/people/:username/watching"),
    ("/people/alice/recommends?services=mine", "/people/:username/recommends"),
    ("/conversations/1b4e28ba-2fa1", "/conversations/:id"),
    ("/join/secret-invitation-token", "/join/:token"),
    ("/api/screenr/screen?path=%2Fpeople%2Falice", "/api/screenr/screen?path=/people/:username"),
    (
      "/api/screenr/screen?path=%2Ftitles%2Fmovie%2F1%3Fitem%3D9&q=dune",
      "/api/screenr/screen?path=/titles/:kind/:id"
    ),
    ("/api/screenr/screen?path=/people/:username", "/api/screenr/screen?path=/people/:username"),
    (
      "/api/screenr/screen?path=%2Fpeople%2Falice%2Fwant-to-watch",
      "/api/screenr/screen?path=/people/:username/want-to-watch"
    ),
    (
      "/api/screenr/screen?path=%2Fpeople%2Falice%2Fwatching",
      "/api/screenr/screen?path=/people/:username/watching"
    ),
    ("/api/screenr/screen", "/api/screenr/screen"),
    ("/api/screenr/search?q=dune", "/api/screenr/search"),
    ("/api/screenr/top-ten", "/api/screenr/top-ten"),
    ("/api/screenr/Alice%20Smith", "/api/screenr/:action"),
    ("/api/photos/user-alice/3", "/api/photos/:user/:version"),
    ("/api/auth/sign-in/email-otp", "/api/auth/:path"),
    ("/api/auth/reset-password/secret-token", "/api/auth/:path"),
    ("/api/health", "/api/health"),
    ("/.well-known/apple-app-site-association", "/.well-known/apple-app-site-association"),
    ("/filmography/500/extra", "/:segment/:segment/:segment"),
    ("/people/alice/extra", "/:segment/:segment/:segment"),
    ("/people/want-to-watch/alice", "/:segment/:segment/:segment"),
    ("/people/alice/Recommends", "/:segment/:segment/:segment"),
    ("/alice", "/:segment"),
    ("/t/p/w500/poster.jpg", "/:segment/:segment/:segment/:segment"),
    ("/titles/movie/438631#comments", "/titles/:kind/:id"),
  ])
  func reducesAPathToItsRoute(path: String, pattern: String) {
    #expect(RoutePattern(path: path).value == pattern)
  }

  // Each shared member path, and its canonical path, reduces to the route that
  // the server's routes and Destination read it as. A path that names no member
  // screen keeps none of its segments.
  @Test func reducesEverySharedMemberPathToItsRoute() throws {
    let cases = try SharedMemberRoutes.cases()
    #expect(!cases.isEmpty)
    for example in cases {
      for path in [example.path, example.canonical] {
        let pattern = RoutePattern(path: path).value
        if let route = example.route {
          #expect(pattern == route, "\(path)")
        } else {
          #expect(pattern.split(separator: "/").allSatisfy { $0 == ":segment" }, "\(path)")
        }
      }
    }
  }

  @Test func keepsTheOriginOfAnAbsoluteURLAndDropsItsCredentials() throws {
    let url = try #require(
      URL(string: "https://alice:secret@screenr.club:8443/people/alice?q=x#top")
    )

    #expect(RoutePattern(url: url).value == "https://screenr.club:8443/people/:username")
  }

  @Test func reducesAURLWithoutAHostToItsPath() throws {
    let url = try #require(URL(string: "/titles/tv/1399?item=2"))

    #expect(RoutePattern(url: url).value == "/titles/:kind/:id")
  }

  @Test func reducesEveryURLAndPathInText() {
    let text = "Opened https://screenr.club/people/alice?tab=top, then /search?q=dune and/or 1/2"

    #expect(
      RoutePattern.reducingURLs(in: text)
        == "Opened https://screenr.club/people/:username then /search and/or 1/2"
    )
  }
}
