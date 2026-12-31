import Foundation

// What the screen shows of a feed, by where its entries start.
public enum FeedShowing: Hashable, Sendable {
  // The feed begins with its first entry, and the reader is at its top.
  case start
  // The header above the entries, such as a title page's details, is the
  // reader's place: the page rests at its top, or the header fills the screen,
  // with every entry beneath it.
  case header
  // Any other place: among the entries, or where the reader scrolled and only
  // part of a header shows above them.
  case entries

  // `entriesTop` is how far down the scroll view's visible part the entries
  // start, negative once they start above it; `height` is that part's height;
  // and `headerHeight` is the height of what shows above the entries, or 0.
  public init(entriesTop: Double, height: Double, headerHeight: Double) {
    let atTop = entriesTop > headerHeight - 1
    if headerHeight >= 1 {
      self = atTop || entriesTop >= height ? .header : .entries
    } else {
      self = atTop ? .start : .entries
    }
  }
}

// How the feed keeps the reader's place while entries arrive above it. The
// scroll view keeps still whatever its scroll position names. Once the reader
// scrolls, that is the entry at the top of the screen; before, it names
// nothing and the scroll view keeps its offset. A title page's mentioned-in
// card counts as an entry here. This decides what the position should name
// just before a new read of the screen shows, since the reader's own entries
// show at once, and just before New activity does. Deciding as the feed comes
// to rest would be too early: a tap on the status bar scrolls it to the top
// without a scroll phase, and a composer may yet open and scroll it.
public enum FeedAnchor: Hashable, Sendable {
  // The position already names the reader's place, or the scroll view keeps
  // still on its own: in the header, or at a composer that the feed showed
  // above the keyboard before the reader scrolled.
  case kept
  // Name this entry, the first, which starts the screen before the reader
  // scrolls, so it stays there.
  case pin(FeedScrollTarget)
  // Name nothing, so the header stays put: the position names an entry, though
  // the header is the reader's place.
  case release

  // `named` is what the scroll position names; `first` is the feed's first
  // entry as New activity shows, or nil as a new read does, whose own entries
  // show at the top of the screen before the reader scrolls; and `showing` is
  // what the screen shows then.
  public init(named: FeedScrollTarget?, first: FeedScrollTarget?, showing: FeedShowing) {
    switch named {
    // A reply that a link scrolled to, which stays where the link showed it.
    case .comment:
      self = .kept
    case .entry, .card:
      self = showing == .header ? .release : .kept
    case nil:
      if showing == .start, let first { self = .pin(first) } else { self = .kept }
    }
  }
}
