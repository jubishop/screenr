import CoreGraphics
import Foundation

// A poster decoded at the width a post draws it, with the colors it gives the
// post.
public struct PosterArt: Sendable {
  public let image: CGImage
  public let colors: PosterColors
}

// What a poster gives its post: the palette, and the glow behind the words,
// which stretches over the whole post.
public struct PosterColors: Sendable {
  public let palette: PosterPalette
  public let glow: CGImage
}

// Circle's posters, decoded at the width its posts draw them, with their
// colors. The colors outlast the images, so scrolling back shows a post in its
// colors at once. Views read it with `@Environment(\.posterImages)`.
public final class PosterImages: Sendable {
  // About 45 of the rows' posters on a 3× screen, or 13 that fill the width.
  static let limits = CacheLimits(count: 64, bytes: 48 << 20)
  // A glow and its palette take about 14 KB.
  static let colorLimits = CacheLimits(count: 512, bytes: 8 << 20)

  // Loads nothing, so posts show their stand-ins.
  public static let none = PosterImages(load: nil)

  private let posters: DecodedImages<PosterArt>
  private let colors: RecentCache<PosterColors>

  // `load` returns a poster's file; `notifications` posts the system's memory
  // warnings.
  init(
    notifications: NotificationCenter = .default,
    load: (@Sendable (URLRequest) async throws -> Data)?
  ) {
    posters = DecodedImages(limits: Self.limits, notifications: notifications, load: load)
    colors = RecentCache(limits: Self.colorLimits, notifications: notifications)
  }

  // Posters through `session`, as `ImageSource.largePoster(_:)` requests
  // them.
  public static func network(session: URLSession) -> PosterImages {
    PosterImages { try await DecodedImages<PosterArt>.file($0, through: session) }
  }

  // The poster decoded `pixels` wide, when it is decoded already.
  public func cached(_ request: URLRequest, pixels: Int) -> PosterArt? {
    guard let key = DecodedImages<PosterArt>.key(request, pixels: pixels) else { return nil }
    return posters.cached(key)
  }

  // The poster's colors, when a poster of any width gave them already.
  public func cachedColors(_ request: URLRequest) -> PosterColors? {
    guard let url = request.url else { return nil }
    return colors.value(for: url.absoluteString)
  }

  // The poster decoded `pixels` wide, loading it if needed, or nil when it
  // fails to load. It never decodes one larger than its file.
  public func art(_ request: URLRequest, pixels: Int) async -> PosterArt? {
    guard let url = request.url, let key = DecodedImages<PosterArt>.key(request, pixels: pixels)
    else { return nil }
    return await posters.value(for: key, from: request) { [colors] data in
      guard let image = Thumbnail.image(data, filling: pixels) else { return nil }
      var found = colors.value(for: url.absoluteString)
      if found == nil, let made = PosterColors(image) {
        colors.store(made, bytes: made.glow.bytesPerRow * made.glow.height, for: url.absoluteString)
        found = made
      }
      guard let found else { return nil }
      return (PosterArt(image: image, colors: found), image.bytesPerRow * image.height)
    }
  }

  // Forgets every poster, as when the session ends.
  public func removeAll() {
    posters.removeAll()
    colors.removeAll()
  }
}
