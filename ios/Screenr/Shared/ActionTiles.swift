import SwiftUI

// Equal tiles in one row, each a button or a link with an icon above a short
// label. Where any label doesn't fit its tile on one line, at any width or
// text size, they all stack as full-width rows with the icon beside the
// label, so no label is cut off. Each tile is a `Label` in the `.tile` style.
struct ActionTiles<Tiles: View>: View {
  @ViewBuilder let tiles: () -> Tiles

  var body: some View {
    ViewThatFits(in: .horizontal) {
      EqualColumns(spacing: 6) { tiles() }
        .labelStyle(TileLabelStyle(iconPlace: .above))
      VStack(spacing: 6) { tiles() }
        .labelStyle(TileLabelStyle(iconPlace: .beside))
    }
    .fixedSize(horizontal: false, vertical: true)
  }
}

// A tile, or a row as wide as the tiles. It fills its column. A `chosen` one,
// such as Recommended, is tinted, and the `current` one of a choice between
// views, such as Find a title's lists, is solid. Both fill their icons.
struct TileStyle: ButtonStyle {
  enum Kind {
    case plain
    case chosen
    case current

    var fill: Color {
      switch self {
      case .plain: FeedActionStyle.Kind.filled.fill
      case .chosen: FeedActionStyle.Kind.chosen.fill
      case .current: .accentColor
      }
    }
  }

  var kind = Kind.plain

  func makeBody(configuration: Configuration) -> some View {
    TileFace(kind: kind, isPressed: configuration.isPressed) { configuration.label }
  }
}

extension ButtonStyle where Self == TileStyle {
  static var tile: TileStyle { TileStyle() }

  static func tile(chosen: Bool) -> TileStyle { TileStyle(kind: chosen ? .chosen : .plain) }

  static func tile(current: Bool) -> TileStyle { TileStyle(kind: current ? .current : .plain) }
}

private struct TileFace<Label: View>: View {
  let kind: TileStyle.Kind
  let isPressed: Bool
  @ViewBuilder let label: () -> Label
  @Environment(\.isEnabled) private var isEnabled

  var body: some View {
    label()
      .symbolVariant(kind == .plain ? .none : .fill)
      .foregroundStyle(foreground)
      .padding(.horizontal, 4)
      .padding(.vertical, 10)
      .frame(maxWidth: .infinity, minHeight: 44, maxHeight: .infinity)
      .background(kind.fill, in: .rect(cornerRadius: 12))
      .contentShape(.rect)
      .opacity(isPressed ? 0.6 : 1)
  }

  private var foreground: AnyShapeStyle {
    if !isEnabled { return AnyShapeStyle(.muted) }
    return kind == .current ? AnyShapeStyle(.onAccent) : AnyShapeStyle(.tint)
  }
}

private struct TileLabelStyle: LabelStyle {
  enum IconPlace {
    case above
    case beside
  }

  let iconPlace: IconPlace
  // One height for every icon, which keeps the labels beneath them level.
  @ScaledMetric(relativeTo: .title3) private var iconHeight = 24.0

  func makeBody(configuration: Configuration) -> some View {
    switch iconPlace {
    case .above:
      VStack(spacing: 4) {
        configuration.icon
          .font(.title3)
          .frame(height: iconHeight)
        configuration.title
          .font(.caption)
      }
    case .beside:
      HStack(spacing: 8) {
        configuration.icon
        configuration.title
          .multilineTextAlignment(.leading)
      }
      .font(.caption)
    }
  }
}

// Views of one width and height, side by side across the width offered. At
// its ideal width each has room for the widest, which is what `ViewThatFits`
// compares with the line.
private struct EqualColumns: Layout {
  let spacing: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let widest = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
    let width =
      proposal.width ?? widest * CGFloat(subviews.count) + spacing * CGFloat(subviews.count - 1)
    let column = ProposedViewSize(width: columnWidth(in: width, of: subviews), height: nil)
    let height = subviews.map { $0.sizeThatFits(column).height }.max() ?? 0
    return CGSize(width: width, height: height)
  }

  func placeSubviews(
    in bounds: CGRect,
    proposal: ProposedViewSize,
    subviews: Subviews,
    cache: inout ()
  ) {
    let width = columnWidth(in: bounds.width, of: subviews)
    for index in subviews.indices {
      subviews[index]
        .place(
          at: CGPoint(x: bounds.minX + CGFloat(index) * (width + spacing), y: bounds.minY),
          proposal: ProposedViewSize(width: width, height: bounds.height)
        )
    }
  }

  private func columnWidth(in width: CGFloat, of subviews: Subviews) -> CGFloat {
    let count = CGFloat(subviews.count)
    return max(0, (width - spacing * (count - 1)) / max(count, 1))
  }
}
