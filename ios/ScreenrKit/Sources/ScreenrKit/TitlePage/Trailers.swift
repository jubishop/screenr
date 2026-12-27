import Foundation

// A title's YouTube trailer. Nothing loads from YouTube until the member
// presses Play trailer; then the player loads a page of the app's own that
// holds YouTube's embed.
public enum TrailerLinks {
  // The address of the app's own page: the site's, so the embed's referrer is
  // the site's origin, as from the web's player. YouTube's embedded player
  // needs one.
  public static let page = Destination.site.appending(path: "/")

  // The embed on `www.youtube.com`, which plays inline and which the page
  // around it can control, or nil for a key that is not a URL path.
  public static func embed(_ trailer: Trailer) -> URL? {
    URL(
      string: "https://www.youtube.com/embed/\(PathEncoding.component(trailer.key))"
        + "?playsinline=1&enablejsapi=1&origin=\(Destination.site.absoluteString)"
    )
  }

  // The video on YouTube, for when the embed cannot play.
  public static func watch(_ trailer: Trailer) -> URL? {
    var components = URLComponents()
    components.scheme = "https"
    components.host = "www.youtube.com"
    components.path = "/watch"
    components.queryItems = [URLQueryItem(name: "v", value: trailer.key)]
    return components.url
  }
}

// What the player does with a page it or the embed navigates to.
public enum TrailerNavigation: Hashable, Sendable {
  case load
  // A link out of the player, such as YouTube's logo, opens outside the app.
  case openOutside(URL)
  case cancel
}

// Where a trailer's player loads from: YouTube, or against the fixture API,
// nowhere. There, each page the player asks for goes to the fixture API's
// request log as `WEB <url>`, and nothing loads, so UI tests can check what
// the player asked for and when without reaching the network. Views read it
// with `@Environment(\.trailerLoading)`.
public struct TrailerLoading: Sendable {
  private enum Mode: Sendable {
    case network
    case recording(@Sendable (URL) throws -> Void)
  }

  private let mode: Mode
  // The script of YouTube's IFrame Player API, which controls the embed.
  public let playerAPI: String

  public static let network = TrailerLoading(
    mode: .network,
    playerAPI: "https://www.youtube.com/iframe_api"
  )

  // Records each page the player asks for, and loads none. `playerAPI` stands
  // in for YouTube's script, and does nothing unless a test gives its own.
  public static func recording(
    playerAPI: String = "data:text/javascript,",
    _ record: @escaping @Sendable (URL) throws -> Void
  ) -> TrailerLoading {
    TrailerLoading(mode: .recording(record), playerAPI: playerAPI)
  }

  // Decides a navigation in the player. The app's own page and the frames
  // within it load. A link that would replace the page opens outside the app
  // instead.
  public func decide(_ url: URL?, isMainFrame: Bool) -> TrailerNavigation {
    guard let url else { return .cancel }
    if isMainFrame, url == TrailerLinks.page { return .load }
    switch mode {
    case .recording(let record):
      do {
        try record(url)
      } catch {
        Log.app.error("The fixture request log failed", .error(error))
      }
      return .cancel
    case .network:
      if !isMainFrame { return .load }
      let scheme = url.scheme?.lowercased()
      return scheme == "https" || scheme == "http" ? .openOutside(url) : .cancel
    }
  }
}
