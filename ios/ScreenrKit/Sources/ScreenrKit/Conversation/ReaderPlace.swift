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
  // `moved` those whose newer activity moves them above others.
  case read(acted: Set<FeedScrollTarget> = [], moved: Set<FeedScrollTarget> = [])
  // The read that brings what the reader just posted above the entries, such as
  // from a title page's Start a conversation.
  case post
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
    // The reader sees what shows above the entries first. Their post takes the
    // place of its composer there, beneath the rest.
    case .post, .resize:
      keepsTop = atTop || headerHeight >= window.top + 1
    }
    // A new size resizes a tall row too, so its end could leave the screen.
    let row = Self.nearest(candidates, in: window, countsTall: change != .resize)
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

  // The comment that the reader is at in an entry, `entry`, that starts above the
  // screen, or nil while they are at its post. New replies can arrive above it in
  // the same entry, which keeping the entry's own top would push it down by.
  // `comments` are where the feed's loaded comments are in its content.
  public static func comment(
    in entry: ClosedRange<Double>,
    among comments: [FeedScrollTarget: ClosedRange<Double>],
    window: FeedWindow
  ) -> FeedScrollTarget? {
    let own = comments.filter { entry.contains($0.value.lowerBound) }
    guard entry.lowerBound < window.top, let first = own.values.map(\.lowerBound).min() else {
      return nil
    }
    // The post, under nil, ends where its first comment starts.
    var parts: [FeedScrollTarget?: ClosedRange<Double>] = [nil: entry.lowerBound...first]
    for (comment, place) in own { parts[comment] = place }
    let shown = parts.filter {
      $0.value.upperBound > window.top && $0.value.lowerBound < window.bottom
    }
    return nearest(shown, in: window, countsTall: true)?.key
  }

  // The one that starts nearest the top of the screen. With `countsTall`, or a
  // taller one, begun far above, whose end the reader is in: what arrives after it
  // would push what they read off the screen were the next one kept. Less than a
  // quarter of the screen is too little to be in.
  private static func nearest<Key>(
    _ rows: [Key: ClosedRange<Double>],
    in window: FeedWindow,
    countsTall: Bool
  ) -> (key: Key, value: ClosedRange<Double>)? {
    let tall = rows.first {
      $0.value.lowerBound <= window.top
        && $0.value.upperBound >= window.top + window.height / 4
    }
    if countsTall, let tall { return tall }
    return rows.min {
      abs($0.value.lowerBound - window.top) < abs($1.value.lowerBound - window.top)
    }
  }
}
