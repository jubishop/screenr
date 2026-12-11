import ScreenrKit
import SwiftUI

// A post's, comment's, or review's text, in which each friend's mention
// opens their profile on the current tab, as a profile link does.
struct MentionBody: View {
  let text: String
  let mentions: [Mention]
  @Environment(ShellModel.self) private var shell

  var body: some View {
    Text(AttributedString(body: text, mentions: mentions))
      .textSelection(.enabled)
      .environment(
        \.openURL,
        OpenURLAction { url in shell.router.open(url) ? .handled : .systemAction }
      )
  }
}
