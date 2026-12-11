import ScreenrKit
import SwiftUI

// My services, which keeps titles on the viewer's saved services, or free
// while their free services count, with notes on what it leaves out and a way
// to change those services, on Find a title and profile title lists.
struct MyServicesSection<Notes: View>: View {
  @Binding var filter: ServiceFilter
  let countsFreeServices: Bool
  var disabled = false
  // Lines beneath the explanation, such as how many titles have unknown
  // viewing options.
  @ViewBuilder var notes: () -> Notes
  @Environment(ShellModel.self) private var shell

  var body: some View {
    Section {
      Toggle("My services", isOn: myServices)
        .disabled(disabled)
      // In its own row, since a subtitle or footer is too faint at its size.
      Text(ServiceFilter.note(countingFree: countsFreeServices))
        .font(.footnote)
      notes()
      Button("Edit services") {
        shell.router.sheet = .settings
      }
    }
  }

  private var myServices: Binding<Bool> {
    Binding(
      get: { filter == .myServices },
      set: { filter = $0 ? .myServices : .allServices }
    )
  }
}
