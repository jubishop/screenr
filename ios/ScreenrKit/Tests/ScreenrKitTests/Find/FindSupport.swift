import Foundation
import Synchronization

@testable import ScreenrKit

// An API for Find a title that answers each search by its text and each other
// action by its name, and records what it was sent.
final class FindAPI: ScreenrAPI {
  enum Reply: Sendable {
    // A response body, such as a fixture's.
    case body(Data)
    case failure(APIError.Kind)
    // Waits until the request is cancelled.
    case hang
    // Answers once the gate opens, even after the request is cancelled.
    case late(Data, Gate)
  }

  struct Sent: Hashable, Sendable {
    let action: String
    let query: [String: String]
    let body: RequestBody?
  }

  private struct State {
    var sent: [Sent] = []
    var watchers = Waiters<Int>()
  }

  private let replies: [String: Reply]
  private let state = Mutex(State())

  // Replies keyed by search text, or by action name for other actions.
  init(_ replies: [String: Reply]) {
    self.replies = replies
  }

  var sent: [Sent] { state.withLock { $0.sent } }

  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    let action = request.endpoint.path.replacing("/api/screenr/", with: "")
    let (requestID, woken) = state.withLock { state in
      state.sent.append(Sent(action: action, query: request.query, body: request.body))
      let count = state.sent.count
      return ("request-\(count)", state.watchers.wake { $0 <= count })
    }
    for watcher in woken { watcher.resume() }
    let key = action == "search" ? request.query["q"] ?? "" : action
    switch replies[key] {
    case .body(let data):
      return try decode(data, requestID: requestID)
    case .failure(let kind):
      throw APIError(kind: kind, requestID: requestID)
    case .late(let data, let gate):
      await gate.wait()
      return try decode(data, requestID: requestID)
    case .hang, nil:
      let stream = AsyncStream<Never> { _ in }
      for await _ in stream {}
      throw APIError(kind: .cancelled, requestID: requestID)
    }
  }

  private func decode<Response: Decodable>(
    _ data: Data,
    requestID: String
  ) throws(APIError) -> Response {
    do {
      return try ScreenrJSON.decoder().decode(Response.self, from: data)
    } catch {
      throw APIError(kind: .invalidResponse, requestID: requestID)
    }
  }

  // Waits until the API has received `count` requests, throwing if the waiting
  // task is cancelled.
  func waitForRequests(_ count: Int) async throws {
    try await state.wait(in: \.watchers, for: count) { $0.sent.count >= count }
  }
}

// Holds a reply back until a test opens it.
final class Gate: Sendable {
  private let state = Mutex<(open: Bool, waiters: [CheckedContinuation<Void, Never>])>(
    (false, [])
  )

  func wait() async {
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      let waiting = state.withLock { state in
        guard !state.open else { return false }
        state.waiters.append(continuation)
        return true
      }
      if !waiting { continuation.resume() }
    }
  }

  func open() {
    let waiters = state.withLock { state in
      state.open = true
      defer { state.waiters = [] }
      return state.waiters
    }
    for waiter in waiters { waiter.resume() }
  }
}

// Find a title's data, from fixtures or written out for states the fixtures
// do not show.
enum FindData {
  static func page(_ fixture: String) throws -> SearchScreen {
    try ScreenrJSON.decoder().decode(SearchScreen.self, from: try TestFixtures.body(fixture))
  }

  static func results() throws -> [ViewingTitle] {
    try ScreenrJSON.decoder()
      .decode(
        [ViewingTitle].self,
        from: try TestFixtures.body("actions/search/results")
      )
  }

  static func decode<Value: Decodable>(_ json: JSONValue) throws -> Value {
    try ScreenrJSON.decoder().decode(Value.self, from: try JSONEncoder().encode(json))
  }

  // Viewing options with these sections, keyed `subs` or `free`, of service
  // IDs named after themselves.
  static func viewing(_ status: String = "ok", _ sections: [String: [String]] = [:]) -> JSONValue {
    .object([
      "status": .string(status),
      "checked_at": "2026-10-13T12:00:00.000Z",
      "sections": .array(
        sections.keys.sorted()
          .map { key in
            .object([
              "key": .string(key),
              "label": .string(key),
              "services": .array(
                (sections[key] ?? [])
                  .map { id in
                    ["id": .string(id), "name": .string(id), "logo_path": .null]
                  }
              ),
            ])
          }
      ),
    ])
  }

  static func title(_ id: String, _ name: String, fields: [String: JSONValue]) -> JSONValue {
    let kind = id.hasPrefix("tv:") ? "tv" : "movie"
    var object: [String: JSONValue] = [
      "id": .string(id), "kind": .string(kind), "name": .string(name), "overview": "",
      "poster_path": .null, "release_date": "2024-01-02", "viewing": viewing(),
    ]
    object.merge(fields) { _, field in field }
    return .object(object)
  }

  static func recommendation(
    _ id: String,
    _ name: String,
    status: String? = nil,
    recommended: Bool = false,
    viewing: JSONValue = viewing(),
    access: String = "available",
    by friends: [(String, Int?)] = [("Ben Ortiz", nil)]
  ) -> JSONValue {
    title(
      id,
      name,
      fields: [
        "viewer_status": .nullable(status),
        "viewer_recommended": .bool(recommended),
        "viewing": viewing,
        "access": .string(access),
        "matchingServiceIds": [],
        "recommended_by": .array(
          friends.map { friend in
            [
              "username": .string(friend.0.lowercased()), "display_name": .string(friend.0),
              "rank": rank(friend.1),
            ]
          }
        ),
      ]
    )
  }

  private static func rank(_ rank: Int?) -> JSONValue {
    guard let rank else { return .null }
    return .integer(rank)
  }

  // For you as a read brings it, by default before any recommendation.
  static func forYou(
    waiting: [JSONValue] = [],
    pastCount: Int = 0,
    past: [JSONValue] = []
  ) -> JSONValue {
    [
      "waiting": .array(waiting), "pastCount": .integer(pastCount), "past": .array(past),
      "setupPrompt": "Recommend me something.",
    ]
  }

  // A recommendation of a movie whose number is its own ID.
  static func waiting(
    _ id: String,
    kind: String = "movie",
    access: String = "available",
    note: String? = nil,
    isNew: Bool = false,
    status: String? = nil,
    recommended: Bool = false,
    rank: Int? = nil,
    review: JSONValue = .null
  ) -> JSONValue {
    [
      "id": .string(id),
      "title": title("\(kind):\(id)", "Title \(id)", fields: ["access": .string(access)]),
      "reason": .null, "note": .nullable(note), "createdAt": "2026-10-13T12:00:00.000Z",
      "isNew": .bool(isNew), "viewerStatus": .nullable(status), "viewerFinishedOn": .null,
      "viewerRecommended": .bool(recommended), "viewerTopTenRank": Self.rank(rank),
      "viewerReview": review,
    ]
  }

  static func past(
    _ id: String,
    note: String? = nil,
    recommended: Bool = false,
    rank: Int? = nil,
    review: JSONValue = .null
  ) -> JSONValue {
    [
      "id": .string(id), "title": title("movie:\(id)", "Title \(id)", fields: [:]),
      "reason": .null, "note": .nullable(note), "state": "dismissed",
      "endedAt": "2026-10-13T12:00:00.000Z", "viewerStatus": .null,
      "viewerRecommended": .bool(recommended), "viewerTopTenRank": Self.rank(rank),
      "viewerReview": review,
    ]
  }

  // The member's saved review of a recommendation's title.
  static func review(_ body: String, rating: Int? = nil, spoiler: Bool = false) -> JSONValue {
    [
      "rating": Self.rank(rating), "body": .string(body), "spoiler": .bool(spoiler),
      "mentions": [],
    ]
  }

  // A page as a read returns it, with `finishedRecommendations` only when the
  // read hid finished titles.
  static func page(
    suggestions: [JSONValue] = [],
    recommendations: [JSONValue] = [],
    serviceIds: [String] = [],
    finishedRecommendations: Int? = nil,
    forYou: JSONValue = forYou()
  ) throws -> SearchScreen {
    var page: [String: JSONValue] = [
      "suggestions": .array(suggestions),
      "recommendations": .array(recommendations),
      "serviceIds": .array(serviceIds.map { .string($0) }),
      "forYou": forYou,
    ]
    if let finishedRecommendations {
      page["finishedRecommendations"] = .integer(finishedRecommendations)
    }
    return try decode(.object(page))
  }
}
