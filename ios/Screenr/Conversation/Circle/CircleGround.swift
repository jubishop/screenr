import ScreenrKit
import SwiftUI

extension Color {
  nonisolated init(_ color: RGBColor) {
    self.init(.sRGB, red: color.red, green: color.green, blue: color.blue)
  }
}

extension EnvironmentValues {
  // The colors of the Circle post around a view, or of Circle itself.
  @Entry var posterPalette = PosterPalette.green
  // How the conversation around a view looks.
  @Entry var conversationLook = ConversationLook.standard
}

// Circle's posts, discussions included, take their colors from posters and
// have one reaction icon, unlike profiles' and title pages'.
enum ConversationLook {
  case standard
  case circle
}

// A post's background: its poster's glow, which stretches over the whole
// post, or a plain color without one.
struct PosterGround: View {
  let palette: PosterPalette
  let glow: CGImage?

  var body: some View {
    ZStack {
      Color(palette.ground)
      if let glow {
        Image(decorative: glow, scale: 1)
          .resizable()
          .interpolation(.high)
          .transition(.opacity)
      }
    }
  }
}

// The post at the top of Circle, whose colors the bar above it takes. Apart
// from the feed's own state, so only the bar changes as it does.
@Observable
final class TopPost {
  struct Look: Equatable {
    let entry: String
    let palette: PosterPalette
    let glow: CGImage?

    static func == (old: Look, new: Look) -> Bool {
      old.entry == new.entry && old.palette == new.palette && old.glow === new.glow
    }
  }

  private(set) var look: Look?

  func show(_ look: Look) {
    guard look != self.look else { return }
    withAnimation(self.look == nil ? nil : .smooth(duration: 0.4)) { self.look = look }
  }

  func clear() { look = nil }
}

// Circle's top bar, behind the navigation bar's items: the top post's colors,
// or Circle's own without a post.
struct CircleBar: View {
  let top: TopPost

  var body: some View {
    let look = top.look
    Color.clear
      .frame(maxWidth: .infinity)
      .frame(height: 0)
      .background {
        ZStack {
          PosterGround(palette: look?.palette ?? .green, glow: look?.glow)
            .id(look?.entry)
            .transition(.opacity)
        }
        .ignoresSafeArea(edges: .top)
      }
      .allowsHitTesting(false)
      .accessibilityHidden(true)
      .preference(key: TopPostAccent.self, value: look?.palette.accent)
  }
}

// The accent of the post at the top of Circle, for the wordmark's dot.
struct TopPostAccent: PreferenceKey {
  static let defaultValue: RGBColor? = nil

  static func reduce(value: inout RGBColor?, nextValue: () -> RGBColor?) {
    value = value ?? nextValue()
  }
}

extension View {
  // Circle is dark in light mode too: its top bar, its composers, and its empty
  // and loading states. Screens and sheets that open from it follow the
  // system's setting, so attach those outside this. The tab bar, which they
  // share, is up to the tab's stack.
  func circleScreen() -> some View {
    let palette = PosterPalette.green
    return frame(maxWidth: .infinity, maxHeight: .infinity)
      .background { Color(palette.ground).ignoresSafeArea() }
      .tint(Color(palette.accent))
      .environment(\.posterPalette, palette)
      .environment(\.conversationLook, .circle)
      .environment(\.colorScheme, .dark)
      .toolbarColorScheme(.dark, for: .navigationBar)
  }
}
