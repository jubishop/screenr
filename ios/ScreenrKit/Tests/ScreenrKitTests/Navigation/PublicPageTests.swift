import Foundation
import Testing

@testable import ScreenrKit

struct PublicPageTests {
  @Test func listsAllFourPublicPagesWithTheirSiteURLs() {
    #expect(PublicPage.allCases == [.privacy, .terms, .support, .credits])
    #expect(PublicPage.privacy.title == "Privacy policy")
    #expect(PublicPage.privacy.url.absoluteString == "https://screenr.club/privacy")
    #expect(PublicPage.terms.title == "Terms of Use")
    #expect(PublicPage.terms.url.absoluteString == "https://screenr.club/terms")
    #expect(PublicPage.support.title == "Support")
    #expect(PublicPage.support.url.absoluteString == "https://screenr.club/support")
    #expect(PublicPage.credits.title == "Catalog credits")
    #expect(PublicPage.credits.url.absoluteString == "https://screenr.club/credits")
  }
}
