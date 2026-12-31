import Foundation

// What the screen shows of a feed, by where its entries start.
public enum FeedShowing: Hashable, Sendable {
  // The feed begins with its first entry, and the reader is at its top.
  case start
  // A header above the entries, such as a title page's details, fills the
  // screen, with every entry beneath it.
  case headerOnly
  // Any other place: among the entries, or where a header, such as an open
  // composer, shows above them.
  case entries

  // `entriesTop` is how far down the scroll view's visible part the entries
  // start, negative once they start above it; `height` is that part's height;
  // and `hasHeader` is whether anything shows above the entries.
  public init(entriesTop: Double, height: Double, hasHeader: Bool) {
    if hasHeader {
      self = entriesTop >= height ? .headerOnly : .entries
    } else {
      self = entriesTop > -1 ? .start : .entries
    }
  }
}

// How New activity keeps the reader's place while entries arrive above it. The
// scroll view keeps still whatever its scroll position names. Once the reader
// scrolls, that is the entry at the top of the screen; before, it names
// nothing and the scroll view keeps its offset. A title page's mentioned-in
// card counts as an entry here. Just before the activity shows, this decides
// what the position should name.
public enum FeedAnchor: Hashable, Sendable {
  // The position already names the reader's place, or the scroll view keeps
  // still on its own: in the header, or at a composer that the feed showed
  // above the keyboard before the reader scrolled.
  case kept
  // Name this entry, the first, which starts the screen before the reader
  // scrolls, so it stays there.
  case pin(FeedScrollTarget)
  // Name nothing, so the header on screen stays put: the position names an
  // entry beneath a header that fills the screen.
  case release

  // `named` is what the scroll position names, `first` the feed's first
  // entry, and `showing` what the screen shows as the activity arrives.
  public init(named: FeedScrollTarget?, first: FeedScrollTarget?, showing: FeedShowing) {
    switch named {
    // A reply that a link scrolled to, which stays where the link showed it.
    case .comment:
      self = .kept
    case .entry, .card:
      self = showing == .headerOnly ? .release : .kept
    case nil:
      if showing == .start, let first { self = .pin(first) } else { self = .kept }
    }
  }
}
