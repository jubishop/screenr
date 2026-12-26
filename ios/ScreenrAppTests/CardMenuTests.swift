import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// A For you card's open menu stays as it is while the list beneath it reads
// again, as a feed entry's does in `EntryMenuTests`, which says why these run
// in a window.
@MainActor
@Suite(.serialized)
struct CardMenuTests {
  // Opening the tab clears its count, so the read soon after calls the card no
  // longer new, which the menu doesn't show, and leaves its list alone. A read
  // that changes what it shows replaces the list.
  @Test func staysOpenAsTheCountClears() async throws {
    let cards = try await HostedCards()
    let list = try await cards.openMenu()
    #expect(cards.menuLabels == ["Recommended", "Rate or review", "Add a note", "Share"])

    try cards.read { $0[0]["isNew"] = false }

    #expect(cards.menuList === list)

    try cards.read { $0[0]["note"] = "Later." }

    #expect(cards.menuList !== list)
    #expect(cards.menuLabels == ["Recommended", "Rate or review", "Edit note", "Share"])
  }
}

// For you's cards in a window, from the fixture list's new ones.
@MainActor
private struct HostedCards {
  private let shown: ShownList
  private let window: UIWindow
  private let host: AppearingHost<CardList>

  init() async throws {
    shown = try ShownList()
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    window = UIWindow(windowScene: scene)
    let api = NoAPI()
    host = AppearingHost(
      rootView: CardList(
        shown: shown,
        find: FindModel(api: api),
        model: ForYouModel(api: api) {}
      )
    )
    window.rootViewController = host
    window.makeKeyAndVisible()
    // UIKit warns about a window that goes away before its content appears.
    await host.waitUntilItAppears()
    window.layoutIfNeeded()
  }

  // Opens the first card's menu, and gives its list.
  func openMenu() async throws -> UICollectionView {
    let button = window.descendants(UIButton.self).first { $0.showsMenuAsPrimaryAction }
    await window.openMenu(of: try #require(button))
    return try #require(menuList)
  }

  // The cards' own list is a collection view too, in the host's view.
  var menuList: UICollectionView? {
    window.descendants(UICollectionView.self).first { !$0.isDescendant(of: host.view) }
  }

  var menuLabels: [String] {
    menuList?.descendants(UILabel.self).compactMap(\.text) ?? []
  }

  // Shows the list again as a read brings it, with changes to its cards.
  func read(_ change: (inout [[String: Any]]) -> Void) throws {
    try shown.change(change)
    window.layoutIfNeeded()
  }
}

private struct CardList: View {
  let shown: ShownList
  let find: FindModel
  let model: ForYouModel

  var body: some View {
    NavigationStack {
      List { ForYouView(find: find, model: model, list: shown.list) }
    }
  }
}

// The fixture list from its first new card, as changed.
@MainActor
@Observable
private final class ShownList {
  private var fields: [String: Any]
  private(set) var list: ForYou

  init() throws {
    let file = RecordedPush.directory.appending(path: "screen/search/for-you.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    let body = try #require(response["body"] as? [String: Any])
    let fields = try #require(body["forYou"] as? [String: Any])
    self.fields = fields
    list = try Self.decode(fields)
    try change { $0.removeFirst() }
  }

  func change(_ change: (inout [[String: Any]]) -> Void) throws {
    var waiting = try #require(fields["waiting"] as? [[String: Any]])
    change(&waiting)
    fields["waiting"] = waiting
    list = try Self.decode(fields)
  }

  private static func decode(_ fields: [String: Any]) throws -> ForYou {
    try ScreenrJSON.decoder()
      .decode(ForYou.self, from: JSONSerialization.data(withJSONObject: fields))
  }
}

private struct NoAPI: ScreenrAPI {
  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    throw APIError(kind: .notFound, message: nil, requestID: "request-1")
  }
}
