import SwiftUI

// A page's heading: places the first view, a title's poster or a person's
// photo, beside the second, or above it when told to stack or where the room
// beside it is narrower than the third, which is only measured.
struct HeadingLayout: Layout {
  let stacks: Bool
  // How the two line up side by side.
  var alignment = VerticalAlignment.top

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let frames = frames(of: subviews, in: proposal.width)
    return frames.picture.union(frames.heading).size
  }

  func placeSubviews(
    in bounds: CGRect,
    proposal: ProposedViewSize,
    subviews: Subviews,
    cache: inout ()
  ) {
    let frames = frames(of: subviews, in: proposal.width)
    let corner = { (frame: CGRect) in
      CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY)
    }
    subviews[0].place(at: corner(frames.picture), proposal: .unspecified)
    // The room that `frames` measured the heading in: offered its own size
    // instead, rounded to a pixel, text that just fits would wrap again.
    subviews[1].place(at: corner(frames.heading), proposal: frames.room)
    subviews[2].place(at: corner(frames.heading), proposal: .unspecified)
  }

  // Where the first two views go, and the room that the second has there.
  private func frames(
    of subviews: Subviews,
    in proposed: CGFloat?
  ) -> (picture: CGRect, heading: CGRect, room: ProposedViewSize) {
    let width = proposed ?? .infinity
    var picture = CGRect(origin: .zero, size: subviews[0].sizeThatFits(.unspecified))
    let beside = picture.width + 16
    let fits = subviews[2].sizeThatFits(.unspecified).width <= width - beside
    if stacks || !fits {
      let room = ProposedViewSize(width: width, height: nil)
      let corner = CGPoint(x: 0, y: picture.height + 12)
      return (picture, CGRect(origin: corner, size: subviews[1].sizeThatFits(room)), room)
    }
    let room = ProposedViewSize(width: width - beside, height: nil)
    let size = subviews[1].sizeThatFits(room)
    var heading = CGRect(origin: CGPoint(x: beside, y: 0), size: size)
    if alignment == .center {
      let height = max(picture.height, heading.height)
      picture.origin.y = (height - picture.height) / 2
      heading.origin.y = (height - heading.height) / 2
    }
    return (picture, heading, room)
  }
}
