import ScreenrKit
import SwiftUI

// A post's actions as plain icons: the reader's watch status for its title,
// the one reaction icon, and Comment, with the replies' count. Down the
// post's trailing edge they stand in a column, with room above for ⋯, and at
// accessibility sizes on a line, which ⋯ ends. A spoiler's cover hides the
// reactions and Comment until the reader reveals it, and a removed post has
// no reactions.
struct CircleRail: View {
  let feed: FeedModel
  let entry: FeedEntry
  let viewer: String
  let header: TitleHeader?
  let arrangement: CircleIconArrangement

  private var item: FeedItem { entry.item }

  var body: some View {
    switch arrangement {
    case .column:
      VStack(alignment: .trailing, spacing: 0) { icons }
    case .line:
      HStack(spacing: 12) {
        FlowLayout(spacing: 20) { icons }
        Spacer(minLength: 0)
        EntryMenu(feed: feed, item: item, viewer: viewer, header: header)
          .equatable()
      }
    }
  }

  @ViewBuilder private var icons: some View {
    if let header {
      Button {
        feed.openStatus(item, viewer: viewer)
      } label: {
        let isChosen = header.status != nil
        CircleIconLabel(count: 0, isChosen: isChosen, arrangement: arrangement) { size in
          Image(systemName: header.statusSymbol)
            .symbolVariant(isChosen ? .fill : .none)
            .font(.system(size: size))
        }
      }
      .buttonStyle(.circleIcon)
      .disabled(feed.titleActions.write == .saving)
      .accessibilityLabel(header.statusShortName)
      .leavingConfirmation(feed.titleActions, at: .status, asking: feed.actsForTitle(of: item))
    }
    if !feed.isHidden(item) {
      if !item.isErased {
        ReactionTallyButton(
          feed: feed,
          target: ReactionTarget(entry: item.id),
          summary: item.reactions,
          arrangement: arrangement
        )
      }
      // Opens the composer beneath the discussion.
      Button {
        feed.open(.entry(item.id))
      } label: {
        CircleIconLabel(count: replies, isChosen: false, arrangement: arrangement) { size in
          Image(systemName: "bubble.left")
            .font(.system(size: size))
        }
      }
      .buttonStyle(.circleIcon)
      .accessibilityLabel(replies == 0 ? "Comment" : "Comment, \(replies)")
    }
  }

  private var replies: Int { entry.comments.count(where: \.isLive) }
}
