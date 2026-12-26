import ScreenrKit
import SwiftUI

// The first items of a ⋯ menu for a title away from its page, such as a feed
// entry's: Recommend and Rate or review, which show the member's choices.
struct TitleMenuItems: View {
  let header: TitleHeader
  let toggleRecommend: () -> Void
  let openReview: () -> Void

  var body: some View {
    Toggle(isOn: Binding(get: { header.recommended }, set: { _ in toggleRecommend() })) {
      Label(header.recommendShortName, systemImage: "hand.thumbsup")
    }
    Button(action: openReview) {
      Label(header.reviewLabel, systemImage: header.reviewSymbol)
    }
  }
}

// The ⋯ that opens such a menu, at the trailing edge of a tappable area at
// least 44 points square.
struct MoreActionsLabel: View {
  static let width: CGFloat = 44

  var minHeight: CGFloat = 0

  var body: some View {
    Label("More actions", systemImage: "ellipsis")
      .labelStyle(.iconOnly)
      .foregroundStyle(.muted)
      .frame(minWidth: Self.width, minHeight: max(44, minHeight), alignment: .trailing)
      .contentShape(Rectangle())
  }
}
