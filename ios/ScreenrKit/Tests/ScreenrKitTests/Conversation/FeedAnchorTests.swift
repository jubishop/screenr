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

  @Test(arguments: [FeedShowing.start, .header, .entries])
  func keepsTheReplyALinkShowed(showing: FeedShowing) {
    #expect(FeedAnchor(named: .comment("8"), first: first, showing: showing) == .kept)
  }

  // Once the reader has scrolled, the scroll position names the first entry or
  // card even while the header above it is the reader's place.
  @Test func releasesAnEntryBeneathTheHeader() {
    #expect(FeedAnchor(named: first, first: first, showing: .header) == .release)
    #expect(FeedAnchor(named: card, first: card, showing: .header) == .release)
  }

  @Test func pinsTheFirstEntryBeforeTheReaderScrolls() {
    #expect(FeedAnchor(named: nil, first: first, showing: .start) == .pin(first))
    #expect(FeedAnchor(named: nil, first: card, showing: .start) == .pin(card))
  }

  // Before the reader scrolls, a header at the top stays put, and New
  // activity shows beneath it.
  @Test(arguments: [FeedShowing.header, .entries])
  func keepsAHeaderBeforeTheReaderScrolls(showing: FeedShowing) {
    #expect(FeedAnchor(named: nil, first: first, showing: showing) == .kept)
  }

  @Test func keepsAnEmptyFeed() {
    #expect(FeedAnchor(named: nil, first: nil, showing: .start) == .kept)
  }

  @Test func showsTheStartOnlyAtTheTopOfAFeedWithoutAHeader() {
    #expect(FeedShowing(entriesTop: 0, height: 700, headerHeight: 0) == .start)
    #expect(FeedShowing(entriesTop: -240, height: 700, headerHeight: 0) == .entries)
  }

  // A profile's first entry can show beneath its header.
  @Test func showsTheHeaderAtTheTopOfThePage() {
    #expect(FeedShowing(entriesTop: 510, height: 700, headerHeight: 510) == .header)
    #expect(FeedShowing(entriesTop: 917, height: 700, headerHeight: 917) == .header)
    #expect(FeedShowing(entriesTop: 440, height: 700, headerHeight: 510) == .entries)
    #expect(FeedShowing(entriesTop: 0, height: 700, headerHeight: 510) == .entries)
  }

  // A header's place alone doesn't tell: the reader may have scrolled.
  @Test func showsTheHeaderWhileNoEntryIsOnScreen() {
    #expect(FeedShowing(entriesTop: 700, height: 700, headerHeight: 917) == .header)
    #expect(FeedShowing(entriesTop: 699, height: 700, headerHeight: 917) == .entries)
    #expect(FeedShowing(entriesTop: -1200, height: 700, headerHeight: 917) == .entries)
  }
}
