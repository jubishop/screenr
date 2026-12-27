import ScreenrKit
import SwiftUI

// A title's US release status in a title list, such as "In theaters · Digital
// Nov 20". Nothing shows without a status label.
struct TitleStatusLine: View {
  let release: TitleRelease?

  var body: some View {
    if let text = release?.text {
      Text(text)
        .font(.footnote.weight(.semibold))
    }
  }
}
