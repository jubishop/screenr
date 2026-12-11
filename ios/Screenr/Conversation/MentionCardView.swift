import ScreenrKit
import SwiftUI

// A title page's mentioned-in cards, which show among its entries, and the
// title's name, which each card's sentence names.
struct MentionedIn: Hashable {
  let title: String
  let cards: [MentionCard]
}

// A mentioned-in card on the page of the title named `title`, as on the web:
// the author's photo and their name, which opens their profile, then
// "mentioned Winter Garden in a post" and the time, which open the item where
// it lives, and the item's excerpt beneath. The photo stays outside the link,
// as on the web: beside a name alone, its color would outweigh the name's in
// the link's contrast. A spoiler flag covers the excerpt until the reader
// reveals it. It has no replies or reactions of its own. At accessibility
// sizes the photo moves above the name.
struct MentionCardView: View {
  let feed: FeedModel
  let card: MentionCard
  let title: String

  @Environment(ShellModel.self) private var shell
  @Environment(\.feedNow) private var now
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      let layout =
        size.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
        : AnyLayout(HStackLayout(alignment: .center, spacing: 8))
      layout {
        Avatar(Avatar.Member(userId: card.authorId, name: card.displayName, photo: card.photo))
        NavigationLink(value: Destination.profile(username: card.username)) {
          Text(card.displayName)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
            .multilineTextAlignment(.leading)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      }
      Button {
        shell.router.open(card.destination)
      } label: {
        // One wrapping line, such as "mentioned Winter Garden in a post · 2h",
        // whose place is tinted as the web's link is.
        let place = Text(card.place).foregroundStyle(.tint)
        let time = RelativeTime.label(card.mentionedAt, now: now)
        Text("mentioned \(title) \(place) · \(time)")
          .font(.subheadline)
          .foregroundStyle(.muted)
          .multilineTextAlignment(.leading)
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      if feed.isHidden(card) {
        Button {
          feed.reveal(card)
        } label: {
          Label("Contains spoilers · Reveal excerpt", systemImage: "eye.slash")
        }
        .buttonStyle(.feedAction)
      } else {
        Text(card.excerpt)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding()
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("mention-card-\(card.id)")
  }
}
