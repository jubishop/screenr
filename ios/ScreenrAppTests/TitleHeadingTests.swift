import Foundation
import ScreenrKit
import SwiftUI
import Testing

@testable import Screenr

// A title page's poster sits beside the name and status where each of their
// words fits there, and otherwise above them, as with larger text on a screen
// 320 points wide, an iPhone's with Display Zoom.
@MainActor
struct TitleHeadingTests {
  enum Poster {
    case beside
    case above
  }

  @Test(arguments: [
    ("Paper Lanterns", 320, DynamicTypeSize.large, Poster.beside),
    ("Paper Lanterns", 320, .xxLarge, .above),
    ("Paper Lanterns", 320, .xxxLarge, .above),
    ("Paper Lanterns", 375, .xxxLarge, .beside),
    ("Paper Lanterns", 375, .accessibility1, .above),
    // The name's longest word counts too, but Japanese wraps within one.
    ("Unconventionalities", 320, .large, .above),
    ("Unconventionalities", 375, .large, .beside),
    ("千と千尋の神隠し千と千尋の神隠し", 320, .large, .beside),
  ])
  func movesThePosterAboveWhereAWordDoesNotFit(
    name: String,
    screen: CGFloat,
    textSize: DynamicTypeSize,
    expected: Poster
  ) throws {
    let heading = TitleHeading(
      header: try Self.finished(name),
      contentRating: "PG-13",
      trailer: nil,
      player: TrailerPlayer(),
      model: TitlePageModel(api: NoAPI()) {}
    )
    // The page keeps 16 points on each side.
    let height = heading.hostedSize(at: textSize, in: screen - 32).height
    let poster = PosterImage(path: nil, name: name, width: 110).hostedSize(at: textSize).height
    switch expected {
    case .beside: #expect(abs(height - poster) < 1)
    case .above: #expect(height > poster + 44)
    }
  }

  // The header of a title with this name that the viewer finished.
  private static func finished(_ name: String) throws -> TitleHeader {
    let file = RecordedPush.directory.appending(path: "screen/title/finished-review.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    var page = try #require(response["body"] as? [String: Any])
    var title = try #require(page["title"] as? [String: Any])
    title["name"] = name
    page["title"] = title
    let data = try JSONSerialization.data(withJSONObject: page)
    return TitleHeader(
      try ScreenrJSON.decoder().decode(TitleScreen.self, from: data),
      viewer: "user-alice"
    )
  }
}

// The heading sends nothing while it is only measured.
private struct NoAPI: ScreenrAPI {
  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    throw APIError(kind: .notFound, message: nil, requestID: "request-1")
  }
}
