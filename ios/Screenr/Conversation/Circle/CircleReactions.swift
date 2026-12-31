import ScreenrKit
import SwiftUI

// Circle's reactions to an entry or reply: one icon with everyone's total,
// filled in once the reader has reacted. Tapping it opens and closes the
// seven in a `ReactionStrip`.
struct ReactionTallyButton: View {
  let feed: FeedModel
  let target: ReactionTarget
  let summary: [ReactionSummary]
  var arrangement = CircleIconArrangement.line
  // The heart's color before anyone reacts.
  var emptyColor = Color.white

  var body: some View {
    let tally = ReactionTally(summary)
    let look: ReactionIcon.Look = if case .own = tally.choice { .filled } else { .outlined }
    Button {
      feed.togglePicker(for: target)
    } label: {
      CircleIconLabel(
        count: tally.total,
        isChosen: look == .filled,
        color: tally.choice == .none ? emptyColor : .white,
        arrangement: arrangement
      ) {
        ReactionIcon(kind: tally.kind, look: look, size: $0)
      }
    }
    .buttonStyle(.circleIcon)
    .disabled(feed.state(of: target) == .saving)
    .accessibilityLabel(tally.label)
  }
}

// The seven reactions while their icon is open, each with its count, and the
// reader's own filled in, over who reacted. Tapping one reacts, switches the
// reader's reaction, or removes it. They share one line where they fit, and
// wrap at large text sizes.
struct ReactionStrip: View {
  let feed: FeedModel
  let target: ReactionTarget
  let summary: [ReactionSummary]
  let viewer: String
  @ScaledMetric private var iconSize: CGFloat = 20
  // As tall as a count, so the words line up beneath icons without one too.
  @ScaledMetric(relativeTo: .footnote) private var countHeight: CGFloat = 18
  @Environment(\.posterPalette) private var palette

  var body: some View {
    if feed.reactionPicker == target {
      VStack(alignment: .leading, spacing: 0) {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 0) {
            ForEach(ReactionKind.options, id: \.self) { kind in
              reaction(kind)
                .frame(maxWidth: .infinity)
            }
          }
          FlowLayout(spacing: 16, lineSpacing: 4) {
            ForEach(ReactionKind.options, id: \.self) { kind in
              reaction(kind)
            }
          }
          .padding(.horizontal, 8)
          .padding(.bottom, 8)
        }
        .padding(.horizontal, 6)
        WhoReacted(feed: feed, summary: summary, viewer: viewer)
          .padding(.horizontal, 16)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(.white.opacity(PosterPalette.bandOpacity))
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("reaction-picker")
    }
  }

  private func reaction(_ kind: ReactionKind) -> some View {
    let reaction = summary.first { $0.kind == kind && $0.count > 0 }
    let isOwn = reaction?.reacted == true
    return Button {
      Task { await feed.react(kind, to: target, summary: summary) }
    } label: {
      VStack(spacing: 5) {
        HStack(spacing: 4) {
          ReactionIcon(kind: kind, look: isOwn ? .filled : .outlined, size: min(iconSize, 36))
          if let reaction {
            Text("\(reaction.count)")
              .font(.footnote.weight(.semibold))
              .monospacedDigit()
          }
        }
        .foregroundStyle(isOwn ? Color(palette.accent) : .white)
        .frame(minHeight: max(24, countHeight))
        Text(kind.label)
          .font(.caption2)
          .foregroundStyle(Color(isOwn ? palette.accent : palette.soft))
      }
      .fixedSize()
      .frame(minWidth: 44, minHeight: 64)
      .contentShape(Rectangle())
    }
    .buttonStyle(.circleIcon)
    .disabled(feed.state(of: target) == .saving)
    .accessibilityLabel(reaction.map { "\(kind.label), \($0.count)" } ?? kind.label)
  }
}

// Where Circle's icons stand: in a column down a post's trailing edge, where a
// count hangs before its icon so the icons line up, or on a line, where it
// follows its icon.
enum CircleIconArrangement {
  case column
  case line
}

// One of Circle's plain action icons and its count, with a hit area at least
// 44 points square.
struct CircleIconLabel<Icon: View>: View {
  let count: Int
  let isChosen: Bool
  // Its color unless it's chosen.
  var color = Color.white
  let arrangement: CircleIconArrangement
  // Draws the icon at a symbol's point size.
  @ViewBuilder let icon: (CGFloat) -> Icon
  @ScaledMetric private var scaledSize: CGFloat = 20
  @Environment(\.posterPalette) private var palette

  var body: some View {
    let size = min(scaledSize, 36)
    let number = Text(count > 0 ? "\(count)" : "")
      .font(.footnote.weight(.semibold))
      .monospacedDigit()
      .fixedSize()
    HStack(spacing: 5) {
      // The gap keeps a post's words clear of a count, which can fill the
      // width. Without one, the icon's own width leaves more than that.
      if arrangement == .column, count > 0 { number.padding(.leading, 8) }
      icon(size)
        .frame(width: size * 1.35)
      if arrangement == .line, count > 0 { number }
    }
    .foregroundStyle(isChosen ? Color(palette.accent) : color)
    .frame(minWidth: 44, minHeight: 44, alignment: arrangement == .column ? .trailing : .leading)
    .contentShape(Rectangle())
  }
}

// Dims an icon while it's pressed. An icon that waits for a write keeps its
// look, since each write is brief.
struct CircleIconStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.opacity(configuration.isPressed ? 0.6 : 1)
  }
}

extension ButtonStyle where Self == CircleIconStyle {
  static var circleIcon: CircleIconStyle { CircleIconStyle() }
}
