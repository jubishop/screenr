import CoreGraphics
import Foundation
import Synchronization
import Testing

@testable import ScreenrKit

// Circle decodes each poster once at the width it draws it, off the main
// actor, and keeps its colors longer than the poster, so scrolling back
// repeats neither.
@MainActor
struct PosterImagesTests {
  private static let poster = URLRequest(url: URL(filePath: "/t/p/w780/night-crossing.jpg"))

  private final class Posters: Sendable {
    let notifications = NotificationCenter()
    private let loads = Mutex(0)
    private let jpeg: Data

    init() async throws {
      jpeg = try await imageFile(width: 780, height: 1170)
    }

    var count: Int { loads.withLock { $0 } }

    func images() -> PosterImages {
      PosterImages(notifications: notifications) { [self] _ in
        loads.withLock { $0 += 1 }
        return jpeg
      }
    }
  }

  @Test func decodesAPosterOnceAtThePostsWidth() async throws {
    let posters = try await Posters()
    let images = posters.images()
    #expect(images.cached(Self.poster, pixels: 420) == nil)
    #expect(images.cachedColors(Self.poster) == nil)

    let art = try #require(await images.art(Self.poster, pixels: 420))
    let again = try #require(await images.art(Self.poster, pixels: 420))

    #expect(art.image.width == 420)
    #expect(art.image.height == 630)
    #expect(again.image === art.image)
    #expect(images.cached(Self.poster, pixels: 420)?.image === art.image)
    #expect(posters.count == 1)
  }

  // A review's poster is wider than a row's, but its colors are the same.
  @Test func worksOutAPostersColorsOnce() async throws {
    let posters = try await Posters()
    let images = posters.images()
    let row = try #require(await images.art(Self.poster, pixels: 420))
    let review = try #require(await images.art(Self.poster, pixels: 1206))

    // Never past the file's own size.
    #expect(review.image.width == 780)
    #expect(review.colors.glow === row.colors.glow)
    #expect(images.cachedColors(Self.poster)?.palette == row.colors.palette)
  }

  @Test func forgetsEveryPosterWhenMemoryRunsLowOrTheSessionEnds() async throws {
    let posters = try await Posters()
    let images = posters.images()
    let endings: [@Sendable () -> Void] = [
      { [notifications = posters.notifications] in
        notifications.post(name: .memoryWarning, object: nil)
      },
      { images.removeAll() },
    ]
    for end in endings {
      _ = try #require(await images.art(Self.poster, pixels: 420))
      end()
      #expect(images.cached(Self.poster, pixels: 420) == nil)
      #expect(images.cachedColors(Self.poster) == nil)
    }
  }

  @Test func showsNothingForAPosterThatFails() async {
    let failing = PosterImages(notifications: NotificationCenter()) { _ in
      throw URLError(.notConnectedToInternet)
    }
    let broken = PosterImages(notifications: NotificationCenter()) { _ in Data("not it".utf8) }
    for images in [failing, broken, .none] {
      #expect(await images.art(Self.poster, pixels: 420) == nil)
      #expect(images.cachedColors(Self.poster) == nil)
    }
  }
}
