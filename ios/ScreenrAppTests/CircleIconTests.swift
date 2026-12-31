import ScreenrKit
import SwiftUI
import Testing
import UIKit

@testable import Screenr

// Circle's icons beside its words: how far a post's words stay from the counts
// down its trailing edge, and how much a comment's heart stands out. The UI
// tests' fixtures have no long counts, and the accessibility audit measures
// neither.
@MainActor
struct CircleIconTests {
  // Two digits fill the 44 points that an icon takes at least, and three widen
  // the column.
  @Test(arguments: [8, 28, 128])
  func keepsWordsClearOfACount(count: Int) throws {
    for post in posts(count: count) {
      let edges = try edges(in: post)
      #expect(try #require(edges.countStart) - edges.wordsEnd >= 8)
    }
  }

  // Without a count, words run up to the icons' 44 points. In less room, a
  // row's stars and year, or a spoiler's Reveal, wrap on a 390-point screen.
  @Test func givesWordsTheRoomOfAMissingCount() throws {
    for post in posts(count: 0) {
      #expect(try edges(in: post).wordsEnd == 402 - 16 - 44)
    }
  }

  // A heart that no one has tapped is as quiet as Reply and Report beside it.
  // Once someone reacts, the icon and its count are white.
  @Test func softensACommentsHeartUntilSomeoneReacts() throws {
    let palette = PosterPalette(standInFor: "movie:104")
    let quiet = try brightestAction(reactions: [], palette: palette)
    #expect(abs(Double(quiet.red) / 255 - palette.soft.red) < 0.02)
    #expect(abs(Double(quiet.green) / 255 - palette.soft.green) < 0.02)
    #expect(abs(Double(quiet.blue) / 255 - palette.soft.blue) < 0.02)

    let reacted = try brightestAction(
      reactions: [["kind": "love", "count": 2, "reacted": false]],
      palette: palette
    )
    #expect(min(reacted.red, reacted.green, reacted.blue) > 250)
  }

  // A row and a review with full lines of red words and this white count.
  private func posts(count: Int) -> [AnyView] {
    let words = Color.red
    let icons = CircleIconLabel(count: count, isChosen: false, arrangement: .column) { _ in
      Color.clear
    }
    let corner = Color.clear.frame(width: 44, height: 44)
    let row = CircleRow {
      Color.clear
      words
      icons
      corner
    }
    let review = CircleReview(fade: nil, isLong: false) {
      Color.clear
      words
      words
      icons
      corner
      Color.clear.frame(width: 0, height: 0)
    }
    return [AnyView(row), AnyView(review)]
  }

  // Where a post's words end and its count starts, in points from the leading
  // edge.
  private func edges(in post: AnyView) throws -> (wordsEnd: CGFloat, countStart: CGFloat?) {
    var wordsEnd = 0
    var countStart: Int?
    try Picture(of: post.background(.black))
      .forEachPixel { x, color in
        if color.green > 128 {
          countStart = min(countStart ?? x, x)
        } else if color.red > 128 {
          wordsEnd = max(wordsEnd, x + 1)
        }
      }
    try #require(wordsEnd > 0)
    return (CGFloat(wordsEnd) / Picture.scale, countStart.map { CGFloat($0) / Picture.scale })
  }

  // The brightest color among a comment's actions, which are its last 50 points.
  private func brightestAction(
    reactions: [[String: Any]],
    palette: PosterPalette
  ) throws -> Picture.Pixel {
    let entry = try Self.entry(reactions: reactions)
    let comment = CommentView(
      feed: FeedModel(api: NoAPI(), refresh: {}),
      comment: try #require(entry.comments.first),
      entry: entry,
      viewer: "user-cam"
    )
    var brightest = Picture.Pixel(red: 0, green: 0, blue: 0)
    try Picture(
      of:
        comment
        .background(Color(palette.ground))
        .environment(ShellModel(api: NoAPI()))
        .environment(\.conversationLook, .circle)
        .environment(\.posterPalette, palette)
        .environment(\.colorScheme, .dark),
      last: 50
    )
    .forEachPixel { _, color in
      if color.sum > brightest.sum { brightest = color }
    }
    return brightest
  }

  // Alice's comment on an episode, with a reply from Ben that has these
  // reactions.
  private static func entry(reactions: [[String: Any]]) throws -> FeedEntry {
    let file = RecordedPush.directory.appending(path: "screen/feed/posts.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    let body = try #require(response["body"] as? [String: Any])
    let entries = try #require(body["conversations"] as? [[String: Any]])
    var entry = try #require(entries.first { $0["id"] as? String == commented })
    var comments = try #require(entry["comments"] as? [[String: Any]])
    comments[0]["reactions"] = reactions
    entry["comments"] = comments
    let data = try JSONSerialization.data(withJSONObject: entry)
    let item = try ScreenrJSON.decoder().decode(FeedItem.self, from: data)
    let layout = FeedLayout(snapshot: [item], accepted: nil, viewer: "user-cam")
    return try #require(layout.entries.first)
  }

  private static let commented = "e22cb5a7-a2dd-4582-8f62-db3e31f2761b"
}

// The pixels of a view on a screen 402 points wide, or of its last points.
@MainActor
private struct Picture {
  struct Pixel {
    let red: Int
    let green: Int
    let blue: Int
    var sum: Int { red + green + blue }
  }

  static let scale: CGFloat = 2

  private let width: Int
  private let height: Int
  private let rowBytes: Int
  private let bytes: [UInt8]

  init(of view: some View, last points: CGFloat = .infinity) throws {
    let renderer = ImageRenderer(content: view.dynamicTypeSize(.large))
    renderer.proposedSize = ProposedViewSize(width: 402, height: nil)
    renderer.scale = Self.scale
    let image = try #require(renderer.uiImage)
    // Drawn anew, for a known format: blue, green, red, and an unused byte.
    let format = UIGraphicsImageRendererFormat()
    format.scale = Self.scale
    format.opaque = true
    format.preferredRange = .standard
    let size = CGSize(width: image.size.width, height: min(points, image.size.height))
    let copy = UIGraphicsImageRenderer(size: size, format: format)
      .image { _ in image.draw(at: CGPoint(x: 0, y: size.height - image.size.height)) }
    let pixels = try #require(copy.cgImage)
    #expect(pixels.bitsPerPixel == 32 && pixels.byteOrderInfo == .order32Little)
    (width, height, rowBytes) = (pixels.width, pixels.height, pixels.bytesPerRow)
    bytes = [UInt8](try #require(pixels.dataProvider?.data as Data?))
  }

  // Visits each pixel with its place from the leading edge.
  func forEachPixel(_ visit: (Int, Pixel) -> Void) {
    for y in 0..<height {
      for x in 0..<width {
        let start = y * rowBytes + x * 4
        visit(
          x,
          Pixel(
            red: Int(bytes[start + 2]),
            green: Int(bytes[start + 1]),
            blue: Int(bytes[start])
          )
        )
      }
    }
  }
}

// A comment sends nothing while it is only drawn.
private struct NoAPI: ScreenrAPI {
  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    throw APIError(kind: .notFound, message: nil, requestID: "request-1")
  }
}
