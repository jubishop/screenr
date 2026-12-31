import Testing

@testable import ScreenrKit

// What a feed's scroll position names just before New activity shows, so the
// entry at the top of the screen stays where it is.
struct FeedAnchorTests {
  private let first = FeedScrollTarget.entry("first")
  private let second = FeedScrollTarget.entry("second")
  private let card = FeedScrollTarget.card("10")
  private var pin: FeedPin { FeedPin(row: first, point: 0.25) }

  // Wherever the screen shows entries, the named one is the reader's place.
  @Test func keepsTheEntryTheReaderScrolledTo() {
    #expect(FeedAnchor(named: second, pin: pin, showing: .entries) == .kept)
    #expect(FeedAnchor(named: card, pin: pin, showing: .entries) == .kept)
  }

  @Test(arguments: [FeedShowing.header, .entries])
  func keepsTheReplyALinkShowed(showing: FeedShowing) {
    #expect(FeedAnchor(named: .comment("8"), pin: pin, showing: showing) == .kept)
  }

  // Once the reader has scrolled, the scroll position names the first entry or
  // card even while the header above it is the reader's place.
  @Test func releasesAnEntryBeneathTheHeader() {
    #expect(FeedAnchor(named: first, pin: pin, showing: .header) == .release)
    #expect(FeedAnchor(named: card, pin: pin, showing: .header) == .release)
  }

  // Before the reader scrolls, or once the feed has scrolled itself, such as
  // to show a composer above the keyboard.
  @Test func pinsTheReadersRowWhileNothingIsNamed() {
    #expect(FeedAnchor(named: nil, pin: pin, showing: .entries) == .pin(pin))
    #expect(FeedAnchor(named: nil, pin: nil, showing: .entries) == .kept)
  }

  // Before the reader scrolls, a header at the top stays put, and New
  // activity shows beneath it.
  @Test func keepsAHeaderBeforeTheReaderScrolls() {
    #expect(FeedAnchor(named: nil, pin: pin, showing: .header) == .kept)
  }

  // Aligning the row's unit point with the window's moves nothing.
  @Test(arguments: [(500.0, 100.0), (300.0, 800.0), (350.0, 100.0), (750.0, 200.0)])
  func pinsARowWhereItIs(top: Double, height: Double) throws {
    let window = FeedWindow(top: 400, height: 430, contentHeight: 2000)
    let pin = try #require(window.pin(first, from: top, height: height))
    let aligned = window.top + pin.point * window.height - pin.point * height
    #expect(abs(aligned - top) < 0.001)
  }

  @Test func pinsARowAsTallAsTheScreenOnlyWhereItFillsIt() {
    let window = FeedWindow(top: 400, height: 430, contentHeight: 2000)
    #expect(window.pin(first, from: 400, height: 430) == FeedPin(row: first, point: 0))
    #expect(window.pin(first, from: 350, height: 430) == nil)
  }

  // Replies make the row 140 points taller as New activity shows. A row almost
  // as tall as the screen would leave it at the row's exact point.
  @Test(arguments: [(440.0, 426.0), (440.0, 436.0), (440.0, 430.0), (350.0, 100.0), (100.0, 740.0)])
  func holdsARowOnTheScreenAsItGrows(top: Double, height: Double) {
    let window = FeedWindow(top: 400, height: 430, contentHeight: 2000)
    let point = window.hold(first, from: top, height: height).point
    let grown = height + 140
    let aligned = point * window.height - point * grown
    #expect(aligned < window.height)
    #expect(aligned + grown > 0)
  }

  @Test func holdsARowWhereItIsWhenItsPointIsInside() {
    let window = FeedWindow(top: 400, height: 430, contentHeight: 2000)
    #expect(
      window.hold(first, from: 320, height: 526) == window.pin(first, from: 320, height: 526)
    )
  }

  @Test func scrollsBackWhatNewActivityMoved() {
    let old = FeedWindow(top: 400, height: 430, contentHeight: 2000)
    let new = FeedWindow(top: 580, height: 430, contentHeight: 2300)
    #expect(new.scroll(undoing: 140, since: old) == 140)
    #expect(new.scroll(undoing: -140, since: old) == -140)
  }

  // A link's page can rest past its end, and stays as far past it, but New
  // activity takes no other page there, or above its top.
  @Test func scrollsNoFurtherPastTheEndsThanBefore() {
    let new = FeedWindow(top: 40, height: 700, contentHeight: 760)
    let within = FeedWindow(top: 0, height: 700, contentHeight: 700)
    #expect(new.scroll(undoing: 50, since: within) == 20)
    let past = FeedWindow(top: 100, height: 700, contentHeight: 668)
    #expect(new.scroll(undoing: 50, since: past) == 50)
    #expect(new.scroll(undoing: -50, since: within) == -40)
  }

  @Test func showsTheEntriesOfAFeedWithoutAHeader() {
    #expect(FeedShowing(entriesTop: 0, height: 700, headerHeight: 0) == .entries)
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
