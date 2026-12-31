import ScreenrKit
import SwiftUI

// The feed's small actions, such as Reply, reaction counts, and View 2 replies:
// compact to look at, with a hit area at least 44 points tall. A filled action
// sits in a capsule, tinted when it shows the reader's choice; a text action
// has none. A label of several lines keeps the corners of a one-line capsule,
// since a taller capsule's would cut into its words. Destructive actions are
// red. In Circle, a filled action takes its post's colors.
struct FeedActionStyle: ButtonStyle {
  enum Kind {
    case filled
    case chosen
    case text

    // The shape behind the label; a text action's is clear.
    var fill: Color {
      switch self {
      case .filled: Color(uiColor: .secondarySystemFill)
      case .chosen: .accentColor.opacity(0.2)
      case .text: .clear
      }
    }
  }

  var kind = Kind.filled

  func makeBody(configuration: Configuration) -> some View {
    FeedActionLabel(kind: kind, role: configuration.role, isPressed: configuration.isPressed) {
      configuration.label
    }
  }
}

extension ButtonStyle where Self == FeedActionStyle {
  static var feedAction: FeedActionStyle { FeedActionStyle() }
  static var feedText: FeedActionStyle { FeedActionStyle(kind: .text) }

  static func feedAction(chosen: Bool) -> FeedActionStyle {
    FeedActionStyle(kind: chosen ? .chosen : .filled)
  }
}

// The look of a feed action, also used for labels that are not buttons'
// own, such as React's menu.
struct FeedActionLabel<Label: View>: View {
  let kind: FeedActionStyle.Kind
  var role: ButtonRole?
  var isPressed = false
  @ViewBuilder let label: () -> Label
  @Environment(\.isEnabled) private var isEnabled
  @Environment(\.conversationLook) private var look
  @Environment(\.posterPalette) private var palette
  // Half the height of a line of the label's text.
  @ScaledMetric(relativeTo: .subheadline) private var halfLine: CGFloat = 10
  private let verticalPadding: CGFloat = 6

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: halfLine + verticalPadding)
    label()
      .font(.subheadline)
      .foregroundStyle(foreground)
      .padding(.horizontal, kind == .text ? 0 : 12)
      .padding(.vertical, verticalPadding)
      .background(isRaised ? Color(palette.raised) : kind.fill, in: shape)
      .frame(minHeight: 44)
      .contentShape(Rectangle())
      .opacity(isPressed ? 0.6 : 1)
  }

  // The accent would lose its contrast on a fill in Circle, where the text is
  // white instead.
  private var isRaised: Bool { look == .circle && kind == .filled }

  // An unavailable action reads as muted text, which keeps its contrast.
  private var foreground: AnyShapeStyle {
    if !isEnabled { return AnyShapeStyle(.muted) }
    if role == .destructive { return AnyShapeStyle(.danger) }
    return isRaised ? AnyShapeStyle(.white) : AnyShapeStyle(.tint)
  }
}

// A text action beside or between lines of text, such as a synopsis's More or
// the Rotten Tomatoes link above it. Only its words take up room there, and
// its hit area reaches past them.
struct InlineTextAction<Action: View>: View {
  let words: String
  @ViewBuilder let action: () -> Action

  var body: some View {
    Text(words)
      .font(.subheadline)
      .hidden()
      .overlay {
        action()
          .buttonStyle(.feedText)
          .fixedSize(horizontal: false, vertical: true)
      }
  }
}
