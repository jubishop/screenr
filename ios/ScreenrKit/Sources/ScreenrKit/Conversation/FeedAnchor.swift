import Foundation

// The part of a feed's content that shows between the bars and the keyboard,
// in points down the content, header and all.
public struct FeedWindow: Hashable, Sendable {
  public let top: Double
  public let height: Double
  let contentHeight: Double

  public init(top: Double, height: Double, contentHeight: Double) {
    self.top = top
    self.height = height
    self.contentHeight = contentHeight
  }

  public var bottom: Double { top + height }

  // How far the feed is scrolled past its end. SwiftUI leaves a short page
  // there to bring the entry a link opened to the top of the screen.
  private var pastEnd: Double { max(0, bottom - contentHeight) }

  // Names a row where it is: at the unit point that it has in common with the
  // window, so aligning the two there moves nothing. The point is outside both
  // where the row crosses one edge of the window. A row as tall as the window
  // has every point in common once it fills it, and otherwise none, so nil.
  public func pin(_ row: FeedScrollTarget, from rowTop: Double, height rowHeight: Double)
    -> FeedPin?
  {
    let slack = height - rowHeight
    guard abs(slack) >= 0.01 else {
      return abs(rowTop - top) < 1 ? FeedPin(row: row, point: 0) : nil
    }
    return FeedPin(row: row, point: (rowTop - top) / slack)
  }

  // Names a row where it is, or as near as a point inside both allows, while
  // new activity shows. Inside both, the row still shows, and so stays loaded,
  // whatever height a new reply gives it. The exact point of a row almost as
  // tall as the window is far outside, and would scroll such a row away.
  public func hold(_ row: FeedScrollTarget, from rowTop: Double, height rowHeight: Double)
    -> FeedPin
  {
    let point = pin(row, from: rowTop, height: rowHeight)?.point ?? 0
    return FeedPin(row: row, point: min(max(point, 0), 1))
  }

  // How far to scroll down the feed to bring back what moved `distance` points
  // down the screen since the feed showed `old`, or up when negative. It stops
  // at the feed's top, and no further past its end than before.
  public func scroll(undoing distance: Double, since old: FeedWindow) -> Double {
    distance < 0
      ? max(distance, min(0, -top))
      : min(distance, max(0, contentHeight + old.pastEnd - bottom))
  }
}

// What part of a feed is the reader's place, by where its entries start.
public enum FeedShowing: Hashable, Sendable {
  // The header above the entries, such as a title page's details: the page
  // rests at its top, or the header fills the screen, with every entry beneath
  // it.
  case header
  // The entries, though part of a header may show above them.
  case entries

  // `entriesTop` is how far down the scroll view's visible part the entries
  // start, negative once they start above it; `height` is that part's height;
  // and `headerHeight` is the height of what shows above the entries, or 0.
  public init(entriesTop: Double, height: Double, headerHeight: Double) {
    let atTop = entriesTop > headerHeight - 1
    self = headerHeight >= 1 && (atTop || entriesTop >= height) ? .header : .entries
  }
}

// A row for the scroll position to name, and the unit point to name it at, from
// `FeedWindow`.
public struct FeedPin: Hashable, Sendable {
  public let row: FeedScrollTarget
  public let point: Double

  public init(row: FeedScrollTarget, point: Double) {
    self.row = row
    self.point = point
  }
}

// How the feed keeps the reader's place while entries arrive above it. The
// scroll view keeps still whatever its scroll position names. Once the reader
// scrolls, that is usually the entry at the top of the screen; otherwise it
// names nothing and the scroll view keeps its offset, though the feed may have
// scrolled itself, as to show a composer above the keyboard. A title page's
// mentioned-in card counts as an entry here. This decides what the position
// should name just before a new read of the screen shows, since the reader's
// own entries show at once, and just before New activity does. Deciding as the
// feed comes to rest would be too early: a tap on the status bar scrolls it to
// the top without a scroll phase, and a composer may yet open and scroll it.
public enum FeedAnchor: Hashable, Sendable {
  // The position already names the reader's place, or the scroll view keeps
  // still on its own, in the header.
  case kept
  // Name this row, so it stays loaded and near where it is: the position names
  // nothing, though a row is the reader's place.
  case pin(FeedPin)
  // Name nothing, so the header stays put: the position names an entry, though
  // the header is the reader's place.
  case release

  // `named` is what the scroll position names; `pin` is the row of the
  // reader's place as New activity shows, or nil in the header and as a new
  // read shows, whose own entries show at the top of the screen before the
  // reader scrolls; and `showing` is where the reader's place is then.
  public init(named: FeedScrollTarget?, pin: FeedPin?, showing: FeedShowing) {
    switch named {
    // A reply that a link scrolled to, which stays where the link showed it.
    case .comment:
      self = .kept
    case .entry, .card:
      self = showing == .header ? .release : .kept
    case nil:
      if showing != .header, let pin { self = .pin(pin) } else { self = .kept }
    }
  }
}
