import SwiftUI

// Pictures with words beneath, such as a title's cast and crew, in one row
// that scrolls sideways to the screen's edges. Each item has a column as wide
// as its picture or its longest word, so no word breaks, up to the width that
// shows between the page's margins.
struct SidewaysRow<Item: Identifiable, Shown: View, Words: View>: View {
  let items: [Item]
  // The width of an item's picture, and where it sits in the item's column.
  let picture: CGFloat
  var place = PicturePlace.middle
  // The least width of a column, or nil for the picture's.
  var column: CGFloat?
  // The page's margin on each side, which the row scrolls through.
  let margin: CGFloat
  @ViewBuilder let shown: (Item) -> Shown
  // The item's words as `shown` draws them, but each on a line of its own, so
  // as wide as the widest. They are only measured.
  @ViewBuilder let words: (Item) -> Words

  var body: some View {
    ScrollView(.horizontal) {
      SidewaysLayout(picture: picture, place: place, column: column ?? picture, margin: margin) {
        ForEach(items) { item in
          shown(item)
          words(item)
            .hidden()
        }
        // As wide as the row shows between the page's margins.
        Color.clear
          .containerRelativeFrame(.horizontal)
          .hidden()
      }
    }
    .scrollIndicators(.hidden)
    .contentMargins(.horizontal, margin, for: .scrollContent)
  }
}

nonisolated enum PicturePlace {
  case leading
  case middle

  // How far into a column this wide the picture starts.
  func inset(of picture: CGFloat, in column: CGFloat) -> CGFloat {
    switch self {
    case .leading: 0
    case .middle: (column - picture) / 2
    }
  }
}

// Places items side by side. Each is two views, what shows and its widest
// words, which are only measured, and the last view, also only measured, is as
// wide as the row shows.
private struct SidewaysLayout: Layout {
  let picture: CGFloat
  let place: PicturePlace
  let column: CGFloat
  let margin: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let columns = columns(of: subviews)
    let heights = columns.map { $0.item.sizeThatFits($0.room).height }
    return CGSize(width: columns.last?.end ?? 0, height: heights.max() ?? 0)
  }

  func placeSubviews(
    in bounds: CGRect,
    proposal: ProposedViewSize,
    subviews: Subviews,
    cache: inout ()
  ) {
    for column in columns(of: subviews) {
      let corner = CGPoint(x: bounds.minX + column.start, y: bounds.minY)
      column.item.place(at: corner, proposal: column.room)
      column.words.place(at: corner, proposal: .unspecified)
    }
    subviews.last?.place(at: bounds.origin, proposal: .unspecified)
  }

  private struct Column {
    let item: LayoutSubview
    let words: LayoutSubview
    let start: CGFloat
    let width: CGFloat

    var end: CGFloat { start + width }
    var room: ProposedViewSize { ProposedViewSize(width: width, height: nil) }
  }

  private func columns(of subviews: Subviews) -> [Column] {
    guard let shown = subviews.last?.sizeThatFits(.unspecified).width else { return [] }
    let items = stride(from: 0, to: subviews.count - 1, by: 2)
    let widths = items.map { index in
      // Text offered exactly its own width, rounded down, would wrap again.
      let words = subviews[index + 1].sizeThatFits(.unspecified).width.rounded(.up)
      return max(column, min(words, shown))
    }
    let gap = SidewaysGap.width(
      between: widths,
      picture: picture,
      place: place,
      shown: shown,
      margin: margin
    )
    var start: CGFloat = 0
    return zip(items, widths)
      .map { index, width in
        defer { start += width + gap }
        return Column(
          item: subviews[index],
          words: subviews[index + 1],
          start: start,
          width: width
        )
      }
  }
}

// The gap between columns, which is wider than its least where the screen's
// edge would otherwise fall between two items, or show nearly all of the last
// one's picture. So the edge cuts through a picture, which shows that the row
// scrolls. Only a column too wide for that leaves none cut.
nonisolated enum SidewaysGap {
  static let least: CGFloat = 12

  // `widths` are the columns, and `shown` is what shows between the page's
  // margins, the last of which the row scrolls through.
  static func width(
    between widths: [CGFloat],
    picture: CGFloat,
    place: PicturePlace,
    shown: CGFloat,
    margin: CGFloat
  ) -> CGFloat {
    let least = Self.least
    let all = widths.reduce(0, +) + least * CGFloat(max(widths.count - 1, 0))
    guard all > shown else { return least }
    let edge = shown + margin
    var gap = least
    var before: CGFloat = 0
    for (index, width) in widths.enumerated() {
      let gaps = CGFloat(index)
      let start = before + place.inset(of: picture, in: width)
      // The edge cuts the last picture that shows at least a quarter, and
      // leaves at most three quarters of it.
      guard start + gaps * least + picture / 4 <= edge else { break }
      if index > 0 { gap = max(least, (edge - start - picture * 3 / 4) / gaps) }
      before += width
    }
    return gap
  }
}
