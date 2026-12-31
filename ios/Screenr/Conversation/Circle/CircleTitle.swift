import ScreenrKit
import SwiftUI

// A post's movie or show, which opens its page: the name, large, in the
// poster's color; the author's stars beside the kind and year; any season
// label; and the title's place in the author's top 10.
struct CircleTitle: View {
  let item: FeedItem
  let title: EntryTitle
  let sizes: CircleTitleSizes
  @Environment(\.posterPalette) private var palette

  var body: some View {
    NavigationLink(value: title.destination) {
      VStack(alignment: .leading, spacing: 4) {
        FittedTitle(name: title.name, sizes: sizes)
          .foregroundStyle(Color(palette.accent))
        FlowLayout(spacing: 7, lineSpacing: 4) {
          if let rating = item.content.rating {
            CircleStars(rating: rating)
          }
          Text(title.details)
            .foregroundStyle(Color(palette.soft))
        }
        ForEach(labels, id: \.self) { label in
          Text(label)
            .fontWeight(.semibold)
            .foregroundStyle(Color(palette.accent))
        }
      }
      .font(.footnote)
      .multilineTextAlignment(.leading)
      .frame(minHeight: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  private var labels: [String] {
    [item.discussionLabel, item.topTenLine].compactMap(\.self)
  }
}

private struct CircleStars: View {
  let rating: Int
  @Environment(\.posterPalette) private var palette

  var body: some View {
    HStack(spacing: 1.5) {
      ForEach(1...5, id: \.self) { star in
        Image(systemName: "star.fill")
          .opacity(star <= rating ? 1 : 0.28)
      }
    }
    .font(.caption)
    .foregroundStyle(Color(palette.accent))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(ReviewStars.symbols(rating))
  }
}

// A title's point sizes at the default text size, by where it shows.
struct CircleTitleSizes {
  // The largest a title is, and the smallest it shrinks to on one line.
  let most: CGFloat
  let least: CGFloat
  // The size of one that wraps instead.
  let wrapped: CGFloat

  static let row = CircleTitleSizes(most: 38, least: 28, wrapped: 32)
  static let review = CircleTitleSizes(most: 44, least: 34, wrapped: 38)
  // At accessibility sizes, which scale it further.
  static let large = CircleTitleSizes(most: 40, least: 30, wrapped: 34)
}

// A title in heavy, narrow capitals that shrinks to fit one line, and then
// wraps instead, smaller still where a word wouldn't fit whole.
private struct FittedTitle: View {
  let name: String
  let sizes: CircleTitleSizes
  // The length itself, since a scaled metric rounds to a whole pixel, which
  // would make a scaled 1 a coarse factor.
  @ScaledMetric(relativeTo: .largeTitle) private var hundred: CGFloat = 100

  var body: some View {
    let name = name.uppercased()
    let scale = hundred / 100
    ViewThatFits(in: .horizontal) {
      text(name, size: sizes.most * scale)
        .lineLimit(1)
        .minimumScaleFactor(sizes.least / sizes.most)
        .fitting(width(of: [name], size: sizes.least * scale))
      let words = name.split(separator: " ").map(String.init)
      wrapped(name, words, size: sizes.wrapped * scale)
      wrapped(name, words, size: sizes.wrapped * scale * 0.8)
      wrapped(name, words, size: sizes.wrapped * scale * 0.6)
      wrapped(name, words, size: sizes.wrapped * scale * 0.45)
    }
    .fixedSize(horizontal: false, vertical: true)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(self.name)
  }

  private func wrapped(_ name: String, _ words: [String], size: CGFloat) -> some View {
    text(name, size: size)
      .fitting(width(of: words, size: size))
  }

  private func text(_ name: String, size: CGFloat) -> some View {
    Text(name)
      .font(.system(size: size, weight: .black))
      .fontWidth(.compressed)
      .lineHeight(.multiple(factor: 0.86))
      // Lines this close leave the last one's letters standing out below.
      .padding(.bottom, size * 0.2)
  }

  // The widest of the lines, with a little to spare for rounding.
  private func width(of lines: [String], size: CGFloat) -> CGFloat {
    let font = UIFont.systemFont(ofSize: size, weight: .black, width: .compressed)
    let widths = lines.map { ($0 as NSString).size(withAttributes: [.font: font]).width }
    return (widths.max() ?? 0).rounded(.up) + 2
  }
}

extension View {
  // Fills the width it's offered, and fits one no narrower than `width`.
  fileprivate func fitting(_ width: CGFloat) -> some View {
    frame(minWidth: 0, idealWidth: width, maxWidth: .infinity, alignment: .leading)
  }
}
