import Testing

@testable import ScreenrKit

// What a feed keeps where it is on the screen as its rows change, and how far
// it scrolls to do so.
struct ReaderPlaceTests {
  private let first = FeedScrollTarget.entry("first")
  private let second = FeedScrollTarget.entry("second")
  private let card = FeedScrollTarget.card("10")

  // The place in a feed of three rows, 300, 200, and 400 points tall, whose
  // screen shows 700 points.
  private func place(
    during change: FeedChange,
    headerHeight: Double = 0,
    top: Double
  ) -> ReaderPlace {
    let start = headerHeight
    return ReaderPlace(
      during: change,
      rows: [
        first: start...start + 300,
        second: start + 300...start + 500,
        card: start + 500...start + 900,
      ],
      headerHeight: headerHeight,
      window: FeedWindow(top: top, height: 700, contentHeight: start + 2000)
    )
  }

  @Test(arguments: [FeedChange.read(moved: []), .newActivity])
  func keepsTheRowThatStartsNearestTheTopOfTheScreen(change: FeedChange) {
    #expect(place(during: change, top: 100) == .row(first))
    #expect(place(during: change, top: 200) == .row(second))
    #expect(place(during: change, top: 480) == .row(card))
    #expect(place(during: change, headerHeight: 500, top: 500) == .row(first))
  }

  // Were the row's own top kept where it is, above the screen, smaller text
  // could take the whole row there.
  @Test func keepsThePartOfTheRowAtTheTopOfTheScreenAsItsTextResizes() {
    #expect(place(during: .textSize, top: 75) == .row(first, part: 0.25))
    #expect(place(during: .textSize, top: 200) == .row(second))
    #expect(place(during: .textSize, top: 600) == .row(card, part: 0.25))
    #expect(place(during: .textSize, headerHeight: 500, top: 500) == .row(first))
  }

  // New entries show above the row, beneath the header, while a new text size
  // resizes the header itself.
  @Test func keepsTheRowBeneathAHeaderThatPartlyShows() {
    #expect(place(during: .read(moved: []), headerHeight: 500, top: 100) == .row(first))
    #expect(place(during: .newActivity, headerHeight: 500, top: 100) == .row(first))
    #expect(place(during: .textSize, headerHeight: 500, top: 100) == .top)
  }

  // The reader's reply moves its entry to the top of the feed, wherever on the
  // screen it was.
  @Test func keepsTheEntryTheReaderRepliedTo() {
    #expect(place(during: .read(moved: [second]), top: 100) == .row(second))
    #expect(place(during: .read(moved: [card]), headerHeight: 500, top: 400) == .row(card))
  }

  @Test func keepsTheScreensRowWhileARepliedEntryIsOffIt() {
    #expect(place(during: .read(moved: [first]), top: 350) == .row(second))
  }

  // A profile's first entry can show beneath its header, and a title page's
  // header can fill the screen even scrolled.
  @Test(arguments: [FeedChange.read(moved: []), .newActivity, .textSize])
  func keepsAHeaderAtTheTopOfThePageOrFillingTheScreen(change: FeedChange) {
    #expect(place(during: change, headerHeight: 500, top: 0) == .top)
    #expect(place(during: change, headerHeight: 900, top: 200) == .top)
  }

  // At the top of a feed that starts with its entries, the reader's own new
  // entry shows, while New activity leaves the first entry where it is.
  @Test func showsTheReadersOwnEntryAtTheTopOfThePage() {
    #expect(place(during: .read(moved: []), top: 0) == .top)
    #expect(place(during: .read(moved: [second]), top: 0) == .top)
    #expect(place(during: .newActivity, top: 0) == .row(first))
  }

  @Test func keepsTheTopOfAFeedWithoutRows() {
    let window = FeedWindow(top: 100, height: 700, contentHeight: 900)
    #expect(ReaderPlace(during: .newActivity, rows: [:], headerHeight: 0, window: window) == .top)
  }

  @Test func scrollsAsNearAsTheContentsEndsAllow() {
    let window = FeedWindow(top: 400, height: 700, contentHeight: 2000)
    #expect(window.top(showing: 900, at: 60) == 840)
    #expect(window.top(showing: 900, at: -60) == 960)
    #expect(window.top(showing: 40, at: 60) == 0)
    #expect(window.top(showing: 1900, at: 60) == 1300)
    let short = FeedWindow(top: 0, height: 700, contentHeight: 300)
    #expect(short.top(showing: 200, at: 0) == 0)
  }
}
