import ScreenrKit
import SwiftUI

// How large a post's words are: the longer, the smaller.
enum CircleWordSize {
  case large
  case medium
  case small
  // Beside a poster, whatever their length.
  case row

  init(_ words: String) {
    switch words.count {
    case ...90: self = .large
    case ...240: self = .medium
    default: self = .small
    }
  }

  var font: Font {
    switch self {
    case .large: .title.weight(.bold)
    case .medium: .title3.weight(.semibold)
    case .small: .body
    case .row: .subheadline
    }
  }

  // The lines they have before More.
  var lines: Int { self == .row ? 5 : 8 }
}

// An entry's words, in white, cut off after a few lines, with More for the
// rest, or a spoiler's cover in their place until the reader reveals them.
struct CircleWords: View {
  let feed: FeedModel
  let item: FeedItem
  let size: CircleWordSize
  @State private var isCut = false

  var body: some View {
    if let removed = item.removedLabel {
      RemovedLabel(text: removed)
    } else if feed.isHidden(item) {
      Button {
        feed.reveal(item)
      } label: {
        Label(
          size == .row ? "Spoilers · Reveal" : "Contains spoilers · Reveal",
          systemImage: "eye.slash"
        )
      }
      .buttonStyle(.feedAction)
    } else if let words = item.content.body, !words.isEmpty {
      let isOpen = feed.showsAllWords(of: item)
      VStack(alignment: .leading, spacing: 8) {
        MentionBody(text: words, mentions: item.content.mentions)
          .font(size.font)
          .foregroundStyle(.white)
          .lineLimit(isOpen ? nil : size.lines)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("words")
          .onPreferenceChange(Text.LayoutKey.self) { layouts in
            isCut = layouts.contains { $0.layout.isTruncated }
          }
        if isCut, !isOpen {
          InlineTextAction(words: "More") {
            Button("More") { feed.showAllWords(of: item) }
          }
        }
      }
    }
  }
}

private struct RemovedLabel: View {
  let text: String
  @Environment(\.posterPalette) private var palette

  var body: some View {
    Text(text)
      .font(.subheadline)
      .foregroundStyle(Color(palette.soft))
  }
}

// The author, linked to their profile, and what they did when, on one line
// that wraps, such as "Ben Ortiz recommends · 2h · Edited". At accessibility
// sizes their photo sits above it.
struct CircleByline: View {
  let entry: FeedEntry
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.posterPalette) private var palette

  var body: some View {
    let item = entry.item
    NavigationLink(value: Destination.profile(username: item.username)) {
      let layout =
        size.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
        : AnyLayout(HStackLayout(alignment: .center, spacing: 7))
      layout {
        Avatar(Avatar.Member(item), size: 24)
        RelativeTimeText(entry.visibleActivity) { time in
          Text(
            AttributedString(
              name: item.displayName,
              then: " " + item.activityLine(style: .circle, time: time)
            )
          )
        }
        .font(.footnote)
        .foregroundStyle(Color(palette.soft))
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
      }
      .padding(.vertical, 4)
      .frame(minHeight: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

extension AttributedString {
  // A person's name, bold and white, before quieter text on the same line.
  nonisolated init(name: String, then rest: String) {
    var line = AttributedString(name)
    line.foregroundColor = .white
    line.inlinePresentationIntent = .stronglyEmphasized
    line += AttributedString(rest)
    self = line
  }
}
