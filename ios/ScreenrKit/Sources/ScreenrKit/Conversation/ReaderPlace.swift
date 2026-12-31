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

  // Where the window's top goes to show what starts at `start` in the content
  // `distance` down the window, or as near as the content's ends allow.
  public func top(showing start: Double, at distance: Double) -> Double {
    max(0, min(start - distance, contentHeight - height))
  }

  // Where the window's top goes as a composer closes that began above it,
  // `distance` down the window, so less than 0, as one taller than the screen
  // can. What follows the composer stays about where it shows, or comes to the
  // window's bottom, so the end of what it was in shows above that. Were the
  // window to stay, all of that could end above it, and with it a new reply.
  public func top(closing start: Double, height composer: Double, at distance: Double) -> Double {
    top(showing: start, at: min(distance + composer, height))
  }
}

// What changes a feed beneath the reader.
public enum FeedChange: Hashable, Sendable {
  // A new read, which shows only the reader's own new entries and replies at
  // once. `acted` are the entries that the reader just did something to, and
  // `moved` those whose newer activity moves them up the feed.
  case read(acted: Set<FeedScrollTarget> = [], moved: Set<FeedScrollTarget> = [])
  // New activity shows what waited behind it.
  case newActivity
  // The text, or what shows above the entries, takes a new size.
  case resize
}

// What a feed without an open composer keeps where it is on the screen as its
// rows change.
public enum ReaderPlace: Hashable, Sendable {
  // The page's top, with what the feed shows above its entries.
  case top
  // `part` is how far down the row the place is, from 0 at its top to 1.
  case row(FeedScrollTarget, part: Double = 0)

  // `rows` are where the loaded rows are in the feed's content, and
  // `headerHeight` is the height of what shows above them, or 0.
  public init(
    during change: FeedChange,
    rows: [FeedScrollTarget: ClosedRange<Double>],
    headerHeight: Double,
    window: FeedWindow
  ) {
    let atTop = window.top < 1
    let fillsScreen = headerHeight >= window.bottom
    let shown = rows.filter {
      $0.value.upperBound > window.top && $0.value.lowerBound < window.bottom
    }
    let keepsTop: Bool
    var candidates = shown
    switch change {
    // The reader's own new entry shows at the top of the page.
    case .read(let acted, let moved):
      keepsTop = atTop || fillsScreen
      // The entry the reader just acted on, such as with a reply, wherever that
      // moves it, or else one that stays among its neighbors, if any shows.
      candidates = shown.filter { acted.contains($0.key) }
      if candidates.isEmpty { candidates = shown.filter { !moved.contains($0.key) } }
      if candidates.isEmpty { candidates = shown }
    case .newActivity:
      keepsTop = (atTop && headerHeight >= 1) || fillsScreen
    // The reader sees what shows above the entries first.
    case .resize:
      keepsTop = atTop || headerHeight >= window.top + 1
    }
    // The one that starts nearest the top of the screen.
    var row = candidates.min {
      abs($0.value.lowerBound - window.top) < abs($1.value.lowerBound - window.top)
    }
    // Or a taller one, begun far above, whose end the reader is in. Its new
    // replies show there, and would push what they read off the screen were the
    // next row kept. Less than a quarter of the screen is too little to be in.
    if change != .resize,
      let tall = candidates.first(where: {
        $0.value.lowerBound <= window.top
          && $0.value.upperBound >= window.top + window.height / 4
      })
    {
      row = tall
    }
    guard !keepsTop, let row else {
      self = .top
      return
    }
    // A new text size resizes the row too, so what shows at the top of the
    // screen stays there, rather than the row's own top above it.
    let hidden = window.top - row.value.lowerBound
    guard change == .resize, hidden > 0 else {
      self = .row(row.key)
      return
    }
    self = .row(row.key, part: hidden / (row.value.upperBound - row.value.lowerBound))
  }
}
