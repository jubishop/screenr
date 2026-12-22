import ScreenrKit
import SwiftUI

// The All, Movies, and TV filter that Friends recommend and For you share.
struct KindFilterPicker: View {
  @Binding var filter: FindModel.KindFilter

  var body: some View {
    Picker("Title type", selection: $filter) {
      ForEach(FindModel.KindFilter.allCases, id: \.self) { kind in
        Text(kind.label).tag(kind)
      }
    }
    .pickerStyle(.segmented)
  }
}
