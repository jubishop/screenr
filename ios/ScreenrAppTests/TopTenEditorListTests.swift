import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// A drag in the top 10 editor outlasts its handle, which UIKit can replace at
// any moment, and ends when the list's rows change beneath it. UI tests drag
// with real touches, but nothing they can do replaces a handle or changes the
// list at a chosen moment, so these tests do both themselves.
@MainActor
struct TopTenEditorListTests {
  @Test func aDragOutlastsItsHandle() async throws {
    let editor = try await HostedEditor()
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

    // The write of a drag that saves nothing would never come.
    try #require(editor.model.write == .saving)
    var bodies = editor.api.bodies.makeAsyncIterator()
    #expect(
      await bodies.next()
        == .json(["change": "move", "rank": 1, "title": "tv:201"])
    )
  }

  // A read that changes the rows mid-drag, as after a change on the web,
  // shows at once, and the drop saves nothing. Beneath a drag, UIKit can move
  // another row when rows trade places, and crashes when few enough stay.
  @Test(arguments: [["movie:102", "movie:101", "tv:201"], ["movie:101"]])
  func aChangeToTheRowsEndsTheDrag(read: [String]) async throws {
    let editor = try await HostedEditor()
    let row = try editor.row(2)
    let drag = ScriptedDrag(on: editor.list, at: row.center)

    drag.phase = .began
    editor.coordinator.follow(drag)
    drag.phase = .changed
    drag.finger.y = try editor.row(0).center.y
    editor.coordinator.follow(drag)
    try editor.show(read)
    drag.finger.y += 1
    editor.coordinator.follow(drag)
    drag.phase = .ended
    editor.coordinator.follow(drag)

    #expect(editor.model.write == .idle)
    #expect(editor.model.entries.map(\.id) == read)
    #expect(editor.list.numberOfItems(inSection: 0) == read.count)
  }

  // A touch on a handle starts the list's gesture and not the handle's, which
  // would end with the handle.
  @Test func theListDragsInPlaceOfTheHandle() async throws {
    let editor = try await HostedEditor()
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
  let model: TopTenEditorModel
  let list: UICollectionView
  let coordinator: TopTenEditorList.Coordinator
  private let window: UIWindow
  private let host: Host

  init() async throws {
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
    model = TopTenEditorModel(entries: entries, api: api) {}
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    host = Host(
      rootView: TopTenEditorList(editor: model, entries: entries, failure: nil, write: .idle)
    )
    window = UIWindow(windowScene: scene)
    window.rootViewController = host
    window.isHidden = false
    window.layoutIfNeeded()
    // UIKit warns about a window that goes away before its content appears.
    await host.waitUntilItAppears()
    list = try #require(Self.list(in: window))
    coordinator = try #require(list.delegate as? TopTenEditorList.Coordinator)
    list.layoutIfNeeded()
  }

  // Shows the entries with these title IDs, in this order, as a read that
  // brings them would.
  func show(_ ids: [String]) throws {
    let entries = try ids.map { id in try #require(model.entries.first { $0.id == id }) }
    model.reconcile(with: entries)
    host.rootView = TopTenEditorList(
      editor: model,
      entries: entries,
      failure: nil,
      write: model.write
    )
    window.layoutIfNeeded()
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

private final class Host: UIHostingController<TopTenEditorList> {
  private let (appearances, appeared) = AsyncStream.makeStream(of: Void.self)

  func waitUntilItAppears() async {
    for await _ in appearances { return }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    appeared.yield()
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
