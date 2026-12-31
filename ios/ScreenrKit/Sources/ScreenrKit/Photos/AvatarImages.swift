import CoreGraphics
import Foundation

// Profile photos decoded at the size avatars draw them. `AsyncImage` would
// decode each 512-pixel photo whole, about 1 MB, for a 28 to 64 point
// circle, and again each time a list recreates its row. Views read it with
// `@Environment(\.avatarImages)`.
public final class AvatarImages: Sendable {
  // About 220 avatars at the feed's 32 points on a 3× screen, 36 KB each,
  // which covers a member's friends at the sizes the screens show them.
  static let limits = CacheLimits(count: 256, bytes: 8 << 20)

  // Loads nothing, so avatars show their initials.
  public static let none = AvatarImages(load: nil)

  private let photos: DecodedImages<CGImage>

  // `load` returns a photo's file; `notifications` posts the system's memory
  // warnings.
  init(
    notifications: NotificationCenter = .default,
    load: (@Sendable (URLRequest) async throws -> Data)?
  ) {
    photos = DecodedImages(limits: Self.limits, notifications: notifications, load: load)
  }

  // Photos through `session`, as `ImageSource.photo(userId:version:)`
  // requests them.
  public static func network(session: URLSession) -> AvatarImages {
    AvatarImages { try await DecodedImages<CGImage>.file($0, through: session) }
  }

  // The photo decoded `pixels` wide, when it is decoded already.
  public func cached(_ request: URLRequest, pixels: Int) -> CGImage? {
    guard let key = DecodedImages<CGImage>.key(request, pixels: pixels) else { return nil }
    return photos.cached(key)
  }

  // The photo decoded `pixels` wide, loading it if needed, or nil when it
  // fails to load, so the avatar keeps its initial.
  public func image(_ request: URLRequest, pixels: Int) async -> CGImage? {
    guard let key = DecodedImages<CGImage>.key(request, pixels: pixels) else { return nil }
    return await photos.value(for: key, from: request) { data in
      guard let image = Thumbnail.image(data, filling: pixels) else { return nil }
      return (image, image.bytesPerRow * image.height)
    }
  }

  // Forgets every decoded photo, as when the session ends.
  public func removeAll() { photos.removeAll() }
}
