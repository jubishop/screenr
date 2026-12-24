import ScreenrKit
import SwiftUI

// Links to Screenr's public privacy policy, terms, support page, and credits,
// which open in Safari, since the app doesn't claim those paths. Then the
// credits for the catalog's data, with TMDB's required notice, as a row, since
// a footer is too faint at its size.
struct AboutSection: View {
  var body: some View {
    Section {
      ForEach(PublicPage.allCases) { page in
        Link(destination: page.url) {
          Label(page.title, systemImage: page.systemImage)
        }
      }
      Text(
        "Streaming availability comes from [JustWatch](https://www.justwatch.com/), and movie and TV details and images from [TMDB](https://www.themoviedb.org/). This product uses the TMDB API but is not endorsed or certified by TMDB."
      )
      .font(.footnote)
    } header: {
      SectionHeading("About")
    }
  }
}
