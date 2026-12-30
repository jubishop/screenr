import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import ScreenrKit

// An image file for a test to load: plain gray, or `FixturePhoto`'s gradient under `noise`, which
// compresses poorly, and with where it was taken if `located`. Made off the main actor, since every
// other test there waits meanwhile, with its time limit running.
@concurrent
func imageFile(
  width: Int,
  height: Int,
  noise: Int = 0,
  as type: UTType = .jpeg,
  located: Bool = false
) async throws -> Data {
  let image =
    noise > 0
    ? try FixturePhoto.image(width: width, height: height, noise: noise)
    : try plainImage(width: width, height: height)
  let location: [CFString: Any] = [
    kCGImagePropertyGPSDictionary: [
      kCGImagePropertyGPSLatitude: 37.77, kCGImagePropertyGPSLatitudeRef: "N",
      kCGImagePropertyGPSLongitude: 122.42, kCGImagePropertyGPSLongitudeRef: "W",
    ]
  ]
  return try FixturePhoto.encode(
    image,
    quality: 0.9,
    type: type,
    properties: located ? location : [:]
  )
}

// Filled at once, where `FixturePhoto` sets each pixel in turn, which is slow in a debug build.
private func plainImage(width: Int, height: Int) throws -> CGImage {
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
  context.setFillColor(CGColor(srgbRed: 0.5, green: 0.5, blue: 0.5, alpha: 1))
  context.fill(CGRect(x: 0, y: 0, width: width, height: height))
  return try #require(context.makeImage())
}
