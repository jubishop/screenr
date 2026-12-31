import Foundation

// The colors of a post in Circle, from its title's poster. The poster picks
// only their hues. Each color's lightness is fixed, so white, `soft`, and
// `accent` text keeps a 4.5:1 contrast on the post whatever the poster.
public struct PosterPalette: Hashable, Sendable {
  // The post's background, where no poster's glow covers it.
  public let ground: RGBColor
  // The title, the stars, and the reader's own choices.
  public let accent: RGBColor
  // Quieter text, such as the kind and year, the synopsis, and the time.
  public let soft: RGBColor
  // A button on the post, such as a spoiler's Reveal.
  public let raised: RGBColor
  // A stand-in poster, behind the title's first letter.
  public let block: RGBColor

  // How much white the band that holds the open reactions adds to the post.
  public static let bandOpacity = 0.07

  // A post without a title, and Circle around its posts: the app's green.
  public static let green = PosterPalette(
    ground: Tone(hue: 2.95, chroma: 0.03),
    accent: Tone(hue: 2.5, chroma: 0.19)
  )

  init(ground: Tone, accent: Tone) {
    self.ground = ground.color(lightness: 0.3, limit: 0.045)
    self.accent = accent.vivid(in: 0.77...0.92, limit: 0.19)
    soft = ground.color(lightness: 0.8, limit: 0.04)
    raised = ground.color(lightness: 0.42, limit: 0.04)
    block = ground.color(lightness: 0.36, limit: 0.14)
  }

  // A title without a poster, whose ID picks a hue, so it never changes.
  public init(standInFor titleID: String) {
    self = Self.standIns[Int(titleID.stableHash % UInt32(Self.standIns.count))]
  }

  // Worked out once, since posts ask for theirs as they scroll.
  private static let standIns: [PosterPalette] = {
    let hues = 12
    return (0..<hues)
      .map { hue in
        let tone = Tone(hue: Double(hue) / Double(hues) * 2 * .pi, chroma: 0.19)
        return PosterPalette(ground: tone, accent: tone)
      }
  }()

  // From a poster's `pixels`: the hue that covers most of it for the ground,
  // and its most vivid hue unlike that one, if any, for the accent.
  init(_ pixels: [LabColor]) {
    var hues = [HueShare](repeating: HueShare(), count: HueShare.count)
    var total = 0.0
    for pixel in pixels {
      let chroma = pixel.chroma
      hues[HueShare.index(of: pixel)].add(pixel, chroma: chroma)
      total += chroma
    }
    let mean = pixels.isEmpty ? 0 : total / Double(pixels.count)
    // A gray poster stays gray.
    guard mean > 0.012 else {
      let gray = Tone(hue: 0, chroma: 0)
      self.init(ground: gray, accent: gray)
      return
    }
    let shares = hues.indices.map { HueShare.around($0, in: hues) }
    let ground = HueShare.greatest(shares.indices, by: { shares[$0].groundWeight }) ?? 0
    let unlike = shares.indices.filter { HueShare.distance($0, ground) >= 4 }
    let vivid = HueShare.greatest(unlike) { shares[$0].vividness }
    let strength = min(0.19, 0.03 + mean * 2)
    let groundTone = Tone(hue: shares[ground].hue, chroma: strength)
    if let vivid, shares[vivid].peak > 0.09,
      shares[vivid].vividness > shares[ground].vividness / 2
    {
      self.init(ground: groundTone, accent: Tone(hue: shares[vivid].hue, chroma: 0.19))
    } else {
      let own = Tone(hue: shares[ground].hue, chroma: min(0.19, strength * 1.6))
      self.init(ground: groundTone, accent: own)
    }
  }
}

// What a poster shows of one of the hues around the color wheel.
private struct HueShare {
  static let count = 24

  // The sum of its pixels' colors, whose angle is their hue.
  private var a = 0.0
  private var b = 0.0
  // How much of the poster it covers, colorful pixels counting for more.
  private var cover = 0.0
  // How much of it is both colorful and light.
  private(set) var vividness = 0.0
  // Its most colorful pixel.
  private(set) var peak = 0.0

  var hue: Double { atan2(b, a) }

  // How strongly it asks to color the ground. Faces, wood, and lamplight are
  // on most posters, and would make most posts brown.
  var groundWeight: Double {
    let angle = hue < 0 ? hue + 2 * .pi : hue
    return (0.5...2.2).contains(angle) ? cover * 0.22 : cover
  }

  mutating func add(_ pixel: LabColor, chroma: Double) {
    a += pixel.a
    b += pixel.b
    cover += chroma
    vividness += pow(chroma * pixel.lightness, 2)
    peak = max(peak, chroma)
  }

  static func index(of pixel: LabColor) -> Int {
    let turn = (atan2(pixel.b, pixel.a) + 2 * .pi) / (2 * .pi)
    return Int(turn * Double(count)) % count
  }

  // How many hues apart two are, the short way around the wheel.
  static func distance(_ one: Int, _ other: Int) -> Int {
    let apart = abs(one - other)
    return min(apart, count - apart)
  }

  // A hue with half of each neighbor's, so a color that falls between two
  // hues counts as one.
  static func around(_ index: Int, in hues: [HueShare]) -> HueShare {
    var share = hues[index]
    for neighbor in [hues[(index + 1) % count], hues[(index + count - 1) % count]] {
      share.a += neighbor.a / 2
      share.b += neighbor.b / 2
      share.cover += neighbor.cover / 2
      share.vividness += neighbor.vividness / 2
      share.peak = max(share.peak, neighbor.peak)
    }
    return share
  }

  // The first of the indices with the greatest value, so a tie never depends
  // on anything but the poster.
  static func greatest(_ indices: some Sequence<Int>, by value: (Int) -> Double) -> Int? {
    var best: (index: Int, value: Double)?
    for index in indices {
      let found = value(index)
      if found > best?.value ?? 0 { best = (index, found) }
    }
    return best?.index
  }
}

extension String {
  // A 31-multiplier hash over UTF-16 code units, kept to 32 bits. Unlike
  // Swift's `Hasher`, it gives an ID the same color at every launch.
  public var stableHash: UInt32 {
    var hash: UInt32 = 0
    for unit in utf16 { hash = hash &* 31 &+ UInt32(unit) }
    return hash
  }
}
