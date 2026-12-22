import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// A drag in the top 10 editor outlasts its handle, which UIKit can replace at
// any moment. UI tests drag with real touches, but nothing they can do
// replaces a handle at a chosen moment, so these tests replace one themselves.
@MainActor
struct TopTenEditorListTests {
  @Test func aDragOutlastsItsHandle() async throws {
    let editor = try HostedEditor()
    let row = try editor.row(2)
    let handle = try editor.handle(of: row)
    let top = try editor.row(0).center
    let finger = handle.convert(CGPoint(x: handle.bounds.midX, y: handle.bounds.midY), to: nil)
    let drag = ScriptedDrag(on: editor.list, at: editor.list.convert(finger, from: nil))

    drag.phase = .began
    editor.coordinator.follow(drag)
    row.accessories = []
    row.layoutIfNeeded()
    row.accessories = [.reorder(displayed: .always)]
    row.layoutIfNeeded()
    #expect(handle.window == nil)
    drag.phase = .changed
    drag.finger.y = top.y
    editor.coordinator.follow(drag)
    drag.phase = .ended
    editor.coordinator.follow(drag)

    var bodies = editor.api.bodies.makeAsyncIterator()
    #expect(
      await bodies.next()
        == .json(["change": "move", "rank": 1, "title": "tv:201"])
    )
  }

  // A touch on a handle starts the list's gesture and not the handle's, which
  // would end with the handle.
  @Test func theListDragsInPlaceOfTheHandle() throws {
    let editor = try HostedEditor()
    let handle = try editor.handle(of: editor.row(0))
    let drag = try #require(
      editor.list.gestureRecognizers?.first { $0.delegate === editor.coordinator }
    )
    let gestures = try #require(handle.gestureRecognizers)

    #expect(!gestures.isEmpty)
    for gesture in gestures {
      #expect(editor.coordinator.gestureRecognizer(drag, shouldBeRequiredToFailBy: gesture))
    }
    #expect(
      !editor.coordinator.gestureRecognizer(
        drag,
        shouldBeRequiredToFailBy: editor.list.panGestureRecognizer
      )
    )
  }
}

// The editor's list in a window, with three titles.
@MainActor
private struct HostedEditor {
  let api = RecordedWrites()
  let list: UICollectionView
  let coordinator: TopTenEditorList.Coordinator
  private let window: UIWindow

  init() throws {
    let entries = try JSONDecoder()
      .decode(
        [TopTenEntry].self,
        from: Data(
          """
          [
            {"id": "movie:101", "name": "Night Crossing", "rank": 1},
            {"id": "movie:102", "name": "Paper Lanterns", "rank": 2},
            {"id": "tv:201", "name": "Harbor Lights", "rank": 3}
          ]
          """
          .utf8
        )
      )
    let editor = TopTenEditorModel(entries: entries, api: api) {}
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(
      rootView: TopTenEditorList(editor: editor, entries: entries, failure: nil, write: .idle)
    )
    window.isHidden = false
    window.layoutIfNeeded()
    list = try #require(Self.list(in: window))
    coordinator = try #require(list.delegate as? TopTenEditorList.Coordinator)
    list.layoutIfNeeded()
  }

  func row(_ index: Int) throws -> UICollectionViewListCell {
    try #require(
      list.cellForItem(at: IndexPath(item: index, section: 0)) as? UICollectionViewListCell
    )
  }

  // What a touch near the row's trailing edge reaches.
  func handle(of row: UICollectionViewListCell) throws -> UIView {
    let edge = CGPoint(x: row.bounds.maxX - 28, y: row.bounds.midY)
    let handle = try #require(row.hitTest(edge, with: nil))
    try #require(handle !== row)
    return handle
  }

  private static func list(in view: UIView) -> UICollectionView? {
    if let list = view as? UICollectionView { return list }
    return view.subviews.lazy.compactMap { list(in: $0) }.first
  }
}

// A drag whose finger the test moves.
private final class ScriptedDrag: UILongPressGestureRecognizer {
  var phase = UIGestureRecognizer.State.possible
  var finger: CGPoint
  private let list: UICollectionView

  init(on list: UICollectionView, at finger: CGPoint) {
    self.list = list
    self.finger = finger
    super.init(target: nil, action: nil)
  }

  override var state: UIGestureRecognizer.State {
    get { phase }
    set { phase = newValue }
  }

  override var view: UIView? { list }

  override func location(in view: UIView?) -> CGPoint { finger }
}

// Records what each write sends, and refuses it.
private final class RecordedWrites: ScreenrAPI {
  let bodies: AsyncStream<RequestBody?>
  private let sent: AsyncStream<RequestBody?>.Continuation

  init() {
    (bodies, sent) = AsyncStream.makeStream()
  }

  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    sent.yield(request.body)
    throw APIError(kind: .notFound, message: nil, requestID: "request-1")
  }
}
