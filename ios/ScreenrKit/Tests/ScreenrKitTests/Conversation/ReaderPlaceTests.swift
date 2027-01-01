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

  @Test(arguments: [FeedChange.read(), .newActivity])
  func keepsTheRowThatStartsNearestTheTopOfTheScreen(change: FeedChange) {
    #expect(place(during: change, top: 100) == .row(first))
    #expect(place(during: change, top: 200) == .row(second))
    #expect(place(during: change, top: 480) == .row(card))
    #expect(place(during: change, headerHeight: 500, top: 500) == .row(first))
  }

  // New replies show at the end of the row that the reader is far down in, and
  // would push what they read there off the screen were the next row kept.
  @Test(arguments: [FeedChange.read(), .newActivity])
  func keepsATallRowWhileItFillsAQuarterOfTheScreen(change: FeedChange) {
    func place(top: Double) -> ReaderPlace {
      ReaderPlace(
        during: change,
        rows: [first: 0...1200, second: 1200...1500],
        headerHeight: 0,
        window: FeedWindow(top: top, height: 700, contentHeight: 3000)
      )
    }
    #expect(place(top: 1000) == .row(first))
    #expect(place(top: 1050) == .row(second))
  }

  // Ben's answer to an earlier comment shows above the one that the reader is at.
  @Test func keepsTheCommentThatTheReaderIsAtInAnEntry() {
    let (one, two) = (FeedScrollTarget.comment("1"), FeedScrollTarget.comment("2"))
    func comment(top: Double, entry: ClosedRange<Double> = 0...1500) -> FeedScrollTarget? {
      ReaderPlace.comment(
        in: entry,
        among: [one: 600...700, two: 750...1450, .comment("other entry's"): 1600...1700],
        window: FeedWindow(top: top, height: 700, contentHeight: 3000)
      )
    }
    // The post fills the top of the screen.
    #expect(comment(top: 0) == nil)
    #expect(comment(top: 300) == nil)
    #expect(comment(top: 500) == one)
    #expect(comment(top: 690) == two)
    // It is taller than the rest of the screen.
    #expect(comment(top: 1200) == two)
    #expect(comment(top: 500, entry: 0...550) == nil)
  }

  // Were the row's own top kept where it is, above the screen, smaller text
  // could take the whole row there.
  @Test func keepsThePartOfTheRowAtTheTopOfTheScreenAsItsTextResizes() {
    #expect(place(during: .resize, top: 75) == .row(first, part: 0.25))
    #expect(place(during: .resize, top: 200) == .row(second))
    #expect(place(during: .resize, top: 600) == .row(card, part: 0.25))
    #expect(place(during: .resize, headerHeight: 500, top: 500) == .row(first))
  }

  // New entries show above the row, beneath the header, while a new size can be
  // the header's own.
  @Test func keepsTheRowBeneathAHeaderThatPartlyShows() {
    #expect(place(during: .read(), headerHeight: 500, top: 100) == .row(first))
    #expect(place(during: .newActivity, headerHeight: 500, top: 100) == .row(first))
    #expect(place(during: .resize, headerHeight: 500, top: 100) == .top)
  }

  // The comment that the reader just posted above the entries takes its composer's
  // place, beneath what shows there. It goes above the entries once none of that
  // shows.
  @Test func keepsWhatShowsAboveTheEntriesAsTheReaderPostsThere() {
    #expect(place(during: .post, headerHeight: 500, top: 100) == .top)
    #expect(place(during: .post, headerHeight: 500, top: 490) == .top)
    #expect(place(during: .post, headerHeight: 500, top: 500) == .row(first))
    #expect(place(during: .post, top: 0) == .top)
  }

  // The reader's reply moves its entry to the top of the feed, wherever on the
  // screen it was.
  @Test func keepsTheEntryTheReaderRepliedTo() {
    let toSecond = FeedChange.read(acted: [second], moved: [second])
    let toCard = FeedChange.read(acted: [card], moved: [card])
    #expect(place(during: toSecond, top: 100) == .row(second))
    #expect(place(during: toCard, headerHeight: 500, top: 400) == .row(card))
  }

  @Test func keepsTheScreensRowWhileARepliedEntryIsOffIt() {
    #expect(place(during: .read(acted: [first], moved: [first]), top: 350) == .row(second))
  }

  // What the reader does about a title elsewhere moves their own entry for it
  // away from what they are looking at, unless it is all that the screen shows.
  @Test func keepsARowThatStaysAmongItsNeighbors() {
    #expect(place(during: .read(moved: [card]), top: 100) == .row(first))
    #expect(place(during: .read(moved: [first]), top: 100) == .row(second))
    #expect(place(during: .read(moved: [first, second, card]), top: 100) == .row(first))
  }

  // A profile's first entry can show beneath its header, and a title page's
  // header can fill the screen even scrolled.
  @Test(arguments: [FeedChange.read(), .newActivity, .resize])
  func keepsAHeaderAtTheTopOfThePageOrFillingTheScreen(change: FeedChange) {
    #expect(place(during: change, headerHeight: 500, top: 0) == .top)
    #expect(place(during: change, headerHeight: 900, top: 200) == .top)
  }

  // At the top of a feed that starts with its entries, the reader's own new
  // entry shows, while New activity leaves the first entry where it is.
  @Test func showsTheReadersOwnEntryAtTheTopOfThePage() {
    #expect(place(during: .read(), top: 0) == .top)
    #expect(place(during: .read(acted: [second], moved: [second]), top: 0) == .top)
    #expect(place(during: .newActivity, top: 0) == .row(first))
  }

  @Test func keepsTheTopOfAFeedWithoutRows() {
    let window = FeedWindow(top: 100, height: 700, contentHeight: 900)
    #expect(ReaderPlace(during: .newActivity, rows: [:], headerHeight: 0, window: window) == .top)
  }

  // The composer's last 400 points show, or it covers the screen.
  @Test func keepsWhatFollowsAComposerThatClosesFromAboveTheScreen() {
    let window = FeedWindow(top: 1000, height: 700, contentHeight: 3000)
    #expect(window.top(closing: 900, height: 500, at: -100) == 500)
    #expect(window.top(closing: 900, height: 1200, at: -100) == 200)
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
