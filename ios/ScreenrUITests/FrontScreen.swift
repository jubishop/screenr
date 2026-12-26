import XCTest

// The app's screen in front, from one snapshot of its window: the tabs, or the
// newest sheet over them, whatever menu or dialog shows over those. What is
// behind a sheet is left out, since the sheet covers it. The keyboard is in a
// window of its own.
@MainActor
struct FrontScreen {
  // The window's frame, as elements give theirs. An iPad centers an iPhone
  // app's window on its screen. Elements count from the screen's corner, but
  // snapshots from the window's, so every frame here is moved to match.
  let window: CGRect
  private let windowInSnapshot: CGRect
  private let content: any XCUIElementSnapshot

  init(of app: XCUIApplication) throws {
    let element = app.windows.firstMatch
    let snapshot = try element.snapshot()
    window = element.frame
    windowInSnapshot = snapshot.frame
    // The window holds the tabs and each sheet in views of their own, from
    // back to front. Menus and dialogs, in others, have no navigation bar.
    content =
      snapshot.children.last { Self.first(.navigationBar, in: $0) != nil } ?? snapshot
  }

  // The tab bar's top edge, or nil where the screen in front shows no bar,
  // such as sign-in, a screen that hides it, or a sheet.
  var tabBarTop: CGFloat? {
    let bar = Self.first(.tabBar, in: content) ?? tabBarContainer(in: content)
    return bar.map { frame(of: $0).minY }
  }

  // What the screen scrolls, or null. A list is a collection view, which
  // scrolls like a scroll view.
  var scrolling: CGRect {
    [.scrollView, .collectionView]
      .compactMap { Self.first($0, in: content) }
      .reduce(CGRect.null) { $0.union(frame(of: $1)) }
  }

  // The list rows and controls in the content, apart from the bars that cover
  // it.
  var parts: [CGRect] {
    frames(in: content) { [.cell, .button].contains($0) }
  }

  // The places of every row, control, text, and image in the content, which
  // stay the same only while nothing scrolls. Plain views don't count: at a
  // list's end, a swipe that moves nothing still changes the height of those
  // behind the tab bar.
  var places: [CGRect] {
    frames(in: content) { $0 != .other }
  }

  private func frames(
    in snapshot: any XCUIElementSnapshot,
    of isIncluded: (XCUIElement.ElementType) -> Bool
  ) -> [CGRect] {
    guard ![.navigationBar, .tabBar].contains(snapshot.elementType) else { return [] }
    let inner = snapshot.children.flatMap { frames(in: $0, of: isIncluded) }
    return isIncluded(snapshot.elementType) ? [frame(of: snapshot)] + inner : inner
  }

  private func frame(of snapshot: any XCUIElementSnapshot) -> CGRect {
    snapshot.frame.offsetBy(
      dx: window.minX - windowInSnapshot.minX,
      dy: window.minY - windowInSnapshot.minY
    )
  }

  private static func first(
    _ type: XCUIElement.ElementType,
    in snapshot: any XCUIElementSnapshot
  ) -> (any XCUIElementSnapshot)? {
    if snapshot.elementType == type { return snapshot }
    for child in snapshot.children {
      if let found = first(type, in: child) { return found }
    }
    return nil
  }

  // The view around the tab bar. While scrolling has the bar minimized, iOS
  // 27.3 leaves it and its buttons out of the accessibility hierarchy, though
  // they show and take taps. The view around the bar stays: it reaches from
  // the bar's top to the screen's bottom edge, and it alone there holds a view
  // as large as the window. It stays for a hidden bar too, but only a bar that
  // shows has views inside its background, the container's other view.
  private func tabBarContainer(
    in snapshot: any XCUIElementSnapshot
  ) -> (any XCUIElementSnapshot)? {
    let screen = windowInSnapshot
    let frame = snapshot.frame
    let spansBottom =
      abs(frame.width - screen.width) < 1 && abs(frame.maxY - screen.maxY) < 1
      && frame.minY > screen.midY
    let children = snapshot.children
    if spansBottom, children.contains(where: { $0.frame.contains(screen) }) {
      let hasBackground = children.contains {
        !$0.frame.contains(screen) && !$0.children.isEmpty
      }
      return hasBackground ? snapshot : nil
    }
    for child in children {
      if let container = tabBarContainer(in: child) { return container }
    }
    return nil
  }
}
