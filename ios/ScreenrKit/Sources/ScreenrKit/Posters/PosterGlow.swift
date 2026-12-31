import CoreGraphics
import Foundation

extension PosterColors {
  // Works a poster's colors out from a small copy of it.
  init?(_ poster: CGImage) {
    guard let pixels = PixelGrid(poster) else { return nil }
    let palette = PosterPalette(pixels.colors)
    guard let glow = pixels.glow().image else { return nil }
    self.init(palette: palette, glow: glow)
  }
}

// A small grid of colors, by rows from the top.
struct PixelGrid {
  private static let columns = 48
  private static let rows = 72

  let columns: Int
  let rows: Int
  private(set) var colors: [LabColor]

  // The poster shrunk to the grid.
  init?(_ poster: CGImage) {
    columns = Self.columns
    rows = Self.rows
    guard let context = Self.context(columns: columns, rows: rows) else { return nil }
    context.interpolationQuality = .high
    context.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: columns, height: rows))
    context.draw(poster, in: CGRect(x: 0, y: 0, width: columns, height: rows))
    guard let shrunk = context.makeImage(), let data = shrunk.dataProvider?.data else { return nil }
    let bytes = [UInt8](data as Data)
    guard bytes.count >= shrunk.bytesPerRow * rows else { return nil }
    colors = []
    colors.reserveCapacity(columns * rows)
    for row in 0..<rows {
      for column in 0..<columns {
        let pixel = row * shrunk.bytesPerRow + column * 4
        colors.append(
          LabColor(
            RGBColor(
              red: Double(bytes[pixel]) / 255,
              green: Double(bytes[pixel + 1]) / 255,
              blue: Double(bytes[pixel + 2]) / 255
            )
          )
        )
      }
    }
  }

  private init(columns: Int, rows: Int, colors: [LabColor]) {
    self.columns = columns
    self.rows = rows
    self.colors = colors
  }

  // The poster as blurred light for the ground of its post: mirrored, so the
  // colors along a row's poster run on beside it, and between two fixed
  // lightnesses, dark enough for text, whatever the poster's own.
  func glow() -> PixelGrid {
    let across = Self.blur(count: columns, spread: 0.13)
    let down = Self.blur(count: rows, spread: 0.11)
    var mixed = colors
    for row in 0..<rows {
      for column in 0..<columns {
        mixed[row * columns + column] = Self.sum(across[column]) {
          colors[row * columns + (columns - 1 - $0)]
        }
      }
    }
    let blurred = mixed
    for row in 0..<rows {
      for column in 0..<columns {
        let color = Self.sum(down[row]) { blurred[$0 * columns + column] }
        mixed[row * columns + column] = Self.deepened(color)
      }
    }
    return PixelGrid(columns: columns, rows: rows, colors: mixed)
  }

  // The lightest a glow is, which the contrast of a post's text rests on.
  static let lightest = 0.33
  private static let darkest = 0.19

  // A color of the poster as its glow shows it.
  private static func deepened(_ color: LabColor) -> LabColor {
    let light = min(max(color.lightness, 0), 1)
    let tone = Tone(a: color.a * 1.1, b: color.b * 1.1)
    return LabColor(
      tone.color(lightness: darkest + (lightest - darkest) * light, limit: 0.065)
    )
  }

  // Each place's share of every place along a line, by distance: a Gaussian
  // with a deviation of `spread` of the line.
  private static func blur(count: Int, spread: Double) -> [[Double]] {
    (0..<count)
      .map { place in
        let weights = (0..<count)
          .map { other in
            exp(-pow(Double(place - other) / (Double(count) * spread), 2) / 2)
          }
        let total = weights.reduce(0, +)
        return weights.map { $0 / total }
      }
  }

  private static func sum(_ weights: [Double], of color: (Int) -> LabColor) -> LabColor {
    var sum = LabColor(lightness: 0, a: 0, b: 0)
    for (index, weight) in weights.enumerated() {
      let color = color(index)
      sum.lightness += color.lightness * weight
      sum.a += color.a * weight
      sum.b += color.b * weight
    }
    return sum
  }

  // The grid as an image of a pixel for each color.
  var image: CGImage? {
    var bytes: [UInt8] = []
    bytes.reserveCapacity(colors.count * 4)
    for color in colors {
      let shown = Tone(a: color.a, b: color.b)
        .color(lightness: color.lightness, limit: color.chroma)
      for part in [shown.red, shown.green, shown.blue] {
        bytes.append(UInt8((min(max(part, 0), 1) * 255).rounded()))
      }
      bytes.append(255)
    }
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let provider = CGDataProvider(data: Data(bytes) as CFData)
    else { return nil }
    return unsafe CGImage(
      width: columns,
      height: rows,
      bitsPerComponent: 8,
      bitsPerPixel: 32,
      bytesPerRow: columns * 4,
      space: space,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
      provider: provider,
      decode: nil,
      shouldInterpolate: true,
      intent: .defaultIntent
    )
  }

  private static func context(columns: Int, rows: Int) -> CGContext? {
    guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    return unsafe CGContext(
      data: nil,
      width: columns,
      height: rows,
      bitsPerComponent: 8,
      bytesPerRow: columns * 4,
      space: space,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    )
  }
}
