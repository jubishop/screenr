import SwiftUI
import Testing
import UIKit

@testable import Screenr

// SwiftUI resolves colors on its rendering thread while something animates,
// such as Find a title's lists coming back as a search closes.
@MainActor
struct TextColorTests {
  @Test func resolvesForEachThemeOffTheMainActor() async {
    for color in [Color.onAccent, .danger] {
      let light = await resolve(UIColor(color), in: .light)
      let dark = await resolve(UIColor(color), in: .dark)
      #expect(light != dark)
    }
  }

  @concurrent
  private func resolve(_ color: UIColor, in style: UIUserInterfaceStyle) async -> UIColor {
    color.resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
  }
}
