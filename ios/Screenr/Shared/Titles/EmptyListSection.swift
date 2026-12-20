import ScreenrKit
import SwiftUI

// Why a list shows no titles, with what it offers: Find a title, or its In
// theaters mode in place of this screen, as the At home and In theaters
// switch shows it.
struct EmptyListSection: View {
  let title: String
  let message: String
  let action: EmptyListAction?
  // The screen the list is on.
  let destination: Destination
  @Environment(ShellModel.self) private var shell

  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: 4) {
        ListHeader(title)
        Text(message)
      }
      switch action {
      case .findTitle:
        Button("Find a title") {
          shell.router.open(.search())
        }
      case .inTheaters:
        Button("See In theaters") {
          ListModePicker.show(.inTheaters, of: destination, router: shell.router)
        }
      case nil:
        EmptyView()
      }
    }
  }
}
