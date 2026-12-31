import ScreenrKit
import SwiftUI

// Places a row's poster, text, actions, and ⋯: the poster down the leading
// edge, as tall as the row up to a limit, past which it would show a sliver of
// itself; ⋯ in the top corner; and the actions in the bottom one. The text
// gets the row's whole height, so it can settle at the foot.
struct CircleRow: Layout {
  static let posterWidth: CGFloat = 140
  private static let least = posterWidth * 1.5
  private static let tallestPoster = posterWidth * 2.25
  private static let margin: CGFloat = 14

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 402
    let text = ProposedViewSize(width: textWidth(in: width, subviews), height: nil)
    let actions = subviews[2].sizeThatFits(.unspecified).height
    let menu = subviews[3].sizeThatFits(.unspecified).height
    let height = max(
      Self.least,
      subviews[1].sizeThatFits(text).height + Self.margin + CircleEdge.foot,
      actions + menu + CircleEdge.foot
    )
    return CGSize(width: width, height: height)
  }

  func placeSubviews(
    in bounds: CGRect,
    proposal: ProposedViewSize,
    subviews: Subviews,
    cache: inout ()
  ) {
    subviews[0]
      .place(
        at: bounds.origin,
        proposal: ProposedViewSize(
          width: Self.posterWidth,
          height: min(bounds.height, Self.tallestPoster)
        )
      )
    subviews[1]
      .place(
        at: CGPoint(
          x: bounds.minX + Self.posterWidth + CircleEdge.side,
          y: bounds.minY + Self.margin
        ),
        proposal: ProposedViewSize(
          width: textWidth(in: bounds.width, subviews),
          height: bounds.height - Self.margin - CircleEdge.foot
        )
      )
    CircleEdge.place(actions: subviews[2], menu: subviews[3], in: bounds)
  }

  private func textWidth(in width: CGFloat, _ subviews: Subviews) -> CGFloat {
    let actions = CircleEdge.width(of: subviews[2])
    return max(0, width - Self.posterWidth - CircleEdge.side - actions)
  }
}

// Places a written review's poster, words, title and author, actions, ⋯, and
// failures. The poster fills the width, and the words start over its lower
// part, long ones lower, with the title no higher than where the poster has
// faded. Without a poster, as for a post without a title, the words start
// near the top.
struct CircleReview: Layout {
  // How the poster fades, or nil without one.
  let fade: PosterFade?
  let isLong: Bool
  private static let gap: CGFloat = 14
  private static let head: CGFloat = 18

  private struct Frames {
    var poster = CGRect.zero
    var words = CGRect.zero
    var details = CGRect.zero
    var height: CGFloat = 0
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 402
    return CGSize(width: width, height: frames(in: width, subviews).height)
  }

  func placeSubviews(
    in bounds: CGRect,
    proposal: ProposedViewSize,
    subviews: Subviews,
    cache: inout ()
  ) {
    let frames = frames(in: bounds.width, subviews)
    let parts = [(0, frames.poster), (1, frames.words), (2, frames.details)]
    for (index, frame) in parts {
      subviews[index]
        .place(
          at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
          proposal: ProposedViewSize(frame.size)
        )
    }
    CircleEdge.place(actions: subviews[3], menu: subviews[4], in: bounds)
    let menu = subviews[4].sizeThatFits(.unspecified).width
    subviews[5]
      .place(
        at: CGPoint(x: bounds.minX + 8, y: bounds.minY + 8),
        proposal: ProposedViewSize(width: bounds.width - menu - CircleEdge.side - 16, height: nil)
      )
  }

  private func frames(in width: CGFloat, _ subviews: Subviews) -> Frames {
    let actions = subviews[3].sizeThatFits(.unspecified)
    let menu = subviews[4].sizeThatFits(.unspecified)
    let room = width - CircleEdge.side - CircleEdge.width(of: subviews[3])
    let text = ProposedViewSize(width: max(0, room), height: nil)
    let words = subviews[1].sizeThatFits(text).height
    let details = subviews[2].sizeThatFits(text).height
    var frames = Frames()
    var start = Self.head
    var end = start + words
    if let fade {
      let height = width * fade.height
      frames.poster = CGRect(x: 0, y: 0, width: width, height: height)
      start = height * (isLong ? fade.longWords : fade.words)
      // Few words sit lower, so the title clears the poster.
      end = max(start + words, height * fade.end - Self.gap)
    }
    frames.words = CGRect(x: CircleEdge.side, y: end - words, width: room, height: words)
    frames.details = CGRect(
      x: CircleEdge.side,
      y: end + Self.gap,
      width: room,
      height: details
    )
    frames.height = max(
      frames.details.maxY + CircleEdge.foot,
      menu.height + actions.height + CircleEdge.foot
    )
    return frames
  }
}

// A post at accessibility sizes: the poster across the top, if it has one,
// and everything else beneath it.
struct LargePost<Content: View>: View {
  // Nil without a poster.
  let poster: PostPoster?
  let item: FeedItem
  @ViewBuilder let content: () -> Content

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let poster, let title = item.title {
        NavigationLink(value: title.destination) {
          PosterPicture(poster: poster, name: title.name)
            .faded(.large)
            .aspectRatio(1 / PosterFade.large.height, contentMode: .fit)
        }
        .buttonStyle(.plain)
        .accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 14, content: content)
        .padding(.horizontal, CircleEdge.side)
        .padding(.top, poster == nil ? 20 : 0)
        .padding(.bottom, 12)
    }
  }
}

// The trailing edge that rows and reviews share, with ⋯ at its top and the
// other actions at its foot.
private nonisolated enum CircleEdge {
  static let side: CGFloat = 16
  // Beneath the author and Comment, whose hit areas reach past what shows.
  static let foot: CGFloat = 6
  // Between the text and the actions, whose counts can fill their width.
  private static let gap: CGFloat = 8

  // What the text leaves free at its trailing edge.
  static func width(of actions: LayoutSubview) -> CGFloat {
    gap + max(actions.sizeThatFits(.unspecified).width, 44) + side
  }

  static func place(actions: LayoutSubview, menu: LayoutSubview, in bounds: CGRect) {
    let edge = bounds.maxX - side
    menu.place(
      at: CGPoint(x: edge, y: bounds.minY + 2),
      anchor: .topTrailing,
      proposal: .unspecified
    )
    actions.place(
      at: CGPoint(x: edge, y: bounds.maxY - foot),
      anchor: .bottomTrailing,
      proposal: .unspecified
    )
  }
}
