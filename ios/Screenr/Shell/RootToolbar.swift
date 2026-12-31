import ScreenrKit
import SwiftUI

extension View {
  // The toolbar at the root of a tab: the bell with the unread count on every
  // tab, the wordmark on Circle, and the Settings gear on You.
  func rootToolbar(for tab: AppTab) -> some View {
    modifier(RootToolbar(tab: tab))
  }
}

private struct RootToolbar: ViewModifier {
  let tab: AppTab
  @Environment(ShellModel.self) private var shell
  // The screen's own text size: a bar gives its items at most xxLarge.
  @Environment(\.dynamicTypeSize) private var textSize
  // The accent of Circle's top post, which the wordmark's dot takes.
  @State private var accent: RGBColor?

  func body(content: Content) -> some View {
    content
      .onPreferenceChange(TopPostAccent.self) { accent = $0 }
      // Find's search field is always there, and iOS first opens a list under
      // one with a large title collapsed, so its title stays small.
      .toolbarTitleDisplayMode(tab == .circle || tab == .find ? .inline : .automatic)
      .toolbar {
        if tab == .circle {
          // Bars keep their size, so the large content viewer shows the
          // wordmark at large text sizes.
          ToolbarItem(placement: .principal) {
            Wordmark(
              font: .system(.title2, weight: .heavy),
              circleDot: Color(accent ?? PosterPalette.green.accent)
            )
            .animation(.smooth(duration: 0.4), value: accent)
            .accessibilityShowsLargeContentViewer()
          }
        }
        if tab == .you {
          ToolbarItem(placement: .topBarTrailing) {
            Button {
              shell.router.sheet = .settings
            } label: {
              Label("Settings", systemImage: "gearshape")
            }
          }
        }
        ToolbarItem(placement: .topBarTrailing) {
          BellButton(badge: shell.unreadBadge, textSize: textSize) {
            shell.router.sheet = .notifications
          }
        }
      }
  }
}

// Opens Notifications, with a badge counting the unread ones.
struct BellButton: View {
  let badge: String?
  // The text size of the screen under the bar.
  let textSize: DynamicTypeSize
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      if let drawnBadge {
        Image(systemName: "bell")
          .accessibilityLabel("Notifications")
          .overlay { BarBadge(count: drawnBadge) }
      } else {
        Label("Notifications", systemImage: "bell")
      }
    }
    .badge(drawnBadge == nil ? badge : nil)
    // The viewer would name a drawn badge's count in place of the button.
    .accessibilityShowsLargeContentViewer {
      Label("Notifications", systemImage: "bell")
    }
    .accessibilityIdentifier("bell")
  }

  // A bar's symbols stop growing at xxLarge, but the system's badge grows with
  // the screen's text, whatever limit the button sets, until it covers the
  // bell and cuts off its count. So past xxLarge the bell draws its own.
  private var drawnBadge: String? {
    textSize > .xxLarge ? badge : nil
  }
}

// A badge that looks and sits as the system's does on a bar's symbol at
// xxLarge, the most a bar gives its items.
private struct BarBadge: View {
  let count: String

  var body: some View {
    // From the symbol's middle, the system's badge ends a fixed distance
    // toward the trailing edge, however wide the count, and sits a fixed
    // distance up.
    Color.clear
      .frame(width: 52, height: 0)
      .overlay(alignment: .trailing) {
        Text(count)
          .font(.caption.weight(.medium))
          .foregroundStyle(.white)
          .padding(.horizontal, 4)
          .padding(.vertical, 2)
          .frame(minWidth: 23)
          .background(.red, in: .capsule)
          .fixedSize()
      }
      .offset(y: -15.5)
      // Without this, the bell shows through the badge, since the bar's glass
      // blends its items' colors.
      .environment(\.backgroundMaterial, nil)
  }
}
