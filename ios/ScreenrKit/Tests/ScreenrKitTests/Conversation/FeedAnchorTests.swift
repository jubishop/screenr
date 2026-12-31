import Testing

@testable import ScreenrKit

// What a feed's scroll position names just before New activity shows, so the
// entry at the top of the screen stays where it is.
struct FeedAnchorTests {
  private let first = FeedScrollTarget.entry("first")
  private let second = FeedScrollTarget.entry("second")
  private let card = FeedScrollTarget.card("10")

  // Wherever the screen shows entries, the named one is the reader's place.
  @Test(arguments: [FeedShowing.start, .entries])
  func keepsTheEntryTheReaderScrolledTo(showing: FeedShowing) {
    #expect(FeedAnchor(named: second, first: first, showing: showing) == .kept)
    #expect(FeedAnchor(named: card, first: first, showing: showing) == .kept)
  }

  @Test(arguments: [FeedShowing.start, .headerOnly, .entries])
  func keepsTheReplyALinkShowed(showing: FeedShowing) {
    #expect(FeedAnchor(named: .comment("8"), first: first, showing: showing) == .kept)
  }

  // A tall header, such as a title page's, fills the screen, and the scroll
  // position names the first entry or card beneath it.
  @Test func releasesAnEntryBeneathAHeaderThatFillsTheScreen() {
    #expect(FeedAnchor(named: first, first: first, showing: .headerOnly) == .release)
    #expect(FeedAnchor(named: card, first: card, showing: .headerOnly) == .release)
  }

  @Test func pinsTheFirstEntryBeforeTheReaderScrolls() {
    #expect(FeedAnchor(named: nil, first: first, showing: .start) == .pin(first))
    #expect(FeedAnchor(named: nil, first: card, showing: .start) == .pin(card))
  }

  // Before the reader scrolls, a header at the top stays put, and New
  // activity shows beneath it.
  @Test(arguments: [FeedShowing.headerOnly, .entries])
  func keepsAHeaderBeforeTheReaderScrolls(showing: FeedShowing) {
    #expect(FeedAnchor(named: nil, first: first, showing: showing) == .kept)
  }

  @Test func keepsAnEmptyFeed() {
    #expect(FeedAnchor(named: nil, first: nil, showing: .start) == .kept)
  }

  @Test func showsTheStartOnlyAtTheTopOfAFeedWithoutAHeader() {
    #expect(FeedShowing(entriesTop: 0, height: 700, hasHeader: false) == .start)
    #expect(FeedShowing(entriesTop: -240, height: 700, hasHeader: false) == .entries)
    #expect(FeedShowing(entriesTop: 0, height: 700, hasHeader: true) == .entries)
  }

  // The header's height alone doesn't tell: the reader may have scrolled.
  @Test func showsOnlyTheHeaderWhileNoEntryIsOnScreen() {
    #expect(FeedShowing(entriesTop: 700, height: 700, hasHeader: true) == .headerOnly)
    #expect(FeedShowing(entriesTop: 699, height: 700, hasHeader: true) == .entries)
    #expect(FeedShowing(entriesTop: -1200, height: 700, hasHeader: true) == .entries)
  }
}
