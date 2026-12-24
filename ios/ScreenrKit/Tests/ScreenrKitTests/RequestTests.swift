import Foundation
import Testing

@testable import ScreenrKit

// The request functions build the requests the server tests recorded.
struct RequestTests {
  struct Shape: Sendable, CustomTestStringConvertible {
    let fixture: String
    let method: HTTPMethod
    let endpoint: APIEndpoint
    let query: [String: String]
    let body: RequestBody?
    let invitation: String?

    init(_ fixture: String, _ request: APIRequest<some Decodable & Sendable>) {
      self.fixture = fixture
      method = request.method
      endpoint = request.endpoint
      query = request.query
      body = request.body
      invitation = request.invitation
    }

    var testDescription: String { fixture }
  }

  static let shapes: [Shape] = [
    Shape("actions/agree-terms/default", .agreeTerms),
    Shape("actions/activity-email/default", .activityEmail(enabled: false)),
    Shape(
      "actions/activity-notifications/on",
      .activityNotifications(target: "user-cam", enabled: true)
    ),
    Shape(
      "actions/activity-notifications/off",
      .activityNotifications(target: "user-ben", enabled: false)
    ),
    Shape(
      "actions/activity-notifications/not-friend",
      .activityNotifications(target: "user-fay", enabled: true)
    ),
    Shape(
      "auth/email-otp/send-verification-otp/default",
      .sendCode(email: "alice@example.test")
    ),
    Shape(
      "auth/email-otp/send-verification-otp/rate-limited",
      .sendCode(email: "alice@example.test")
    ),
    Shape(
      "auth/invitation/available",
      .invitation(token: "8FdwRYhlFy9tcqxOibjISU88FZTgsFeusFjHMbgJ1As")
    ),
    Shape(
      "auth/sign-in/email-otp/default",
      .signIn(email: "alice@example.test", code: "123456")
    ),
    Shape(
      "auth/sign-in/email-otp/invalid-code",
      .signIn(email: "alice@example.test", code: "000000")
    ),
    Shape(
      "auth/sign-in/social/google",
      .signInWithGoogle(idToken: "fixture-google-id-token", nonce: "fixture-nonce")
    ),
    Shape(
      "auth/link-social/google",
      .linkGoogle(idToken: "fixture-google-id-token", nonce: "fixture-nonce")
    ),
    Shape("auth/sign-out/default", .signOut),
    Shape("auth/sign-out/failed", .signOut),
    Shape("actions/activity/recommend", .activity(title: "movie:105", .recommended, value: true)),
    Shape(
      "actions/activity/want-to-watch",
      .activity(title: "movie:105", .wantToWatch, value: true, surface: .friendRecommendation)
    ),
    Shape(
      "actions/activity/shortcut",
      .activity(title: "movie:105", .wantToWatch, value: true, surface: .shortcut)
    ),
    Shape(
      "actions/activity/withdraw-unset",
      .activity(title: "movie:105", .recommended, value: false)
    ),
    Shape(
      "actions/comment/reply",
      .comment(
        conversation: "0601645c-005d-450f-8b22-ae05a508119d",
        body: "Adding it to my list.",
        spoiler: false,
        replyTo: "2"
      )
    ),
    Shape(
      "actions/comment/mention",
      .comment(
        conversation: "0601645c-005d-450f-8b22-ae05a508119d",
        body: "Cam Rivera, this one is for you.",
        spoiler: false,
        mentions: [Mention(start: 0, length: 10, userId: "user-cam", username: "cam")]
      )
    ),
    Shape(
      "actions/comment/title-mention",
      .comment(
        conversation: "0601645c-005d-450f-8b22-ae05a508119d",
        body: "Paper Lanterns has the same ending.",
        spoiler: false,
        mentions: [Mention(start: 0, length: 14, titleId: "movie:102")]
      )
    ),
    Shape("actions/delete-account/default", .deleteAccount),
    Shape(
      "actions/discussion-post/default",
      .discussionPost(body: "Movie night at my place on Friday?", spoiler: false)
    ),
    Shape(
      "actions/discussion-post/blocked-word",
      .discussionPost(body: "Skip the hand job scene in episode two.", spoiler: false)
    ),
    Shape("actions/display-name/default", .displayName("Alice P.")),
    Shape("actions/episodes/default", .episodes(title: "tv:201", season: 1)),
    Shape("actions/finished-date/default", .finishedDate(title: "movie:102", date: "2026-09-21")),
    Shape("actions/google-photo/default", .googlePhoto),
    Shape("actions/invite/default", .invite(limit: 3)),
    Shape("actions/mention-suggestions/default", .mentionSuggestions(conversation: nil, query: "")),
    Shape(
      "actions/mention-suggestions/narrowed",
      .mentionSuggestions(conversation: nil, query: "c")
    ),
    Shape(
      "actions/mention-suggestions/reply",
      .mentionSuggestions(conversation: "0601645c-005d-450f-8b22-ae05a508119d", query: "")
    ),
    Shape("actions/notification/mention", .notification(id: "28")),
    Shape("actions/notification/recommendation", .notification(id: "28")),
    Shape("actions/notification/pick", .notification(id: "28")),
    Shape("actions/notification/comment", .notification(id: "19")),
    Shape("actions/notifications/default", .notifications()),
    Shape("actions/notifications/unread", .notifications(filter: .unread)),
    Shape("actions/notifications/next-page", .notifications(before: "28", through: "57")),
    Shape("actions/photo/upload", .uploadPhoto(jpeg: Data(count: 4000))),
    Shape(
      "actions/pick/not-friend",
      .pick(title: "movie:101", target: "user-fay", .save)
    ),
    Shape("actions/pick/remove", .pick(title: "movie:101", target: "user-ben", .remove)),
    Shape("actions/pick/save", .pick(title: "movie:101", target: "user-ben", .save)),
    Shape(
      "actions/pick/watched",
      .pick(title: "movie:101", target: "user-ben", .watched(finishedOn: "2026-10-13"))
    ),
    Shape("actions/profile/default", .profile(name: "Alice Park", username: "alicep")),
    Shape(
      "actions/profile/blocked-word",
      .profile(name: "Alice Park", username: "alice_gangbang")
    ),
    Shape(
      "actions/push-device/register",
      .registerPushDevice(
        token: "5ce7e1d2a0b94c3f8e6d7a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556",
        environment: .sandbox,
        topic: "com.artisanalsoftware.Screenr.dev",
        build: 42
      )
    ),
    Shape(
      "actions/push-device/remove",
      .removePushDevice(token: "5ce7e1d2a0b94c3f8e6d7a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556")
    ),
    Shape("actions/push-settings/default", .pushSettings(comment: false)),
    Shape("actions/push-settings/mention", .pushSettings(mention: false)),
    Shape("actions/push-settings/recommendation", .pushSettings(recommendation: false)),
    Shape("actions/push-settings/pick", .pushSettings(pick: false)),
    Shape("actions/push-settings/failed", .pushSettings(comment: false)),
    Shape(
      "actions/reaction/default",
      .reaction(item: "872a205a-bab2-48f8-8c27-b737397eb469", reply: "8", kind: .care)
    ),
    Shape("actions/read-notification/default", .readNotification(id: "19")),
    Shape("actions/read-notification/recommendation", .readNotification(id: "28")),
    Shape("actions/read-notification/pick", .readNotification(id: "28")),
    Shape("actions/read-notifications/default", .readNotifications(through: "27")),
    Shape("actions/dismiss-recommendation/default", .dismissRecommendation(id: "1")),
    Shape("actions/open-recommendations/default", .openRecommendations(through: "1")),
    Shape(
      "actions/recommendation-note/default",
      .recommendationNote(id: "1", note: "Saving this for the holidays.")
    ),
    Shape("actions/recommendation-note/remove", .recommendationNote(id: "1", note: nil)),
    Shape("actions/relationship/request", .relationship(target: "user-erin", .request)),
    Shape("actions/remove-comment/default", .removeComment(id: "4")),
    Shape("actions/remove-photo/default", .removePhoto),
    Shape("actions/remove-review/default", .removeReview(title: "movie:102")),
    Shape(
      "actions/report/not-reportable",
      .report(.entry("0601645c-005d-450f-8b22-ae05a508119d"), reason: .other)
    ),
    Shape(
      "actions/report/own",
      .report(.entry("872a205a-bab2-48f8-8c27-b737397eb469"), reason: .spam)
    ),
    Shape("actions/report/profile", .report(.profile("user-erin"), reason: .sexual)),
    Shape(
      "actions/report/reply",
      .report(
        .reply(entry: "872a205a-bab2-48f8-8c27-b737397eb469", comment: "8"),
        reason: .spam,
        note: "He posts this link everywhere."
      )
    ),
    Shape(
      "actions/report/review",
      .report(.entry("f0a222c0-d2f9-45e6-8f45-53413b726eed"), reason: .harassment)
    ),
    Shape(
      "actions/respond-friend-request/accept",
      .respondToFriendRequest(notification: "14", .accept)
    ),
    Shape(
      "actions/review/default",
      .review(
        title: "movie:101",
        rating: 5,
        body: "The ending on the ice is perfect.",
        spoiler: true
      )
    ),
    Shape(
      "actions/revoke-invite/default",
      .revokeInvite(id: "a93ecb20-a553-4bee-8e54-0c690ca36d03")
    ),
    Shape(
      "actions/resolve-title/imdb",
      .resolveTitle(url: "https://www.imdb.com/title/tt0000101/?ref_=ext_shr_lnk", text: "")
    ),
    Shape(
      "actions/resolve-title/search",
      .resolveTitle(url: "https://www.netflix.com/title/80000001", text: "Netflix")
    ),
    Shape(
      "actions/resolve-title/tmdb",
      .resolveTitle(url: "https://www.themoviedb.org/tv/201-harbor-lights", text: "")
    ),
    Shape("actions/search/results", .search("night")),
    Shape("actions/seasons/default", .seasons(title: "tv:201")),
    Shape("actions/setup/complete", .setup(name: "Pat Morgan", username: "pat")),
    Shape("actions/setup-details/default", .setupDetails()),
    Shape(
      "actions/setup-details/with-invitation",
      .setupDetails(invitation: "8FdwRYhlFy9tcqxOibjISU88FZTgsFeusFjHMbgJ1As")
    ),
    Shape(
      "actions/setup/with-invitation",
      .setup(
        name: "Pat Morgan",
        username: "pat",
        invitation: "8FdwRYhlFy9tcqxOibjISU88FZTgsFeusFjHMbgJ1As"
      )
    ),
    Shape(
      "actions/streaming-services/default",
      .streamingServices(["service:netflix", "service:hbo-max"])
    ),
    Shape("actions/streaming-services/without-free", .countFreeServices(false)),
    Shape(
      "actions/title-comment/episode",
      .titleComment(
        title: "tv:201",
        body: "That keeper twist!",
        spoiler: true,
        season: 2,
        episode: 2
      )
    ),
    Shape("actions/title-mention-suggestions/default", .titleMentionSuggestions(query: "")),
    Shape("actions/title-mention-suggestions/narrowed", .titleMentionSuggestions(query: "ha")),
    Shape("actions/title-mention-suggestions/none", .titleMentionSuggestions(query: "zz")),
    Shape(
      "actions/top-ten/add-replacing",
      .topTen(title: "movie:105", .add(replacing: "movie:102"))
    ),
    Shape("actions/top-ten/add", .topTen(title: "movie:105", .add())),
    Shape("actions/top-ten/move", .topTen(title: "tv:201", .move(rank: 1))),
    Shape("actions/top-ten/remove", .topTen(title: "movie:102", .remove)),
    Shape("actions/watch-status/clear", .watchStatus(title: "tv:202", nil)),
    Shape(
      "actions/watch-status/finished",
      .watchStatus(title: "tv:202", .finished, finishedOn: "2026-10-01")
    ),
    Shape("actions/watch-status/watching", .watchStatus(title: "movie:103", .watching)),
    Shape(
      "actions/watch-status/not-interested",
      .watchStatus(title: "movie:105", .notInterested)
    ),
    Shape("screen/feed/default", .screen(path: "/")),
    Shape(
      "screen/title/linked-reply",
      .screen(path: "/titles/tv/201?item=e22cb5a7-a2dd-4582-8f62-db3e31f2761b&reply=5")
    ),
    Shape("screen/watch-together/default", .screen(path: "/watch-together?with=ben")),
    Shape("screen/search/finished-hidden", .screen(path: "/search?type=movie&finished=hidden")),
    Shape("screen/search/finished-shown", .screen(path: "/search?type=movie")),
  ]

  @Test(arguments: shapes)
  func buildsTheRecordedRequest(_ shape: Shape) throws {
    let data = try Data(contentsOf: TestFixtures.directory.appending(path: "\(shape.fixture).json"))
    let recorded = try Fixture(name: shape.fixture, data: data).request

    #expect(shape.method == recorded.method)
    let auth = shape.fixture.hasPrefix("auth/")
    #expect(shape.endpoint == (auth ? .auth(recorded.action) : .action(recorded.action)))
    switch shape.body {
    case .json(let body): #expect(body == recorded.body)
    case .upload(let data, let contentType):
      #expect(data.count == recorded.upload?.bytes)
      #expect(contentType == recorded.upload?.contentType)
    case nil: #expect(shape.query == recorded.query)
    }
    #expect(shape.invitation == recorded.headers?["Screenr-Invitation"])
  }

  // Clear date sends a null date, and a review with only text a null
  // rating, as the web's do.
  @Test func sendsNullForAClearedDateAndAMissingRating() {
    #expect(
      APIRequest.finishedDate(title: "movie:102", date: nil).body
        == .json(["title": "movie:102", "date": .null])
    )
    #expect(
      APIRequest.review(title: "movie:101", rating: nil, body: "Loved it.", spoiler: false).body
        == .json([
          "title": "movie:101", "rating": .null, "body": "Loved it.", "spoiler": false,
        ])
    )
  }

  // A screen read names its path's route pattern, as RoutePattern reduces it.
  @Test(arguments: [
    ("/", "/"),
    ("/?item=1&reply=2", "/"),
    ("/search?q=night", "/search"),
    ("/people", "/people"),
    ("/people/ben", "/people/:username"),
    ("/people/ben/want-to-watch?mode=theaters", "/people/:username/want-to-watch"),
    ("/titles/tv/201?item=1", "/titles/:kind/:id"),
    ("/conversations/abc?reply=3", "/conversations/:id"),
    ("/watch-together?with=ben", "/watch-together"),
    ("/nothing/here", "/:segment/:segment"),
  ])
  func reducesScreenPathsToRoutePatterns(path: String, pattern: String) {
    #expect(APIRequest.screen(path: path).route == "/api/screenr/screen?path=\(pattern)")
  }
}
