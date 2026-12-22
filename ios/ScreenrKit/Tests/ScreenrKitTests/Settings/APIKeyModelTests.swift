import Foundation
import Testing

@testable import ScreenrKit

// The API key in Settings: making a key, first confirming it's the member
// with a new sign-in when the server asks, and revoking, against the
// server's fixtures and canned replies.
@MainActor
@Suite(.timeLimit(.hang))
struct APIKeyModelTests {
  static let alice = MemberConfirmation(
    userId: "user-alice",
    email: "alice@example.test",
    methods: [.google, .emailCode]
  )

  private static func fixture(_ name: String, status: Int = 200) throws
    -> RecordingTransport.Reply
  {
    .response(status: status, body: try TestFixtures.body(name))
  }

  private func newKey(_ test: TestClient, onMake: @escaping @MainActor () async -> Void = {})
    -> NewAPIKeyModel
  {
    NewAPIKeyModel(
      api: test.client,
      member: Self.alice,
      providers: IdentityProviders(
        authorization: .system,
        google: GoogleSignIn(
          clientID: GoogleSignInTests.clientID,
          transport: RecordingTransport([])
        )
      ),
      onMake: onMake
    )
  }

  @Test func linksToTheAPIDocumentationOnTheSite() {
    #expect(APIKeyModel.documentation.absoluteString == "https://screenr.club/docs/api")
    #expect(
      APIKeyModel.recommendationsGuide.absoluteString
        == "https://screenr.club/docs/recommendations"
    )
  }

  @Test func readsTheKeyFromTheAccountScreen() throws {
    let withKey = try account("screen/account/api-key")
    let key = try #require(withKey.apiKey)
    #expect(key.start == "screenr_Fx2kQa")
    #expect(key.lastUsedAt != nil)
    #expect(try account("screen/account/default").apiKey == nil)
  }

  @Test func makesAKeyFromARecentSignIn() async throws {
    let test = try TestClient(
      token: "signed-token",
      replies: [try Self.fixture("actions/api-key/default")]
    )
    var reads = 0
    let model = newKey(test) { reads += 1 }
    #expect(model.step == .making)

    await model.make()

    #expect(model.step == .made(key: "screenr_ZzsUGyZKe6ltnpUGC_U8L1JzyGj3hxopL_jbbJStMHw"))
    #expect(model.failure == nil)
    #expect(reads == 1)
    let request = try #require(test.transport.requests.first)
    #expect(request.url?.path() == "/api/screenr/api-key")
    #expect(try request.json == [:])
    // A key already made stays, so the sheet's task never makes another.
    await model.make()
    #expect(test.transport.requests.count == 1)
  }

  // An older session signs in again, and the key follows without another
  // tap, sent with the new session.
  @Test func signsInAgainWhenTheServerAsksThenMakesTheKey() async throws {
    let test = try TestClient(
      token: "earlier-token",
      replies: [
        try Self.fixture("actions/api-key/sign-in-again", status: 403),
        try .json(200, ["success": true]),
        try .json(
          200,
          ["token": "unsigned", "user": ["id": "user-alice"]],
          headers: ["set-auth-token": "fresh-token"]
        ),
        try .json(200, ["success": true]),
        try Self.fixture("actions/api-key/default"),
      ]
    )
    let model = newKey(test)

    await model.make()
    // The sheet itself asks for the first sign-in.
    #expect(model.step == .verify)
    #expect(model.failure == nil)
    #expect(model.signIn.fixedEmail == "alice@example.test")

    await model.signIn.sendCode()
    model.signIn.enterCode("123456")
    await model.signIn.checkCode()
    await model.afterSignIn?.value

    #expect(model.step == .made(key: "screenr_ZzsUGyZKe6ltnpUGC_U8L1JzyGj3hxopL_jbbJStMHw"))
    #expect(test.transport.requests.last?.url?.path() == "/api/screenr/api-key")
    #expect(
      test.header("Authorization", request: test.transport.requests.count - 1)
        == "Bearer fresh-token"
    )
  }

  // A sign-in the server still finds too old, as when the device's clock
  // runs ahead, keeps the sign-in with the server's reason.
  @Test func explainsARefusalAfterTheNewSignIn() async throws {
    let test = try TestClient(
      token: "earlier-token",
      replies: [
        try Self.fixture("actions/api-key/sign-in-again", status: 403),
        try .json(200, ["success": true]),
        try .json(
          200,
          ["token": "unsigned", "user": ["id": "user-alice"]],
          headers: ["set-auth-token": "fresh-token"]
        ),
        try .json(200, ["success": true]),
        try Self.fixture("actions/api-key/sign-in-again", status: 403),
      ]
    )
    let model = newKey(test)

    await model.make()
    await model.signIn.sendCode()
    model.signIn.enterCode("123456")
    await model.signIn.checkCode()
    await model.afterSignIn?.value

    #expect(model.step == .verify)
    #expect(
      model.failure == "To make an API key, confirm it’s you again with a new sign-in."
    )
  }

  @Test func explainsAKeyThatWasNotMadeAndTriesAgain() async throws {
    let test = try TestClient(
      token: "signed-token",
      replies: [
        try .json(503, ["error": "Screenr is busy. Please try again."]),
        try Self.fixture("actions/api-key/default"),
      ]
    )
    let model = newKey(test)

    await model.make()
    #expect(model.step == .failed)
    #expect(model.failure == "Screenr is busy. Please try again.")

    await model.make()
    #expect(model.step == .made(key: "screenr_ZzsUGyZKe6ltnpUGC_U8L1JzyGj3hxopL_jbbJStMHw"))
    #expect(model.failure == nil)
  }

  @Test func revokesTheKeyAndReadsTheScreenAgain() async throws {
    let test = try TestClient(
      token: "signed-token",
      replies: [try Self.fixture("actions/revoke-api-key/default")]
    )
    var reads = 0
    let model = APIKeyModel(api: test.client) { reads += 1 }

    await model.revoke()

    #expect(!model.revoking)
    #expect(model.failure == nil)
    #expect(reads == 1)
    #expect(test.transport.requests.first?.url?.path() == "/api/screenr/revoke-api-key")
  }

  @Test func explainsARevocationThatFailed() async throws {
    let test = try TestClient(token: "signed-token", replies: [try .json(500, [:])])
    var reads = 0
    let model = APIKeyModel(api: test.client) { reads += 1 }

    await model.revoke()

    #expect(model.failure == "Screenr is having trouble right now. Try again soon.")
    #expect(reads == 0)
  }

  private func account(_ name: String) throws -> AccountScreen {
    let screen = try ScreenrJSON.decoder().decode(Screen.self, from: try TestFixtures.body(name))
    guard case .account(let page) = screen.content else {
      throw FixtureError("\(name) is not an account screen")
    }
    return page
  }
}
