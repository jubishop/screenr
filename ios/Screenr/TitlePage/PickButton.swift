import ScreenrKit
import SwiftUI

// The title page's button that saves the title to watch with one friend, as
// wide as the tiles above it. With a friend to offer, it saves the title in
// one tap, and the arrow beside it opens the friends to pick from. Otherwise
// the button opens the friends the title is saved with, or those to pick from.
// At accessibility sizes the words can fill the line, which moves either arrow
// beneath them.
struct PickButton: View {
  let picks: TitlePicks
  let header: TitleHeader
  let model: TitlePageModel
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    if let offered = picks.offered {
      let line =
        size.isAccessibilitySize
        ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: 4))
      line {
        Button {
          Task { await model.changePick(.save, with: offered, for: header) }
        } label: {
          PickLabel(picks: picks)
            .padding(.horizontal, 8)
        }
        .accessibilityIdentifier("pick")
        Button {
          model.sheet = .picks
        } label: {
          MenuChevron()
            .frame(minWidth: 36)
        }
        .accessibilityLabel(TitlePicks.otherFriendsLabel)
        .fixedSize(horizontal: !size.isAccessibilitySize, vertical: false)
      }
      .font(.subheadline)
      .buttonStyle(.tile)
      // The arrow is as tall as words that wrap.
      .fixedSize(horizontal: false, vertical: true)
    } else {
      Button {
        model.sheet = .picks
      } label: {
        let line =
          size.isAccessibilitySize
          ? AnyLayout(FlowLayout(spacing: 6, alignment: .center))
          : AnyLayout(HStackLayout(spacing: 6))
        line {
          PickLabel(picks: picks)
          MenuChevron()
        }
        .padding(.horizontal, 8)
      }
      .font(.subheadline)
      .buttonStyle(.tile(chosen: !picks.saved.isEmpty))
      .accessibilityIdentifier("pick")
    }
  }
}

// The pick button's words, after the photos of the friends they're about and
// a checkmark once the title is saved. Accessibility sizes leave out the
// photos, so the words, which wrap, get the width.
struct PickLabel: View {
  let picks: TitlePicks
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    // Large text wraps, and its checkmark belongs with the first line.
    HStack(alignment: size.isAccessibilitySize ? .firstTextBaseline : .center, spacing: 6) {
      if !size.isAccessibilitySize, !picks.photos.isEmpty {
        // Apart, since an overlapping photo hides part of the other's initial.
        HStack(spacing: 2) {
          ForEach(picks.photos) { friend in
            Avatar(friend, size: 20)
          }
        }
      }
      if !picks.saved.isEmpty { Image(systemName: "checkmark") }
      Text(picks.label)
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
    }
  }
}
