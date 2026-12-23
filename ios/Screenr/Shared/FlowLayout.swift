import SwiftUI

// Lays its views out in a row that wraps onto more lines as needed, such as
// an entry's actions and reaction counts at large text sizes. Views that
// `sharesFlowLine()` marks belong on one line: the first gets only the room
// the others leave, so a `ViewThatFits` there narrows before they wrap.
struct FlowLayout: Layout {
  var spacing: CGFloat = 8
  var lineSpacing: CGFloat = 4
  var alignment: HorizontalAlignment = .leading

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let lines = arrange(subviews, width: proposal.width ?? .infinity)
    let width = lines.map(\.width).max() ?? 0
    let height = lines.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(lines.count - 1, 0))
    return CGSize(width: width, height: height)
  }

  func placeSubviews(
    in bounds: CGRect,
    proposal: ProposedViewSize,
    subviews: Subviews,
    cache: inout ()
  ) {
    var y = bounds.minY
    // The width that `sizeThatFits` arranged for: `bounds` is only as wide as
    // the longest line, which leaves the views that share one less room.
    for line in arrange(subviews, width: proposal.width ?? .infinity) {
      var x: CGFloat =
        switch alignment {
        case .center: bounds.minX + (bounds.width - line.width) / 2
        case .trailing: bounds.maxX - line.width
        default: bounds.minX
        }
      for item in line.items {
        let size = item.size
        subviews[item.index]
          .place(
            at: CGPoint(x: x, y: y + (line.height - size.height) / 2),
            proposal: ProposedViewSize(size)
          )
        x += size.width + spacing
      }
      y += line.height + lineSpacing
    }
  }

  private struct Line {
    var items: [(index: Int, size: CGSize)] = []
    var width: CGFloat = 0
    var height: CGFloat = 0
  }

  // Each view at its ideal size, no wider than its room, in lines that fit.
  private func arrange(_ subviews: Subviews, width: CGFloat) -> [Line] {
    var lines: [Line] = []
    var line = Line()
    let sharing = subviews.indices.filter { subviews[$0][SharesFlowLine.self] }
    let shared = sharing.dropFirst()
      .map { spacing + subviews[$0].sizeThatFits(.unspecified).width }
      .reduce(0, +)
    for index in subviews.indices {
      let room = index == sharing.first ? max(width - shared, 0) : width
      var size = subviews[index].sizeThatFits(.unspecified)
      if size.width > room {
        size = subviews[index].sizeThatFits(ProposedViewSize(width: room, height: nil))
      }
      let needed = line.items.isEmpty ? size.width : line.width + spacing + size.width
      if !line.items.isEmpty, needed > width {
        lines.append(line)
        line = Line()
      }
      line.width = line.items.isEmpty ? size.width : line.width + spacing + size.width
      line.height = max(line.height, size.height)
      line.items.append((index, size))
    }
    if !line.items.isEmpty { lines.append(line) }
    return lines
  }
}

private nonisolated struct SharesFlowLine: LayoutValueKey {
  static let defaultValue = false
}

extension View {
  // Marks a view of a `FlowLayout` that belongs on one line with the others
  // so marked.
  func sharesFlowLine() -> some View {
    layoutValue(key: SharesFlowLine.self, value: true)
  }
}
