import Foundation
import Sentry
import Testing

@testable import ScreenrKit

// Screenr's own rules. SentryPrivacyComparisonTests sends data through these and AppTelemetry's.
struct SentryPrivacyTests {
  @Test func reducesTheRequestToItsRoute() {
    let event = Event(level: .error)
    let request = SentryRequest()
    request.url = "https://screenr.club/people/alice?tab=top"
    request.method = "GET"
    event.request = request

    let scrubbed = SentryPrivacy.scrub(event)?.request

    #expect(scrubbed?.url == "https://screenr.club/people/:username")
    #expect(scrubbed?.method == "GET")
  }

  @Test func describesACapturedErrorByItsTypeAndCodeAlone() throws {
    let event = Event(level: .error)
    let exception = Exception(value: "noResults(query: \"dune\") (Code: 2)", type: "Search.Failure")
    let mechanism = Mechanism(type: "NSError")
    mechanism.desc = "noResults(query: \"dune\")"
    mechanism.data = ["NSErrorFailingURLStringKey": "https://screenr.club/search?q=dune"]
    mechanism.meta = MechanismContext()
    mechanism.meta?.error = SentryNSError(domain: "Search.Failure", code: 2)
    exception.mechanism = mechanism
    event.exceptions = [exception]
    event.context = [
      "user info": ["NSErrorFailingURLStringKey": "https://screenr.club/search?q=dune"]
    ]
    event.message = SentryMessage(formatted: "Search for dune failed")

    let scrubbed = try #require(SentryPrivacy.scrub(event))

    let scrubbedException = scrubbed.exceptions?.first
    #expect(scrubbedException?.type == "Search.Failure")
    #expect(scrubbedException?.value == "Code: 2")
    #expect(scrubbedException?.mechanism?.desc == nil)
    #expect(scrubbedException?.mechanism?.data == nil)
    #expect(scrubbedException?.mechanism?.meta?.error?.code == 2)
    #expect(scrubbed.context?["user info"] == nil)
    #expect(scrubbed.message == nil)
  }

  @Test func keepsWhatTheSystemSaysOfAHangWithItsURLsReduced() throws {
    let event = Event(level: .fatal)
    let exception = Exception(
      value: "Could not load https://screenr.club/people/alice?tab=top",
      type: "Fatal App Hang Fully Blocked"
    )
    exception.mechanism = Mechanism(type: "AppHang")
    event.exceptions = [exception]

    let scrubbed = try #require(SentryPrivacy.scrub(event))

    #expect(
      scrubbed.exceptions?.first?.value == "Could not load https://screenr.club/people/:username"
    )
  }

  @Test func keepsBreadcrumbDataThatHoldsNoContent() {
    let breadcrumb = makeBreadcrumb(
      "touch",
      [
        "view": "<UIButton: 0x1; frame = (0 0; 10 10)> Alice Smith",
        "title": "Alice Smith",
        "accessibilityIdentifier": "friend-alice",
        "tag": 3,
        "screen": "ProfileViewController",
        "state": "foreground",
      ]
    )
    breadcrumb.message = "buttonPressed:"

    let scrubbed = SentryPrivacy.scrub(breadcrumb)

    #expect(scrubbed?.message == "buttonPressed:")
    #expect(Set(scrubbed?.data?.keys.map { $0 } ?? []) == ["screen", "state"])
  }

  @Test func reducesBreadcrumbURLsToRoutes() {
    let breadcrumb = makeBreadcrumb(
      "http",
      [
        "url": "https://screenr.club/search?q=dune",
        "to": "/people/alice",
        "from": "/titles/movie/438631?item=9",
        "http.query": "q=dune",
        "http.fragment": "top",
        "method": "GET",
        "status_code": 200,
        "request_id": "3f2a9c",
      ]
    )
    breadcrumb.message = "Loaded https://screenr.club/people/alice?tab=top"

    let scrubbed = SentryPrivacy.scrub(breadcrumb)

    #expect(scrubbed?.message == "Loaded https://screenr.club/people/:username")
    let data = scrubbed?.data ?? [:]
    #expect(data["url"] as? String == "https://screenr.club/search")
    #expect(data["to"] as? String == "/people/:username")
    #expect(data["from"] as? String == "/titles/:kind/:id")
    #expect(data["method"] as? String == "GET")
    #expect(data["status_code"] as? Int == 200)
    #expect(data["request_id"] as? String == "3f2a9c")
    #expect(data["http.query"] == nil)
    #expect(data["http.fragment"] == nil)
  }
}
