import Foundation
import XCTest

// Fixture entries and replies the feed tests use.
enum FeedFixture {
  // Ben wants to watch Glass Meridian, far down the feed.
  static let benWantToWatch = "d96511cd-0569-4f0c-8c20-402a2422ce98"
  // Ben recommends Night Crossing; a blocked member's comment is unavailable,
  // with Ben's reply 2 beneath it.
  static let benRecommend = "0601645c-005d-450f-8b22-ae05a508119d"
  // Alice wants to watch The Quiet Orchard, the entry after Ben's recommend.
  static let aliceOrchard = "0901c192-5fc6-4968-8b1e-d3cd4dda8ab7"
  // Alice wants to watch Glass Meridian, the entry after that on her profile.
  static let aliceGlassMeridian = "0c266b83-8255-491f-8380-39761af9b4a1"
  // Cam is watching Signal Fire, and then Alice The Long Winter, neither with
  // replies.
  static let camSignalFire = "2a690bd8-275e-4e5e-8fd2-1ea19ab27982"
  static let aliceLongWinter = "398a02bb-53fa-4ee7-826e-9aa009db3b58"
  // Alice recommends Harbor Lights, and Cam is caught up with it.
  static let aliceHarborLights = "79e80b02-163a-48fa-8241-b4d4ce4d542b"
  static let camHarborLights = "dda3a8e1-76d2-4624-8d8e-211af6b405ea"
  // Alice's Harbor Lights comment, Season 1, Episode 3: Ben's comment 3 with
  // Alice's reply 4 and Ben's spoiler reply 5, and Cam's removed comment 6.
  static let aliceComment = "e22cb5a7-a2dd-4582-8f62-db3e31f2761b"
  // Alice's spoiler comment about Harbor Lights, Season 2.
  static let aliceSpoiler = "d5c4b90c-6ca6-40f7-83ca-ce19d41f44cc"
  // Alice's post without a title, with Ben's reply 8.
  static let alicePost = "872a205a-bab2-48f8-8c27-b737397eb469"
  // Cam's deleted post, kept for Ben's reply 9.
  static let camPost = "46cdc1d2-e78b-4103-8d5e-2081a05f727b"
  // Alice's Paper Lanterns card: her Finished entry holds it, with her review
  // and Recommend.
  static let aliceCard = "e1989f51-e93f-414c-8ae3-30f8ac20f409"
  // Ben's Harbor Lights card: his edited spoiler review holds it, with his
  // Recommend.
  static let benCard = "f0a222c0-d2f9-45e6-8f45-53413b726eed"
  // Ben's new post in `screen/feed/incoming` and `screen/profile/incoming`,
  // which sorts first.
  static let benNewPost = "00000000-0000-4000-8000-000000000001"
}

extension XCUIApplication {
  // Scrolls down from the page's top until its `header` leaves the screen, and
  // `back` to the top.
  func readDown(from header: XCUIElement, back: () -> Void) {
    let top = header.frame.minY
    swipeUp()
    XCTAssertFalse(header.isHittable)
    back()
    XCTAssertTrue(waitUntil { abs(header.frame.minY - top) <= 1 })
  }

  func entry(_ id: String) -> XCUIElement {
    otherElements["entry-\(id)"]
  }

  func comment(_ id: String) -> XCUIElement {
    otherElements["comment-\(id)"]
  }

  // A composer's text field by its label, such as "Add your reply".
  func composerField(_ label: String) -> XCUIElement {
    descendants(matching: .any)
      .matching(
        NSPredicate(
          format: "label == %@ AND (elementType == %d OR elementType == %d)",
          label,
          XCUIElement.ElementType.textView.rawValue,
          XCUIElement.ElementType.textField.rawValue
        )
      )
      .firstMatch
  }

  // Opens an entry's ⋯ menu, scrolling its button into view first if needed.
  @MainActor
  func openMenu(
    of entry: XCUIElement,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let menu = entry.buttons["More actions"]
    scrollTo(menu, file: file, line: line)
    menu.tap()
    // Every entry's menu has Share.
    XCTAssertTrue(menuItem("Share").waitForExistence(timeout: 5), file: file, line: line)
  }

  // An item in the open menu, whose items are cells of a collection view,
  // unlike the feed's own buttons.
  func menuItem(_ label: String) -> XCUIElement {
    collectionViews.cells.buttons[label]
  }

  // The open menu's items, from the top.
  func menuLabels() -> [String] {
    collectionViews.cells.buttons.allElementsBoundByIndex.map(\.label)
  }

  // Closes the open menu with a tap on the navigation bar, which the menu
  // takes without passing it on.
  @MainActor
  func closeMenu(file: StaticString = #filePath, line: UInt = #line) {
    let bar = navigationBars.firstMatch.frame
    coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: bar.midX, dy: bar.midY))
      .tap()
    XCTAssertTrue(menuItem("Share").waitForNonExistence(timeout: 5), file: file, line: line)
  }

  // Scrolls the feed until the element is on screen, clear of the bars, where
  // a tap reaches it. Until the lazy list loads the element, it swipes quickly
  // down the feed, and once a swipe moves nothing, as at the feed's end, back
  // the other way, since the list also drops what is far above. Then it moves
  // slowly toward the element, up or down, so it settles on screen.
  @MainActor
  func scrollTo(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    var swipes = 0
    var goesDown = true
    while !(element.exists && element.isHittable) && swipes < 50 {
      if !element.exists {
        let before = frontPlaces
        if goesDown { swipeUp() } else { swipeDown() }
        if frontPlaces == before { goesDown.toggle() }
      } else if element.frame.maxY < frame.midY {
        swipeDown(velocity: .slow)
      } else {
        swipeUp(velocity: .slow)
      }
      swipes += 1
    }
    guard element.isHittable else {
      XCTFail("Could not scroll to \(element)", file: file, line: line)
      return
    }
    raise(element, file: file, line: line)
    uncover(element, file: file, line: line)
  }

  // Drags a hittable element up, without a fling, until it ends above what
  // covers the screen's bottom. XCTest calls an element hittable where a tap
  // misses it: at the screen's bottom edge with a few points showing, and
  // behind the minimized tab bar's buttons, which iOS 27.3 leaves out of the
  // accessibility hierarchy. An element too tall to fit stops with its top
  // just below the navigation bars. One that stays beneath the tab bar or the
  // keyboard fails, since a person couldn't bring it clear either. In a sheet,
  // content can end lower than `bottomCover`, so there it need only end on
  // screen.
  //
  // A drag can move nothing: a list springs back after a short one to show its
  // large title, and a control, such as a date picker, keeps one that starts on
  // it. So each retry goes farther and starts higher.
  @MainActor
  private func raise(_ element: XCUIElement, file: StaticString, line: UInt) {
    let bottom = bottomCover
    var shown = element.frame
    guard shown.maxY > bottom else { return }
    let screen = windows.firstMatch.frame
    let limit = (coverTop ?? screen.maxY) + 1
    let top = frontBarsBottom ?? screen.minY
    for retry in 0..<3 {
      guard shown.maxY > bottom, shown.minY > top + 20 else { return }
      let distance = max(shown.maxY - bottom + 20, retry == 0 ? 0 : 100)
      dragFeed(by: -min(distance, shown.minY - top), startingAbove: 80 * CGFloat(retry))
      let moved = element.frame
      if moved.minY >= shown.minY, moved.maxY <= limit { return }
      shown = moved
    }
    XCTAssertTrue(
      shown.maxY <= limit || shown.minY <= top + 20,
      "\(element) can't scroll clear of the screen's bottom: it ends at \(shown.maxY), past \(limit)",
      file: file,
      line: line
    )
  }

  // Drags a hittable element down, without a fling, until its top shows below
  // the navigation bars in front, each of which covers the screen from its
  // top, as a sheet's covers the sheet's top edge. XCTest calls an element
  // hittable once part of it shows below such a bar, yet can tap a part
  // beneath it: it tapped a tall row's icon at a sheet's top edge, where the
  // sheet's navigation bar took the tap.
  @MainActor
  private func uncover(_ element: XCUIElement, file: StaticString, line: UInt) {
    guard let top = frontBarsBottom, element.frame.minY < top else { return }
    // Each drag starts a little below the bars and ends well above the
    // screen's bottom edge. A retry goes farther, since a short drag can move
    // only a point or two.
    let screen = windows.firstMatch.frame
    let start = top + 40
    for retry in 0..<3 {
      let shown = element.frame.minY
      guard shown < top else { return }
      let distance = min(
        max(top + 16 - shown, retry == 0 ? 0 : 60),
        screen.maxY - 120 - start
      )
      let from = coordinate(withNormalizedOffset: .zero)
        .withOffset(CGVector(dx: screen.midX, dy: start))
      from.press(
        forDuration: 0.1,
        thenDragTo: from.withOffset(CGVector(dx: 0, dy: distance)),
        withVelocity: .slow,
        thenHoldForDuration: 0.5
      )
    }
    XCTAssertGreaterThanOrEqual(
      element.frame.minY,
      top,
      "\(element) stays beneath a navigation bar",
      file: file,
      line: line
    )
  }

  // Where the navigation bars in front end, or nil without one.
  @MainActor
  private var frontBarsBottom: CGFloat? {
    navigationBars.allElementsBoundByIndex
      .filter { $0.exists && $0.isHittable }
      .map { $0.frame.maxY }
      .max()
  }

  // Where the keyboard starts, or the tab bar while the keyboard is down, or
  // nil without either, as in a sheet, which covers the tab bar.
  @MainActor
  private var coverTop: CGFloat? {
    let keyboard = otherElements["inputView"]
    return keyboard.exists ? keyboard.frame.minY : tabBarTop
  }

  // Where drags stop and `scrollTo` leaves its element: `coverTop`, or without
  // a cover, where a full tab bar would start on an iPhone, clear of the home
  // indicator and of the buttons that iPadOS shows in the corner of an iPhone
  // app's window.
  @MainActor
  var bottomCover: CGFloat {
    coverTop ?? windows.firstMatch.frame.maxY - 83
  }

  // Drags the feed without a fling until the element rests with its middle
  // within `slack` points of `y`. The feed starts to move only once a drag has
  // gone 10 points, either way, so each drag goes that much farther. A drag can
  // still fling about 120 points too far, on a busy Mac or when it moves the
  // feed less than 20 points. So this measures after each drag and drags back,
  // and goes 60 points past a place that near to come back to it.
  @MainActor
  func drag(_ element: XCUIElement, toY y: CGFloat, within slack: CGFloat = 20) {
    for _ in 0..<5 {
      var distance = y - element.frame.midY
      guard abs(distance) > slack else { return }
      if abs(distance) < 20 { distance += copysign(60, distance) }
      dragFeed(by: distance + copysign(10, distance))
    }
  }

  // Drags the feed without a fling until the element shows, up unless it is
  // already loaded above the screen, and then until its middle rests within a
  // third of a point of `y`, unless the feed ends first. So every run reaches
  // the same layout, wherever an earlier audit left the feed, while a swipe
  // stops wherever its fling runs out. Audit a scrolled screen at such a
  // layout: in the iOS 27 Simulator, the contrast check never finishes at some.
  @MainActor
  func place(
    _ element: XCUIElement,
    atY y: CGFloat,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    var drags = 0
    while !(element.exists && element.isHittable) && drags < 25 {
      let isAbove = element.exists && element.frame.midY < frame.midY
      dragFeed(by: isAbove ? frame.height : -frame.height)
      drags += 1
    }
    guard element.isHittable else {
      XCTFail("Could not drag to \(element)", file: file, line: line)
      return
    }
    drag(element, toY: y, within: 1.0 / 3)
  }

  // Swipes up until the element, one at the end of a feed or list, stops
  // moving, so every run reaches the end in the same layout.
  @MainActor
  func swipeToEnd(showing element: XCUIElement) {
    var last = element.frame
    for _ in 0..<10 {
      swipeUp()
      guard element.frame != last else { return }
      last = element.frame
    }
  }

  // Drags the feed once without a fling, by `distance` or as far toward it
  // as fits between the navigation bar and the keyboard, or the tab bar
  // while the keyboard is down: a drag into the keyboard would dismiss it.
  // Without a navigation bar, as in setup, it stays below the status bar. A
  // drag up starts `rise` points higher than it could.
  @MainActor
  private func dragFeed(by distance: CGFloat, startingAbove rise: CGFloat = 0) {
    let screen = windows.firstMatch.frame
    let bar = navigationBars.firstMatch
    let top = (bar.exists ? bar.frame.maxY : screen.minY + 60) + 20
    let bottom = bottomCover - 20 - rise
    let step = max(min(distance, bottom - top), top - bottom)
    let start = coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: screen.midX, dy: step < 0 ? bottom : top))
    start.press(
      forDuration: 0.1,
      thenDragTo: start.withOffset(CGVector(dx: 0, dy: step)),
      withVelocity: .slow,
      thenHoldForDuration: 0.5
    )
  }

  // Waits for the keyboard, and for the elements to settle above it and
  // beneath the navigation bar. The keyboard's view holds the typing
  // predictions above its keys, which the Keyboard element leaves out.
  @MainActor
  func expectAboveTheKeyboard(
    _ elements: XCUIElement...,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    let keyboard = otherElements["inputView"]
    XCTAssertTrue(keyboard.waitForExistence(timeout: 10), file: file, line: line)
    let bar = navigationBars.firstMatch.frame.maxY
    let shown = waitUntil {
      elements.allSatisfy {
        $0.exists && $0.frame.minY >= bar && $0.frame.maxY <= keyboard.frame.minY
      }
    }
    XCTAssertTrue(
      shown,
      "Not between the bar's bottom, \(bar), and the keyboard's top, "
        + "\(keyboard.frame.minY): \(elements.map(\.frame))",
      file: file,
      line: line
    )
  }
}

// Whether `condition` holds within 10 seconds. A read of several elements'
// frames can outlast that on a busy Mac, and the wait then ends before it has
// read them once, so a last read, with no limit, decides.
@MainActor
func waitUntil(_ condition: @escaping @MainActor () -> Bool) -> Bool {
  let met = XCTNSPredicateExpectation(
    predicate: NSPredicate { _, _ in MainActor.assumeIsolated { condition() } },
    object: nil
  )
  return XCTWaiter.wait(for: [met], timeout: 10) == .completed || condition()
}

extension XCUIElement {
  // Where an element is once it has stayed there for a second.
  @MainActor
  func settledFrame() -> CGRect {
    var settled = frame
    _ = waitUntil {
      let last = settled
      settled = self.frame
      return settled == last
    }
    return settled
  }

  // Taps New activity once it has slid out from behind the navigation bar. A tap
  // as it slides can land in the status bar, which takes the page to its top.
  @MainActor
  func tapOnceStill() {
    _ = settledFrame()
    tap()
  }

  // Taps a control that an earlier change may still hold off. Controls that
  // wait while a change saves are off until the read after it answers, and the
  // request log has that read's line before then. A tap meanwhile does nothing.
  @MainActor
  func tapOnceEnabled(file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue(
      waitUntil { self.exists && self.isEnabled },
      "Missing or still off: \(self)",
      file: file,
      line: line
    )
    tap()
  }

  // The first button within whose label starts with `prefix`.
  func buttons(starting prefix: String) -> XCUIElement {
    buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
  }
}

extension RequestLog {
  // Every line the fixture API logged, such as
  // `POST /api/screenr/remove-comment {"id":"4"}`.
  func loggedLines() throws -> [String] {
    try String(contentsOf: file, encoding: .utf8).split(separator: "\n").map(String.init)
  }

  // Fulfilled once the app sent this write and then asked for a screen. `body`
  // is the JSON the fixture API logs, with sorted keys. A poll counts too, even
  // one logged before the write answers, so a test whose write may answer
  // late waits for what its answer shows instead. The app may not have the
  // screen yet, so the next tap on a control that waits while a change saves
  // is a `tapOnceEnabled()`.
  func wrote(_ action: String, _ body: String) -> XCTestExpectation {
    let write = "POST /api/screenr/\(action) \(body)"
    return XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          let lines = try loggedLines()
          guard let index = lines.firstIndex(of: write) else { return false }
          return lines[(index + 1)...].contains { $0.hasPrefix("GET /api/screenr/screen?") }
        } catch {
          return false
        }
      },
      object: nil
    )
  }
}
