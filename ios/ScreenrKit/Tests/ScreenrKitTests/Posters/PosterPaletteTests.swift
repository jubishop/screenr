import CoreGraphics
import Foundation
import Testing

@testable import ScreenrKit

// A post's text keeps its contrast on the colors its poster gives it, whatever
// the poster.
struct PosterPaletteTests {
  // What accessibility guidelines ask of text at any size.
  private static let least = 4.5

  // Posters whose colors are the hardest on text, and some that are ordinary.
  private static let posters: [String: [RGBColor]] = [
    "white": [.white],
    "black": [RGBColor(red: 0, green: 0, blue: 0)],
    "gray": [RGBColor(red: 0.5, green: 0.5, blue: 0.5)],
    "red": [RGBColor(red: 1, green: 0, blue: 0)],
    "yellow": [RGBColor(red: 1, green: 1, blue: 0)],
    "green": [RGBColor(red: 0, green: 1, blue: 0)],
    "cyan": [RGBColor(red: 0, green: 1, blue: 1)],
    "blue": [RGBColor(red: 0, green: 0, blue: 1)],
    "magenta": [RGBColor(red: 1, green: 0, blue: 1)],
    "night": [
      RGBColor(red: 0.02, green: 0.06, blue: 0.14), RGBColor(red: 0.95, green: 0.8, blue: 0.1),
    ],
    "beach": [
      RGBColor(red: 0.98, green: 0.96, blue: 0.9), RGBColor(red: 0.3, green: 0.75, blue: 0.95),
    ],
  ]

  @Test(arguments: posters.keys.sorted())
  func textKeepsItsContrastOnAPostersColors(_ name: String) throws {
    let art = try #require(PosterColors(try Self.poster(Self.posters[name] ?? [])))

    expectContrast(art.palette, on: [art.palette.ground] + (try Self.colors(of: art.glow)))
  }

  @Test func textKeepsItsContrastForEveryHue() {
    for step in 0..<72 {
      let hue = Double(step) / 72 * 2 * .pi
      for chroma in [0, 0.03, 0.1, 0.19] {
        let tone = Tone(hue: hue, chroma: chroma)
        let palette = PosterPalette(ground: tone, accent: tone)
        // The lightest a poster's glow is.
        let light = tone.color(lightness: PixelGrid.lightest, limit: 0.065)
        expectContrast(palette, on: [palette.ground, light])
      }
    }
  }

  @Test func textKeepsItsContrastWithoutAPoster() {
    expectContrast(.green, on: [PosterPalette.green.ground])
    for id in 1...60 {
      let palette = PosterPalette(standInFor: "movie:\(id)")
      expectContrast(palette, on: [palette.ground])
      // The title's first letter is large, and only decoration.
      #expect(palette.accent.contrast(with: palette.block) >= 3)
    }
  }

  // White words start over the lower part of a poster across the screen, and
  // long ones lower still. The title starts beneath it.
  @Test func wordsKeepTheirContrastOverTheBrightestPoster() {
    let fade = PosterFade.review
    let ground = Tone(hue: 0, chroma: 0).color(lightness: PixelGrid.lightest, limit: 0)
    for step in 0...20 {
      let place = fade.words + (1 - fade.words) * Double(step) / 20
      let behind = RGBColor.white.over(ground, opacity: fade.opacity(at: place))
      #expect(RGBColor.white.contrast(with: behind) >= Self.least, "at \(place)")
    }
    #expect(fade.longWords > fade.words)
    for fade in [fade, .large] {
      #expect(fade.opacity(at: 0) == 1)
      #expect(fade.opacity(at: 0.97) == 0)
      #expect(fade.opacity(at: 1) == 0)
    }
  }

  // The poster's most common hue colors the ground, and its most vivid other
  // hue, the title.
  @Test func takesTheGroundAndTitleFromThePoster() throws {
    let night = try palette([
      RGBColor(red: 0.02, green: 0.1, blue: 0.3), RGBColor(red: 0.02, green: 0.1, blue: 0.3),
      RGBColor(red: 0.02, green: 0.1, blue: 0.3), RGBColor(red: 1, green: 0.85, blue: 0),
    ])
    #expect(night.ground.blue > night.ground.red)
    #expect(night.accent.red > 0.8 && night.accent.green > 0.7 && night.accent.blue < 0.4)

    // One of a single hue takes both from it.
    let sea = try palette([RGBColor(red: 0.05, green: 0.5, blue: 0.8)])
    #expect(sea.ground.blue > sea.ground.red)
    #expect(sea.accent.blue > 0.8 && sea.accent.red < 0.5)
  }

  @Test func keepsAGrayPosterGray() throws {
    for name in ["white", "black", "gray"] {
      let palette = try palette(Self.posters[name] ?? [])
      for color in [palette.ground, palette.accent, palette.soft, palette.raised] {
        #expect(abs(color.red - color.green) < 0.01 && abs(color.green - color.blue) < 0.01)
      }
    }
  }

  // Skin and wood are on most posters, so a smaller patch of another hue
  // colors the ground.
  @Test func leavesFacesOutOfTheGround() throws {
    let face = RGBColor(red: 0.8, green: 0.55, blue: 0.4)
    let palette = try palette([face, face, RGBColor(red: 0.1, green: 0.3, blue: 0.6)])
    #expect(palette.ground.blue > palette.ground.red)
  }

  @Test func aTitlesStandInNeverChanges() {
    let first = PosterPalette(standInFor: "movie:104")
    #expect(first == PosterPalette(standInFor: "movie:104"))
    let palettes = Set((1...60).map { PosterPalette(standInFor: "tv:\($0)") })
    #expect(palettes.count >= 8)
    // The hash is part of that promise.
    #expect("movie:104".stableHash == 1_186_742_955)
  }

  private func palette(_ colors: [RGBColor]) throws -> PosterPalette {
    try #require(PosterColors(try Self.poster(colors))).palette
  }

  private func expectContrast(
    _ palette: PosterPalette,
    on grounds: [RGBColor],
    sourceLocation: SourceLocation = #_sourceLocation
  ) {
    for ground in grounds {
      // The band that holds the open reactions is lighter than the post.
      let band = RGBColor.white.over(ground, opacity: PosterPalette.bandOpacity)
      for behind in [ground, band] {
        for text in [RGBColor.white, palette.accent, palette.soft] {
          #expect(
            text.contrast(with: behind) >= Self.least,
            "\(text) on \(behind)",
            sourceLocation: sourceLocation
          )
        }
      }
    }
    #expect(
      RGBColor.white.contrast(with: palette.raised) >= Self.least,
      sourceLocation: sourceLocation
    )
  }

  // A poster of even bands, from the top.
  private static func poster(_ colors: [RGBColor]) throws -> CGImage {
    let width = 60
    let height = 90
    let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
    let context = try #require(
      unsafe CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: space,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
      )
    )
    let band = CGFloat(height) / CGFloat(colors.count)
    for (index, color) in colors.enumerated() {
      context.setFillColor(
        CGColor(srgbRed: color.red, green: color.green, blue: color.blue, alpha: 1)
      )
      context.fill(
        CGRect(
          x: 0,
          y: CGFloat(height) - band * CGFloat(index + 1),
          width: CGFloat(width),
          height: band
        )
      )
    }
    return try #require(context.makeImage())
  }

  private static func colors(of image: CGImage) throws -> [RGBColor] {
    let data = try #require(image.dataProvider?.data) as Data
    let channels = data.map { Double($0) / 255 }
    var colors: [RGBColor] = []
    for pixel in stride(from: 0, to: channels.count, by: 4) {
      colors.append(
        RGBColor(red: channels[pixel], green: channels[pixel + 1], blue: channels[pixel + 2])
      )
    }
    return colors
  }
}
