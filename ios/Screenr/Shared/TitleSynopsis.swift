import SwiftUI

// A title's synopsis, or a person's bio, cut to three lines. Where that hides
// any of it, More shows the rest in place, for good: `isOpen` is the screen's,
// so it outlasts the page's refreshes. VoiceOver reads the whole text either
// way.
struct TitleSynopsis: View {
  let text: String
  @Binding var isOpen: Bool
  var identifier = "synopsis"
  @State private var isCut = false
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    // More follows the last line, or goes beneath large text.
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
      : AnyLayout(HStackLayout(alignment: .lastTextBaseline, spacing: 12))
    layout {
      Text(text)
        .lineLimit(isOpen ? nil : 3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onPreferenceChange(Text.LayoutKey.self) { layouts in
          isCut = layouts.contains { $0.layout.isTruncated }
        }
        .accessibilityIdentifier(identifier)
      if isCut, !isOpen {
        InlineTextAction(words: "More") {
          Button("More") { isOpen = true }
        }
      }
    }
  }
}
