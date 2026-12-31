import CoreGraphics

// How a poster across the screen fades into its post, whose words start over
// its lower part. Even a white poster has faded enough by then for white words
// to keep a 4.5:1 contrast, and it has gone by the title. Each place is a
// share of the poster's height.
public struct PosterFade: Hashable, Sendable {
  public struct Stop: Hashable, Sendable {
    public let location: Double
    public let opacity: Double
  }

  // The poster's height, as a share of its width.
  public let height: Double
  public let stops: [Stop]
  // Where a review's words start, and where long ones do, which are smaller.
  public let words: Double
  public let longWords: Double

  public static let review = PosterFade(
    height: 1.07,
    stops: [
      Stop(location: 0, opacity: 1), Stop(location: 0.5, opacity: 1),
      Stop(location: 0.64, opacity: 0.68), Stop(location: 0.76, opacity: 0.31),
      Stop(location: 0.88, opacity: 0.1), Stop(location: 0.97, opacity: 0),
    ],
    words: 0.76,
    longWords: 0.88
  )

  // At the largest text sizes, where the title starts beneath the poster.
  public static let large = PosterFade(
    height: 0.75,
    stops: [
      Stop(location: 0, opacity: 1), Stop(location: 0.6, opacity: 1),
      Stop(location: 0.97, opacity: 0),
    ],
    words: 1,
    longWords: 1
  )

  // Where nothing is left of the poster.
  public var end: Double { stops.last?.location ?? 1 }

  // How much of the poster shows at a share of its height.
  func opacity(at location: Double) -> Double {
    guard let next = stops.firstIndex(where: { $0.location >= location }) else {
      return stops.last?.opacity ?? 0
    }
    guard next > 0 else { return stops[next].opacity }
    let start = stops[next - 1]
    let end = stops[next]
    let way = (location - start.location) / (end.location - start.location)
    return start.opacity + (end.opacity - start.opacity) * way
  }
}
