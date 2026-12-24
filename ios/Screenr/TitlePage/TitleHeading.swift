import CoreFoundation
import ScreenrKit
import SwiftUI

// A title's poster beside its details, name, and the viewer's status, or above
// them at the accessibility sizes and wherever a word of the name or status
// would break beside it, as on a narrow screen.
struct TitleHeading: View {
  let header: TitleHeader
  let contentRating: String?
  let model: TitlePageModel
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HeadingLayout(stacks: typeSize.isAccessibilitySize) {
      PosterImage(path: header.title.posterPath, name: header.title.name, width: 110)
      VStack(alignment: .leading, spacing: 4) {
        DetailsLine(details: header.details, rating: contentRating)
        Text(header.title.name)
          .font(.title2.bold())
        WatchStatusButton(header: header, model: model, look: .page) { model.sheet = .status }
          .disabled(model.write == .saving)
      }
      // The name and status with each word on a line of its own, so as wide
      // as the widest.
      VStack {
        Text(header.title.name.wordPerLine)
          .font(.title2.bold())
        FeedActionLabel(kind: .filled) {
          WatchStatusLabel(name: header.statusShortName.wordPerLine, symbol: header.statusSymbol)
        }
      }
      .hidden()
    }
  }
}

// Places the first view, the poster, beside the second, or above it when told
// to stack or where the room beside it is narrower than the third, which is
// only measured.
private struct HeadingLayout: Layout {
  let stacks: Bool

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let place = headingPlace(among: subviews, in: proposal.width)
    let heading = CGRect(origin: place.corner, size: subviews[1].sizeThatFits(place.room))
    return heading.union(CGRect(origin: .zero, size: subviews[0].sizeThatFits(.unspecified))).size
  }

  func placeSubviews(
    in bounds: CGRect,
    proposal: ProposedViewSize,
    subviews: Subviews,
    cache: inout ()
  ) {
    subviews[0].place(at: bounds.origin, proposal: .unspecified)
    // The room that `sizeThatFits` measured the heading in: offered its own
    // size instead, rounded to a pixel, text that just fits would wrap again.
    let place = headingPlace(among: subviews, in: proposal.width)
    let corner = CGPoint(x: bounds.minX + place.corner.x, y: bounds.minY + place.corner.y)
    subviews[1].place(at: corner, proposal: place.room)
    subviews[2].place(at: corner, proposal: .unspecified)
  }

  // Where the second view starts, and the room it has there.
  private func headingPlace(
    among subviews: Subviews,
    in proposed: CGFloat?
  ) -> (corner: CGPoint, room: ProposedViewSize) {
    let width = proposed ?? .infinity
    let poster = subviews[0].sizeThatFits(.unspecified)
    let beside = poster.width + 16
    let fits = subviews[2].sizeThatFits(.unspecified).width <= width - beside
    let corner = stacks || !fits ? CGPoint(x: 0, y: poster.height + 12) : CGPoint(x: beside, y: 0)
    return (corner, ProposedViewSize(width: width - corner.x, height: nil))
  }
}

// The kind and year, then the US content rating, if any, in a thin outline of
// the line's own color and size, as on the web: "Movie · 2024 · PG-13". The
// rating moves beneath when the line is too narrow for it.
private struct DetailsLine: View {
  let details: String
  let rating: String?
  @ScaledMetric(relativeTo: .subheadline) private var inset = 4.0

  var body: some View {
    FlowLayout(spacing: 4, lineSpacing: 2) {
      Text(rating == nil ? details : "\(details) ·")
      if let rating {
        Text(rating)
          .padding(.horizontal, inset)
          .overlay {
            RoundedRectangle(cornerRadius: 4).strokeBorder(lineWidth: 1)
          }
      }
    }
    .font(.subheadline.weight(.semibold))
    .foregroundStyle(.muted)
  }
}

extension String {
  // The text with a new line at each place where a line could wrap, which in
  // Chinese and Japanese is within a word too.
  fileprivate var wordPerLine: String {
    let text = self as NSString
    let tokenizer = CFStringTokenizerCreate(
      nil,
      text,
      CFRange(location: 0, length: text.length),
      kCFStringTokenizerUnitLineBreak,
      nil
    )
    var words: [String] = []
    while CFStringTokenizerAdvanceToNextToken(tokenizer) != [] {
      let word = CFStringTokenizerGetCurrentTokenRange(tokenizer)
      words.append(
        text.substring(with: NSRange(location: word.location, length: word.length))
          .trimmingCharacters(in: .whitespacesAndNewlines)
      )
    }
    return words.joined(separator: "\n")
  }
}
