import Foundation

// Where posters and profile photos load from, for `AsyncImage(request:)`
// through `AppServices.imageSession`. Posters, and the photos of a title's
// cast and crew, are TMDB's, at the size the web shows. Members' photos are
// the server's `/api/photos/<user ID>/<version>`, which needs the session's
// bearer token. Against the fixture API, nothing loads, so every image shows
// its placeholder, unless the scenario asks for solid posters. Views read it
// with `@Environment(\.imageSource)`.
public struct ImageSource: Sendable {
  private enum Origin: Sendable {
    case none
    case solidPosters
    case network(serverURL: URL, clientHeader: String, session: SessionStore)
  }

  private let origin: Origin

  // Loads nothing, so posters and avatars show their placeholders.
  public static let none = ImageSource(origin: .none)

  // Loads a solid gray image for every title with a poster path and everyone
  // in a cast and crew with a photo path, without the network, so UI tests can
  // see loaded ones. Logos and members' photos load nothing.
  public static let solidPosters = ImageSource(origin: .solidPosters)

  // A 2 by 3 opaque gray PNG.
  private static let solidPoster = URL(
    string: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAADklEQVR4"
      + "2mNIAAMGFAoARvUGwYxH0SMAAAAASUVORK5CYII="
  )

  private init(origin: Origin) {
    self.origin = origin
  }

  // `clientHeader` is `AppConfiguration.clientHeader`, which the server
  // checks on photos as it does on API requests.
  public init(serverURL: URL, clientHeader: String, session: SessionStore) {
    origin = .network(serverURL: serverURL, clientHeader: clientHeader, session: session)
  }

  // A title's TMDB poster, such as `/abc.jpg`, or nil without one.
  public func poster(_ path: String?) -> URLRequest? {
    tmdb(path, size: "w342", solid: Self.solidPoster)
  }

  // The TMDB photo of someone in a title's cast and crew, or nil without one.
  // TMDB's next size down, 185 pixels wide, is smaller than the row shows.
  public func person(_ path: String?) -> URLRequest? {
    tmdb(path, size: "h632", solid: Self.solidPoster)
  }

  // A streaming service's TMDB logo, or nil without one.
  public func logo(_ path: String?) -> URLRequest? {
    tmdb(path, size: "w92")
  }

  // `solid` is what stands in for the image where every poster is solid.
  private func tmdb(_ path: String?, size: String, solid: URL? = nil) -> URLRequest? {
    guard let path, !path.isEmpty else { return nil }
    let url: URL? =
      switch origin {
      case .none: nil
      case .solidPosters: solid
      case .network: URL(string: "https://image.tmdb.org/t/p/\(size)" + path)
      }
    guard let url else { return nil }
    return URLRequest(url: url)
  }

  // A member's profile photo version, or nil to show their initial: without a
  // photo, or while signed out.
  @MainActor
  public func photo(userId: String, version: String?) -> URLRequest? {
    guard case .network(let serverURL, let clientHeader, let session) = origin, let version,
      let token = session.token,
      let url = URL(
        string: "/api/photos/\(PathEncoding.component(userId))/\(PathEncoding.component(version))",
        relativeTo: serverURL
      )
    else { return nil }
    var request = URLRequest(url: url.absoluteURL)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue(clientHeader, forHTTPHeaderField: "Screenr-Client")
    request.httpShouldHandleCookies = false
    return request
  }
}
