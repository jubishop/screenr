import Foundation

// An sRGB color, which a view draws and a test measures.
public struct RGBColor: Hashable, Sendable {
  public let red: Double
  public let green: Double
  public let blue: Double

  public static let white = RGBColor(red: 1, green: 1, blue: 1)

  public init(red: Double, green: Double, blue: Double) {
    self.red = red
    self.green = green
    self.blue = blue
  }

  // This color drawn over `ground` at `opacity`.
  func over(_ ground: RGBColor, opacity: Double) -> RGBColor {
    func mix(_ top: Double, _ under: Double) -> Double { top * opacity + under * (1 - opacity) }
    return RGBColor(
      red: mix(red, ground.red),
      green: mix(green, ground.green),
      blue: mix(blue, ground.blue)
    )
  }

  // The contrast ratio that accessibility guidelines measure, from 1 to 21.
  func contrast(with other: RGBColor) -> Double {
    let lights = [luminance, other.luminance]
    return ((lights.max() ?? 0) + 0.05) / ((lights.min() ?? 0) + 0.05)
  }

  private var luminance: Double {
    0.2126 * Self.linear(red) + 0.7152 * Self.linear(green) + 0.0722 * Self.linear(blue)
  }

  static func linear(_ encoded: Double) -> Double {
    encoded <= 0.04045 ? encoded / 12.92 : pow((encoded + 0.055) / 1.055, 2.4)
  }

  static func encoded(_ linear: Double) -> Double {
    let light = min(max(linear, 0), 1)
    return light <= 0.0031308 ? light * 12.92 : 1.055 * pow(light, 1 / 2.4) - 0.055
  }
}

// A color in OKLab, whose lightness matches how light a color looks whatever
// its hue. Averaging colors in it keeps them from turning muddy.
struct LabColor: Hashable, Sendable {
  var lightness: Double
  // Green to red, and blue to yellow.
  var a: Double
  var b: Double

  init(lightness: Double, a: Double, b: Double) {
    self.lightness = lightness
    self.a = a
    self.b = b
  }

  init(_ color: RGBColor) {
    let red = RGBColor.linear(color.red)
    let green = RGBColor.linear(color.green)
    let blue = RGBColor.linear(color.blue)
    let long = cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
    let medium = cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
    let short = cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
    lightness = 0.2104542553 * long + 0.7936177850 * medium - 0.0040720468 * short
    a = 1.9779984951 * long - 2.4285922050 * medium + 0.4505937099 * short
    b = 0.0259040371 * long + 0.7827717662 * medium - 0.8086757660 * short
  }

  var chroma: Double { hypot(a, b) }

  // The color in linear sRGB, or nil when sRGB can't show it.
  fileprivate var linear: (red: Double, green: Double, blue: Double)? {
    let long = pow(lightness + 0.3963377774 * a + 0.2158037573 * b, 3)
    let medium = pow(lightness - 0.1055613458 * a - 0.0638541728 * b, 3)
    let short = pow(lightness - 0.0894841775 * a - 1.2914855480 * b, 3)
    let red = 4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short
    let green = -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short
    let blue = -0.0041960863 * long - 0.7034186147 * medium + 1.7076147010 * short
    let shown = -0.0005...1.0005
    guard shown.contains(red), shown.contains(green), shown.contains(blue) else { return nil }
    return (red, green, blue)
  }
}

// A color's hue and how colorful it is, apart from its lightness. What it
// colors sets the lightness, so text keeps its contrast whatever the hue.
struct Tone: Hashable, Sendable {
  // In radians around OKLab's color wheel: red near 0.5, yellow near 1.9,
  // green near 2.5, and blue near 4.5.
  var hue: Double
  // 0 for gray, up to about 0.3.
  var chroma: Double

  init(hue: Double, chroma: Double) {
    self.hue = hue
    self.chroma = chroma
  }

  init(a: Double, b: Double) {
    self.init(hue: atan2(b, a), chroma: hypot(a, b))
  }

  // This tone at `lightness`, no more colorful than `limit` or than sRGB can
  // show there.
  func color(lightness: Double, limit: Double) -> RGBColor {
    let chroma = shownChroma(lightness: lightness, limit: limit)
    let color = LabColor(lightness: lightness, a: chroma * cos(hue), b: chroma * sin(hue))
    guard let linear = color.linear else {
      let gray = RGBColor.encoded(pow(lightness, 3))
      return RGBColor(red: gray, green: gray, blue: gray)
    }
    return RGBColor(
      red: RGBColor.encoded(linear.red),
      green: RGBColor.encoded(linear.green),
      blue: RGBColor.encoded(linear.blue)
    )
  }

  // This tone at whichever of `lightnesses` shows it most colorful, and at
  // the lightest of those alike, so yellow stays yellow and red stays red.
  func vivid(in lightnesses: ClosedRange<Double>, limit: Double) -> RGBColor {
    var best = (lightness: lightnesses.lowerBound, chroma: -1.0)
    for lightness in stride(from: lightnesses.lowerBound, through: lightnesses.upperBound, by: 0.01)
    {
      let chroma = shownChroma(lightness: lightness, limit: limit)
      if chroma >= best.chroma - 0.002 { best = (lightness, max(chroma, best.chroma)) }
    }
    return color(lightness: best.lightness, limit: limit)
  }

  private func shownChroma(lightness: Double, limit: Double) -> Double {
    var shown = min(chroma, limit)
    while shown > 0,
      LabColor(lightness: lightness, a: shown * cos(hue), b: shown * sin(hue)).linear == nil
    {
      shown = max(0, shown - 0.004)
    }
    return shown
  }
}
