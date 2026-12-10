import ScreenrKit
import SwiftUI

// Shown when the server no longer accepts this build, until the member
// installs a newer one. Sends TestFlight installs to TestFlight and App Store
// installs to the App Store, never mentioning TestFlight on App Store builds.
struct RequiredUpdateView: View {
  @Environment(\.openURL) private var openURL
  @Environment(\.installSource) private var fixtureSource
  @State private var model = RequiredUpdateModel()

  var body: some View {
    MessageView(
      title: "Update Screenr",
      systemImage: "arrow.down.app",
      message:
        "This version of Screenr is no longer supported. Install the latest version to keep using it."
    ) {
      if case .ready(let source) = model.state {
        Button(source.updateButtonTitle) {
          openURL(source.updateURL)
        }
        .buttonStyle(.bordered)
      }
    }
    .background(Color(uiColor: .systemBackground))
    .task {
      await model.load(using: fixtureSource ?? SystemInstallSource())
    }
  }
}
