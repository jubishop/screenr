import ScreenrKit
import SwiftUI

// Links to Screenr's public privacy policy, terms, support page, and credits.
// They open in Safari, since the app doesn't claim those paths.
struct AboutSection: View {
  var body: some View {
    Section {
      ForEach(PublicPage.allCases) { page in
        Link(destination: page.url) {
          Label(page.title, systemImage: page.systemImage)
        }
      }
    } header: {
      SectionHeading("About")
    }
  }
}
