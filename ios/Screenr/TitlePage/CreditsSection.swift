import ScreenrKit
import SwiftUI

// A title's cast and crew, as the server sends them: one row that scrolls
// sideways to the screen's edges, with each person's round photo over their
// name and role. A person opens their TMDB page in the browser.
struct CreditsSection: View {
  let people: [CreditedPerson]
  // The page's margin on each side, which the row scrolls through.
  let margin: CGFloat
  @ScaledMetric private var photo = 68.0
  @ScaledMetric private var column = 76.0

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Cast and crew")
        .font(.title3.bold())
      ScrollView(.horizontal) {
        CreditsLayout(photo: photo, column: column, margin: margin) {
          ForEach(people) { person in
            CreditedPersonLink(person: person, photo: photo)
            // Each word on a line of its own, so as wide as the widest.
            CreditedPersonName(name: person.name.wordPerLine, role: person.role?.wordPerLine)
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
      .padding(.horizontal, -margin)
    }
  }
}

private struct CreditedPersonLink: View {
  let person: CreditedPerson
  let photo: CGFloat
  @Environment(\.imageSource) private var images

  var body: some View {
    // One view with or without a page, as the row's layout counts them.
    Group {
      if let page = person.tmdbURL {
        Link(destination: page) { label }
          .buttonStyle(.plain)
      } else {
        label
      }
    }
  }

  private var label: some View {
    VStack(spacing: 6) {
      // Photos are portraits, with the face above the middle.
      TMDBImage(
        request: images.person(person.photoPath),
        name: person.name,
        size: CGSize(width: photo, height: photo),
        outline: Circle(),
        focus: 0.2
      )
      CreditedPersonName(name: person.name, role: person.role)
    }
    .frame(maxWidth: .infinity)
    .contentShape(.rect)
  }
}

private struct CreditedPersonName: View {
  let name: String
  let role: String?

  var body: some View {
    VStack(spacing: 2) {
      Text(name)
        .fontWeight(.semibold)
      if let role {
        Text(role)
          .foregroundStyle(.muted)
      }
    }
    .font(.footnote)
    .multilineTextAlignment(.center)
    .fixedSize(horizontal: false, vertical: true)
  }
}

// Places people side by side. Each person is two views, theirs and their
// widest words, which are only measured, and the last view, also only
// measured, is as wide as the row shows. A long word widens its person's
// column instead of breaking, up to that width.
private struct CreditsLayout: Layout {
  let photo: CGFloat
  // The least width of a person's column.
  let column: CGFloat
  let margin: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let columns = columns(of: subviews)
    let heights = columns.map { $0.person.sizeThatFits($0.room).height }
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
      column.person.place(at: corner, proposal: column.room)
      column.words.place(at: corner, proposal: .unspecified)
    }
    subviews.last?.place(at: bounds.origin, proposal: .unspecified)
  }

  private struct Column {
    let person: LayoutSubview
    let words: LayoutSubview
    let start: CGFloat
    let width: CGFloat

    var end: CGFloat { start + width }
    var room: ProposedViewSize { ProposedViewSize(width: width, height: nil) }
  }

  private func columns(of subviews: Subviews) -> [Column] {
    guard let shown = subviews.last?.sizeThatFits(.unspecified).width else { return [] }
    let people = stride(from: 0, to: subviews.count - 1, by: 2)
    let widths = people.map { index in
      // Text offered exactly its own width, rounded down, would wrap again.
      let words = subviews[index + 1].sizeThatFits(.unspecified).width.rounded(.up)
      return max(column, min(words, shown))
    }
    let gap = CreditsGap.width(between: widths, photo: photo, shown: shown, margin: margin)
    var start: CGFloat = 0
    return zip(people, widths)
      .map { index, width in
        defer { start += width + gap }
        return Column(
          person: subviews[index],
          words: subviews[index + 1],
          start: start,
          width: width
        )
      }
  }
}

// The gap between people, which is wider than its least where the screen's
// edge would otherwise fall between two people, or show nearly all of the last
// one's photo. So the edge cuts through a photo, which shows that the row
// scrolls. Only a column too wide for that leaves none cut.
nonisolated enum CreditsGap {
  static let least: CGFloat = 12

  // `widths` are the people's columns, each with its photo in the middle, and
  // `shown` is what shows between the page's margins, the last of which the
  // row scrolls through.
  static func width(
    between widths: [CGFloat],
    photo: CGFloat,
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
      let start = before + (width - photo) / 2
      // The edge cuts the last photo that shows at least a quarter, and leaves
      // at most three quarters of it.
      guard start + gaps * least + photo / 4 <= edge else { break }
      if index > 0 { gap = max(least, (edge - start - photo * 3 / 4) / gaps) }
      before += width
    }
    return gap
  }
}
