import UIKit
import XCTest

extension UIImage {
  // The share of `area`, in points, whose color clearly differs from another
  // screenshot's of the same Simulator, from 0 to 1. It compares one pixel per
  // point, so an edge that moved by a fraction of a point counts little.
  func difference(from other: UIImage, in area: CGRect) throws -> Double {
    let pixels = try pixels(in: area)
    let others = try other.pixels(in: area)
    XCTAssertEqual(pixels.count, others.count)
    let different = zip(pixels, others)
      .count { pixel, other in
        zip(pixel, other).contains { abs(Int($0) - Int($1)) > 80 }
      }
    return Double(different) / Double(pixels.count)
  }

  // The share of `area`, in points, whose color clearly differs from the color
  // at its corner, from 0 to 1: none of a plain fill, and some of a letter on
  // one.
  func markings(in area: CGRect) throws -> Double {
    let pixels = try pixels(in: area)
    let corner = try XCTUnwrap(pixels.first)
    let marked = pixels.count { pixel in
      zip(pixel, corner).contains { abs(Int($0) - Int($1)) > 80 }
    }
    return Double(marked) / Double(pixels.count)
  }

  // The average of the color channels in `area`, in points, from 0 for black to
  // 1 for white.
  func brightness(in area: CGRect) throws -> Double {
    let pixels = try pixels(in: area)
    let total = pixels.reduce(0) { total, pixel in
      total + pixel.reduce(0) { $0 + Int($1) }
    }
    // The fourth byte, for the alpha the screenshot doesn't have, is full.
    return Double(total - 255 * pixels.count) / Double(pixels.count * 3 * 255)
  }

  // The four bytes of each of the area's pixels, drawn anew at one per point.
  private func pixels(in area: CGRect) throws -> [Data] {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.preferredRange = .standard
    let part = UIGraphicsImageRenderer(size: area.size, format: format)
      .image { _ in
        draw(at: CGPoint(x: -area.minX, y: -area.minY))
      }
    let image = try XCTUnwrap(part.cgImage)
    let bytes = try XCTUnwrap(image.dataProvider?.data as Data?)
    XCTAssertEqual(image.bitsPerPixel, 32)
    return (0..<image.height)
      .flatMap { y in
        (0..<image.width)
          .map { x in
            let start = y * image.bytesPerRow + x * 4
            return bytes[start..<start + 4]
          }
      }
  }
}
