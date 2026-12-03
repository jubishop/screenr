import Foundation
import Testing

@testable import ScreenrKit

// The terms agreement's model, against the real client and canned replies.
@MainActor
struct TermsAgreementModelTests {
  @MainActor
  private final class Agreements {
    var count = 0
  }

  private func model(_ test: TestClient, agreements: Agreements = Agreements())
    -> TermsAgreementModel
  {
    TermsAgreementModel(api: test.client) { agreements.count += 1 }
  }

  @Test func waitsForTheCheckbox() async throws {
    let test = try TestClient(token: "session", replies: [])
    let agreements = Agreements()
    let model = model(test, agreements: agreements)

    #expect(!model.canContinue)
    await model.agree()

    #expect(test.transport.requests.isEmpty)
    #expect(agreements.count == 0)
    model.agreed = true
    #expect(model.canContinue)
  }

  @Test func agreesAndGoesOn() async throws {
    let test = try TestClient(
      token: "session",
      replies: [.response(status: 200, body: try TestFixtures.body("actions/agree-terms/default"))]
    )
    let agreements = Agreements()
    let model = model(test, agreements: agreements)
    model.agreed = true

    await model.agree()

    let request = try #require(test.transport.requests.first)
    #expect(request.httpMethod == "POST")
    #expect(request.url?.path() == "/api/screenr/agree-terms")
    #expect(try request.json == [:])
    #expect(agreements.count == 1)
    #expect(model.failure == nil)
    #expect(model.activity == .idle)
  }

  @Test func showsWhyTheAgreementFailed() async throws {
    let test = try TestClient(
      token: "session",
      replies: [.failure(URLError(.notConnectedToInternet))]
    )
    let agreements = Agreements()
    let model = model(test, agreements: agreements)
    model.agreed = true

    await model.agree()

    #expect(model.failure == "You’re offline. Check your connection and try again.")
    #expect(agreements.count == 0)
    #expect(model.canContinue)
  }

  @Test func linksToThePublicTermsAndPrivacyPolicy() {
    #expect(TermsAgreementModel.termsURL.absoluteString == "https://screenr.club/terms")
    #expect(TermsAgreementModel.privacyURL.absoluteString == "https://screenr.club/privacy")
  }
}
