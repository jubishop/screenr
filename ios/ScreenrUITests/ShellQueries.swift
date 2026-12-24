import Foundation
import XCTest
import os

extension XCUIAccessibilityAuditType {
  // The checks Screenr's audits run: contrast, Dynamic Type, clipped text, and
  // hit regions. Element descriptions, traits, actions, parent-child
  // relationships, and element detection go unchecked.
  //
  // On an iPad Simulator in iPhone compatibility mode, iPadOS renders the
  // iPhone-sized window at @2x instead of @3x, so thin regular-weight glyphs
  // have more anti-aliased edge pixels than solid pixels and Apple's contrast
  // audit fails even pure black text on white. Native iPhone runs audit
  // contrast on every screen; iPad runs keep the hit-region, clipped-text,
  // and Dynamic Type checks active.
  static var screenr: XCUIAccessibilityAuditType {
    XCUIApplication.isIPadSimulator
      ? [.dynamicType, .textClipped, .hitRegion]
      : [.contrast, .dynamicType, .textClipped, .hitRegion]
  }

  // The name of one of Screenr's checks, such as "contrast", for a report.
  var checkName: String {
    switch self {
    case .contrast: "contrast"
    case .dynamicType: "Dynamic Type"
    case .textClipped: "clipped-text"
    case .hitRegion: "hit-region"
    default: "other"
    }
  }
}

// An audit that could not finish one of its checks, as when the check ran out
// of time. It names the check and the test line that asked for the audit, and
// for a settled audit's second attempt, what failed the first.
struct AuditFailure: LocalizedError, CustomStringConvertible {
  let check: String
  let caller: String
  let reason: String
  var firstAttempt: String?

  var description: String {
    let failure = "The audit at \(caller) failed in its \(check) check: \(reason)."
    guard let firstAttempt else { return failure }
    return failure + " Its first attempt, before the screen settled, \(firstAttempt)."
  }

  var errorDescription: String? { description }
}

extension XCUIApplication {
  // True when UI tests run on an iPad Simulator in iPhone compatibility mode.
  // Because the test runner targets iPhone only, `UIDevice.current.userInterfaceIdiom`
  // reports `.phone`, while the Simulator's model identifier names the iPad.
  nonisolated static let isIPadSimulator: Bool =
    ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"]?.hasPrefix("iPad") == true

  func tab(_ name: String) -> XCUIElement {
    tabBars.buttons[name]
  }

  // The tab bar's top edge, or nil on a screen without the bar, such as
  // sign-in or one that hides it. While scrolling has the bar minimized, iOS
  // 27.3 leaves it and its buttons out of the accessibility hierarchy, though
  // they show and take taps. The view around the bar stays: it reaches from
  // the bar's top to the screen's bottom edge, and it alone there holds a view
  // as large as the window. It stays for a hidden bar too, but only a bar that
  // shows has views inside its background, the container's other view.
  var tabBarTop: CGFloat? {
    let bar = tabBars.firstMatch
    if bar.exists { return bar.frame.minY }
    let window = windows.firstMatch
    guard window.exists else { return nil }
    do {
      let root = try window.snapshot()
      return Self.tabBarContainer(in: root, screen: root.frame)?.frame.minY
    } catch {
      XCTFail("Could not look for the tab bar: \(error)")
      return nil
    }
  }

  private static func tabBarContainer(
    in snapshot: any XCUIElementSnapshot,
    screen: CGRect
  ) -> (any XCUIElementSnapshot)? {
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
      if let container = tabBarContainer(in: child, screen: screen) { return container }
    }
    return nil
  }

  // Opens Settings from You's bar.
  func openSettings(file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue(tab("You").waitForExistence(timeout: 10), file: file, line: line)
    tab("You").tap()
    buttons["Settings"].tap()
  }

  // The open confirmation dialog. iOS 27 shows one as a popover without
  // Cancel at the view it's attached to, or, for one attached to a whole
  // screen, sometimes as a sheet with Cancel in the middle of the screen.
  // Use it once the dialog shows.
  var openDialog: XCUIElement {
    popovers.firstMatch.exists ? popovers.firstMatch : sheets.firstMatch
  }

  // A button in the open confirmation dialog, such as "Decline".
  func confirmationButton(_ label: String) -> XCUIElement {
    openDialog.buttons[label]
  }

  // Checks that the open confirmation dialog is a popover at the control
  // that asked, whose frame `control` was as it asked and on screen. A
  // popover points its arrow at the view the dialog is attached to, which
  // may sit inside the control, such as a list row's label, so its facing
  // edge lies just off the control or inside it, short of the control's
  // middle, above, below, or to either side, and it spans the control's
  // middle along that edge. A popover from a toolbar button instead grows
  // from it, covering it with a corner at the button's matching corner, give
  // or take the gap: on iOS 27.3, one stops 8 points short of the button's
  // outer edge. A dialog attached to a whole screen points near the screen's
  // middle or top.
  func expectDialog(
    beside control: CGRect,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    // The last popover is the newest, such as the share extension's dialog
    // over the share sheet's own popover.
    guard let popover = popovers.allElementsBoundByIndex.last else {
      XCTFail("The confirmation isn't a popover", file: file, line: line)
      return
    }
    let dialog = popover.frame
    let gap: CGFloat = 16
    let spansX = (dialog.minX...dialog.maxX).contains(control.midX)
    let spansY = (dialog.minY...dialog.maxY).contains(control.midY)
    let above = dialog.maxY >= control.minY - gap && dialog.maxY < control.midY && spansX
    let below = dialog.minY <= control.maxY + gap && dialog.minY > control.midY && spansX
    let before = dialog.maxX >= control.minX - gap && dialog.maxX < control.midX && spansY
    let after = dialog.minX <= control.maxX + gap && dialog.minX > control.midX && spansY
    let fromIt =
      dialog.insetBy(dx: -gap, dy: -gap).contains(control)
      && (abs(dialog.minY - control.minY) <= gap || abs(dialog.maxY - control.maxY) <= gap)
      && (abs(dialog.minX - control.minX) <= gap || abs(dialog.maxX - control.maxX) <= gap)
    XCTAssertTrue(
      above || below || before || after || fromIt,
      "The confirmation, at \(dialog), isn't beside its control, at \(control)",
      file: file,
      line: line
    )
  }

  // Closes the open confirmation dialog without its action: with Cancel when
  // it has one, or else with a tap outside it, above or below it, wherever
  // there is more room.
  func cancelConfirmation() {
    let dialog = openDialog
    let cancel = dialog.buttons["Cancel"]
    if cancel.exists {
      cancel.tap()
      return
    }
    let region = otherElements["PopoverDismissRegion"]
    let screen = region.frame
    let frame = dialog.frame
    let y =
      frame.minY - screen.minY > screen.maxY - frame.maxY
      ? (screen.minY + frame.minY) / 2 : (frame.maxY + screen.maxY) / 2
    region.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: screen.width / 2, dy: y - screen.minY))
      .tap()
  }

  // Runs the accessibility audit one check at a time, passing over the
  // issues that `handler` accepts. In the iOS 27 Simulator, while another
  // Simulator ran UI tests, an audit of several checks at once sometimes
  // never finished, even at a modest load, and failed with "Audit failed to
  // complete in time", as did an audit of the same screen right after it.
  // Audits of one check each finished every time. Use it in place of
  // `performAccessibilityAudit(for:_:)`. Each check runs as an activity of
  // its own, so the test's log shows how long each took, and a check that
  // cannot finish throws an `AuditFailure` naming it and the test line at
  // `file` and `line`.
  func performScreenrAudit(
    for types: XCUIAccessibilityAuditType = .screenr,
    file: StaticString = #fileID,
    line: UInt = #line,
    _ handler: ((XCUIAccessibilityAuditIssue) throws -> Bool)? = nil
  ) throws {
    // Clipped text and Dynamic Type go last, since both can move what the
    // other checks measure: the clipped-text check can scroll a scroll view
    // to bring cut-off text into view, and changing the text size can scroll
    // a list. On a title page scrolled by hand, a contrast check right after
    // the clipped-text check's scroll never finished in the iOS 27
    // Simulator, at any load.
    let order: [XCUIAccessibilityAuditType] = [.hitRegion, .contrast, .textClipped, .dynamicType]
    var checks = order.filter { types.contains($0) }
    let ordered = order.reduce(XCUIAccessibilityAuditType()) { $0.union($1) }
    let others = types.subtracting(ordered)
    if !others.isEmpty { checks.append(others) }
    for check in checks {
      try XCTContext.runActivity(named: "Run the \(check.checkName) check") { _ in
        do {
          try performAccessibilityAudit(for: check, handler)
        } catch {
          throw AuditFailure(
            check: check.checkName,
            caller: "\(file):\(line)",
            reason: error.localizedDescription
          )
        }
      }
    }
  }

  // The accessibility audit for screens in the tabs. It passes over two
  // things the system sizes: navigation bars keep the wordmark's size, as
  // they do their titles, and the large content viewer shows it larger; and
  // the audit flags the system's search field, and on Find the text in it, as
  // clipping at large text sizes. It also passes over what it cannot measure
  // in a scrolling screen: the contrast and clipping of text beneath the glass
  // bars or the keyboard or past the screen's edges, and Dynamic Type for
  // scrolling text that larger text moves past the screen's ends, though not
  // for scrolling text of a fixed size. The clipped-text check also flags a
  // title page's synopsis, cut on purpose, whenever larger text would cut it,
  // though More then shows all of it, as `TitleHeaderTests` checks. Text that
  // grows only up to a limit fails only at the largest text size, so launch
  // with `FixtureLaunch(textSize:)` to audit a screen there too. `types`
  // narrows the checks, as for a screen where one hangs.
  func performShellAudit(
    for types: XCUIAccessibilityAuditType = .screenr,
    file: StaticString = #fileID,
    line: UInt = #line,
    ignoring: ((XCUIAccessibilityAuditIssue) -> Bool)? = nil
  ) throws {
    try performSettledAudit(for: types, file: file, line: line) {
      let window = windows.firstMatch
      let screen = window.frame
      // Content also scrolls beneath the tab bar.
      var covers = glassCovers()
      if let top = tabBarTop {
        covers.append(CGRect(x: 0, y: top, width: screen.width, height: screen.maxY - top))
      }
      // A list is a collection view, which scrolls like a scroll view. Only
      // the app's window counts: the keyboard's window holds a suggestion bar
      // that scrolls too, which on an iPad Simulator the app-wide query finds
      // before the content.
      let scrolling = [window.scrollViews.firstMatch, window.collectionViews.firstMatch]
        .filter(\.exists)
        .reduce(CGRect.null) { $0.union($1.frame) }
      let isCovered = { (frame: CGRect) in
        !screen.contains(frame) || covers.contains { $0.intersects(frame) }
      }
      // An issue without an element is one the audit cannot place: a part of a
      // list row without an element of its own, or text that a cover or the
      // screen's edge cuts off, such as the next poster in a row that scrolls
      // sideways. It counts as covered while any row or control in the content
      // reaches beneath a cover or past the screen's edge, and as
      // scrolling in a screen that scrolls. One snapshot finds the rows and
      // controls, since querying elements while the audit runs can outlast it.
      let partsCovered = Self.contentParts(in: try snapshot()).contains { isCovered($0.frame) }
      // While Find's search field holds text, and only then, the clipped-text
      // check also reports one issue it ties to no element, at every text
      // size, though nothing in the app's content clips: the field's text,
      // which the check flags as it flags the field itself. The audit passes
      // over that one issue on Find alone. A second, an issue with an element
      // in the content, or one while the field is empty still fails.
      let find = searchFields["Search movies and TV shows"]
      var unplacedSearchClips = 0
      if find.exists, let value = find.value as? String, !value.isEmpty,
        value != find.placeholderValue
      {
        unplacedSearchClips = 1
      }
      // At the largest text size, nothing grows to move text off the screen, so
      // the sizes the check calls partially unsupported there have a limit.
      let isLargest = launchArguments.contains("UICTContentSizeCategoryAccessibilityXXXL")
      // At the top of Friends, the Dynamic Type check also reports two fixed
      // sizes it ties to no element, though all the text there grows. The audit
      // passes over those two only while the list's first row, the username
      // search, shows. A third, one with an element, or one further down or on
      // another screen still fails, since the check sometimes ties a real
      // fixed size to no element too.
      let atFriendsTop = [navigationBars["Friends"], textFields["Username"]]
        .allSatisfy { $0.exists && $0.isHittable }
      var unplacedFixedSizes = atFriendsTop ? 2 : 0
      // An avatar's initial is one letter in a square frame that the avatar
      // clips to a circle. The contrast check samples the whole square, and
      // the page's color in its corners can outweigh a thin letter: on
      // 2026-11-09 a T covered 2.5% of an avatar and the white corners 21%,
      // and the check failed it, though the letter's own contrast with the
      // avatar's color is about 16:1.
      let isAvatarInitial = { (element: XCUIElement) in
        element.label.count == 1 && element.frame.width == element.frame.height
      }
      return { issue in
        if let ignoring, ignoring(issue) { return true }
        var covered = partsCovered
        var scrolls = !scrolling.isNull
        if let frame = issue.element?.frame {
          covered = isCovered(frame)
          scrolls = scrolling.contains(frame)
        }
        switch issue.auditType {
        case .dynamicType:
          if issue.element?.label == "screenr" { return true }
          guard scrolls else { return false }
          // The check calls the sizes of text that larger text moved off the
          // screen partially unsupported, and a fixed size unsupported.
          if issue.compactDescription.contains("partially unsupported") { return !isLargest }
          guard issue.element == nil, covered, unplacedFixedSizes > 0 else { return false }
          unplacedFixedSizes -= 1
          return true
        case .textClipped:
          if issue.element?.elementType == .searchField || covered { return true }
          if issue.element?.identifier == "synopsis" { return true }
          guard issue.element == nil, unplacedSearchClips > 0 else { return false }
          unplacedSearchClips -= 1
          return true
        case .contrast:
          if let element = issue.element, isAvatarInitial(element) { return true }
          return covered
        default:
          return false
        }
      }
    }
  }

  // The shell audit for a screen where each of `rows` is one element that holds
  // a person's avatar and name. The avatar's fill covers more of the row than
  // the name's thin letters, so the contrast check can compare the fill with
  // the row instead of the name. The audit passes over contrast for those rows
  // alone, and this measures each name, since `labelContrast()` reads the row
  // right of the avatar.
  @MainActor
  func performShellAudit(
    measuringNamesIn rows: [XCUIElement],
    file: StaticString = #fileID,
    line: UInt = #line
  ) throws {
    for row in rows {
      XCTAssertGreaterThanOrEqual(try row.labelContrast(), 4.5, row.label)
    }
    let measured = rows.map { (type: $0.elementType, frame: $0.frame) }
    try performShellAudit(file: file, line: line) { issue in
      guard issue.auditType == .contrast, let element = issue.element else { return false }
      let (type, frame) = (element.elementType, element.frame)
      return measured.contains { $0.type == type && $0.frame == frame }
    }
  }

  // Runs the accessibility audit, passing over the issues that the handler
  // `expecting` returns accepts. The audit samples colors from the screen,
  // so text that is still moving, such as a list still slowing after a
  // swipe, can fail contrast, and a busy Mac can run the audit out of time.
  // After such a failure, the screen settles and the audit runs once more
  // with a new handler, and only a second failure fails the test, so a real
  // problem, which fails both times, still does. The second attempt's
  // activity, and its failure, say what failed the first. `types` limits the
  // audit.
  func performSettledAudit(
    for types: XCUIAccessibilityAuditType = .screenr,
    file: StaticString = #fileID,
    line: UInt = #line,
    expecting: () throws -> (XCUIAccessibilityAuditIssue) -> Bool
  ) throws {
    var firstAttempt: String?
    do {
      let isExpected = try expecting()
      try performScreenrAudit(for: types, file: file, line: line) { issue in
        if !isExpected(issue), firstAttempt == nil {
          firstAttempt = "found an unexpected \(issue.auditType.checkName) issue"
        }
        return true
      }
    } catch let failure as AuditFailure {
      firstAttempt = "failed in its \(failure.check) check: \(failure.reason)"
    } catch {
      firstAttempt = "failed: \(error.localizedDescription)"
    }
    guard let firstAttempt else { return }
    try XCTContext.runActivity(
      named: "Audit again once the screen settles, since the first attempt \(firstAttempt)"
    ) { _ in
      let settled = XCTestExpectation(description: "The screen settles")
      settled.isInverted = true
      _ = XCTWaiter.wait(for: [settled], timeout: 2)
      let isExpected = try expecting()
      do {
        try performScreenrAudit(for: types, file: file, line: line) { issue in isExpected(issue) }
      } catch var failure as AuditFailure {
        failure.firstAttempt = firstAttempt
        throw failure
      }
    }
  }

  // The list rows and controls in a screen's content, apart from the bars and
  // the keyboard that cover it.
  private static func contentParts(
    in snapshot: any XCUIElementSnapshot
  ) -> [any XCUIElementSnapshot] {
    let covers: [XCUIElement.ElementType] = [.navigationBar, .tabBar, .keyboard]
    guard !covers.contains(snapshot.elementType) else { return [] }
    let inner = snapshot.children.flatMap { contentParts(in: $0) }
    return [.cell, .button].contains(snapshot.elementType) ? [snapshot] + inner : inner
  }

  // The parts of the screen that content scrolls beneath, the status and
  // navigation bars, the keyboard, and the floating New activity control,
  // whose glass hides text from the audit's contrast check. The control's own
  // label sits on that glass too; check it with `labelContrast()`. A sheet's
  // navigation bar sits below the status bar, so a navigation bar covers the
  // screen from its top down to the bar's bottom. A bar behind a sheet covers
  // nothing the audit reaches, and can reach below the sheet's own bar, so
  // only bars in front count. The keyboard's glass reaches past the Keyboard
  // element, which holds only the keys: its view, `inputView`, also holds the
  // suggestion bar above them and the row of controls below, though typing
  // hides that view for a moment.
  func glassCovers() -> [CGRect] {
    let screen = windows.firstMatch.frame
    var covers = [keyboards.firstMatch, otherElements["inputView"]].filter(\.exists).map(\.frame)
    for bar in navigationBars.allElementsBoundByIndex where bar.exists && bar.isHittable {
      let bottom = bar.frame.maxY
      covers.append(CGRect(x: 0, y: screen.minY, width: screen.width, height: bottom - screen.minY))
    }
    let floating = buttons.matching(identifier: "incoming-activity").allElementsBoundByIndex
    covers += floating.filter(\.exists).map(\.frame)
    return covers
  }
}

extension XCTestCase {
  // Checks that `audit` fails the text that the launch's `auditProbe` shows,
  // for its contrast and for being cut off.
  @MainActor
  func expectProbeFailures(_ audit: () throws -> Void) throws {
    let expected: Set<String> =
      XCUIApplication.isIPadSimulator
      ? ["Text clipped"] : ["Contrast nearly passed", "Text clipped"]
    let found = OSAllocatedUnfairLock(initialState: Set<String>())
    let options = XCTExpectedFailure.Options()
    options.issueMatcher = { issue in
      let check = expected.first { issue.compactDescription == $0 }
      guard let check else { return false }
      found.withLock { _ = $0.insert(check) }
      return true
    }
    // Each failing check reports, rather than the first ending the test.
    continueAfterFailure = true
    try XCTExpectFailure(
      "The probe's text is faint and cut off",
      options: options,
      failingBlock: audit
    )
    XCTAssertEqual(found.withLock { $0 }, expected)
  }
}

extension XCUIElement {
  // The frame of a list row's label, its icon included, which the row's
  // confirmation dialog is attached to. An iPad's row is so much wider than a
  // short label that a dialog right after the label starts before the row's
  // middle, so give this to `expectDialog(beside:)` rather than the row's
  // frame.
  var labelFrame: CGRect {
    staticTexts.firstMatch.frame
  }
}

// A member path without the window that a paged friends feed's or profile's
// read names, such as `/` for `/?before=now`.
func withoutWindow(_ path: String) -> String {
  let pathname = path.prefix { $0 != "?" }
  let pairs = path.dropFirst(pathname.count + 1).split(separator: "&")
  let kept = pairs.filter { pair in
    let name = pair.prefix { $0 != "=" }
    return name != "since" && name != "before"
  }
  return kept.isEmpty ? String(pathname) : pathname + "?" + kept.joined(separator: "&")
}

// The fixture API's request log, a line per API request, such as
// `GET /api/screenr/screen?path=%2Fpeople`, with ` visit` after the app's
// visit. It shows which screens the app read, and when, whatever the screens
// look like.
struct RequestLog {
  let file: URL

  static func temporary() -> RequestLog {
    RequestLog(
      file: FileManager.default.temporaryDirectory
        .appending(path: "requests-\(UUID().uuidString).log")
    )
  }

  private struct ScreenRead {
    // The member path as sent, with a paged read's window.
    let sent: String
    // Words after the request, such as `visit`.
    let marks: ArraySlice<Substring>

    // The member path without the window that a paged feed's or profile's
    // read names, so `/` names every read of the friends feed.
    var path: String { withoutWindow(sent) }
  }

  // Each screen the app read, in order.
  private func screenReads() throws -> [ScreenRead] {
    try String(contentsOf: file, encoding: .utf8)
      .split(separator: "\n")
      .compactMap { line -> ScreenRead? in
        let words = line.split(separator: " ")
        guard words.count >= 2, words[0] == "GET",
          words[1].hasPrefix("/api/screenr/screen?"),
          let components = URLComponents(string: String(words[1])),
          let path = components.queryItems?.first(where: { $0.name == "path" })?.value
        else { return nil }
        return ScreenRead(sent: path, marks: words.dropFirst(2))
      }
  }

  // The member path of each screen the app read, in order, without a paged
  // read's window.
  func screenPaths() throws -> [String] {
    try screenReads().map(\.path)
  }

  // Each screen read's member path as the app sent it, window and all.
  func sentScreenPaths() throws -> [String] {
    try screenReads().map(\.sent)
  }

  // The positions, among the screen reads, of the reads sent as visits.
  func visits() throws -> [Int] {
    try screenReads().enumerated()
      .filter { $0.element.marks.contains("visit") }
      .map(\.offset)
  }

  // Fulfilled once `isMet` holds for the screens read so far. A log the app
  // has not written yet leaves it unfulfilled.
  func expectation(_ isMet: @escaping @Sendable ([String]) -> Bool) -> XCTestExpectation {
    XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          return isMet(try screenPaths())
        } catch {
          return false
        }
      },
      object: nil
    )
  }

  // Fulfilled once the log has `line`, such as a write with its body.
  func logged(_ line: String) -> XCTestExpectation {
    logged { $0 == line }
  }

  // Fulfilled once the log has a line that `matches`.
  func logged(where matches: @escaping @Sendable (String) -> Bool) -> XCTestExpectation {
    XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          return try loggedLines().contains(where: matches)
        } catch {
          return false
        }
      },
      object: nil
    )
  }

  // Fulfilled once the app has read screens at least `count` times.
  func screenReads(atLeast count: Int) -> XCTestExpectation {
    expectation { $0.count >= count }
  }

  // Fulfilled once the app has read the screen at `path` after its first
  // `earlier` reads.
  func read(_ path: String, after earlier: Int = 0) -> XCTestExpectation {
    expectation { $0.dropFirst(earlier).contains(path) }
  }
}
