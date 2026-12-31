import CoreGraphics
import Foundation
import Synchronization

// What views draw from image files, such as a photo decoded at an avatar's
// size: loaded once, worked out off the caller's actor, and kept in memory,
// within limits, until the session ends or memory runs low. The files load
// through the image session, whose cache keeps them.
final class DecodedImages<Value: Sendable>: Sendable {
  typealias Load = @Sendable (URLRequest) async throws -> Data

  private let load: Load?
  private let cache: RecentCache<Value>
  // Counts `removeAll()` calls, so what the ended session loaded is not kept
  // for the next.
  private let generation = Mutex(0)

  // `load` returns an image's file, or without it nothing loads.
  // `notifications` posts the system's memory warnings.
  init(limits: CacheLimits, notifications: NotificationCenter, load: Load?) {
    self.load = load
    cache = RecentCache(limits: limits, notifications: notifications)
  }

  // The value kept for `key`, if any.
  func cached(_ key: String) -> Value? { cache.value(for: key) }

  // The value for `key`, from `request`'s image if none is kept, or nil when
  // the image fails to load or `decode` can't read it. `decode` gives the
  // value with its size in bytes.
  @concurrent
  func value(
    for key: String,
    from request: URLRequest,
    decode: @Sendable (Data) -> (value: Value, bytes: Int)?
  ) async -> Value? {
    guard let load else { return nil }
    if let value = cache.value(for: key) { return value }
    let started = generation.withLock { $0 }
    let data: Data
    do {
      data = try await load(request)
    } catch {
      Log.app.debug("An image did not load", .error(error))
      return nil
    }
    guard let decoded = decode(data) else {
      Log.app.debug("An image could not be decoded")
      return nil
    }
    generation.withLock { current in
      guard current == started else { return }
      cache.store(decoded.value, bytes: decoded.bytes, for: key)
    }
    return decoded.value
  }

  // Forgets every value, as when the session ends.
  func removeAll() {
    generation.withLock { current in
      current += 1
      cache.removeAll()
    }
  }

  // An image's file through `session`, for a `load`.
  static func file(_ request: URLRequest, through session: URLSession) async throws -> Data {
    let (data, response) = try await session.data(for: request)
    if let response = response as? HTTPURLResponse, response.statusCode != 200 {
      throw URLError(.badServerResponse)
    }
    return data
  }

  // The key of an image decoded `pixels` wide.
  static func key(_ request: URLRequest, pixels: Int) -> String? {
    guard let url = request.url else { return nil }
    return "\(pixels) \(url.absoluteString)"
  }
}
