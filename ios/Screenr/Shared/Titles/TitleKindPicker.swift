import ScreenrKit
import SwiftUI

// The All, Movies, and TV filter above a title list, such as Watch together,
// a Want to watch page, or a person's page.
struct TitleKindPicker: View {
  enum Width {
    // Segments as wide as their titles, which a list row's full width clips.
    case titles
    // Equal segments across the page.
    case page
  }

  @Binding var filter: TitleKindFilter
  var width = Width.titles

  var body: some View {
    Picker("Title type", selection: $filter) {
      ForEach(TitleKindFilter.allCases) { filter in
        Text(filter.label).tag(filter)
      }
    }
    .pickerStyle(.segmented)
    .fixedSize(horizontal: width == .titles, vertical: true)
  }
}
