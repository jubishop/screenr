import Foundation
import Sentry
import Testing

@testable import ScreenrKit

// Compares what Screenr sends through AppTelemetry with what it sent before, when Telemetry set
// Sentry's callbacks itself. Each test plants private values wherever Sentry could pick them up,
// then sends the same data both ways: every value the previous rules removed must stay removed.
extension TelemetryTests {
  @MainActor struct SentryPrivacyComparisonTests {
    // What each way sent.
    private struct Sent {
      let previous: String
      let current: String

      func expectNeitherSends(_ values: [String]) {
        for value in values {
          #expect(!previous.contains(value), "The previous rules sent \(value).")
          #expect(!current.contains(value), "Screenr now sends \(value).")
        }
      }

      func expectBothSend(_ values: [String]) {
        for value in values {
          #expect(previous.contains(value), "The previous rules removed \(value).")
          #expect(current.contains(value), "Screenr no longer sends \(value).")
        }
      }
    }

    // Runs send with Sentry started each way, and returns the text of the items of that type.
    private func send(_ type: String, _ send: () -> Void) async throws -> Sent {
      func text(_ start: (SentryEnvelopeCapture) -> Void) async throws -> String {
        let capture = SentryEnvelopeCapture()
        defer { capture.close() }
        start(capture)
        send()
        return try await capture.items(ofType: type, count: 1).map(\.text).joined(separator: "\n")
          .replacing("\\/", with: "/")
      }
      return Sent(
        previous: try await text { SentrySDK.start(options: Self.previousOptions($0)) },
        current: try await text { capture in
          let telemetry = Telemetry(
            variant: .release,
            version: "1.0",
            build: "7",
            gitCommit: "0123abc",
            router: LogRouter(),
            sessionRoll: 0,
            configure: capture.configure
          )
          telemetry.startSentry()
        }
      )
    }

    private static func previousOptions(_ capture: SentryEnvelopeCapture) -> Options {
      let options = Options()
      options.releaseName = "com.artisanalsoftware.Screenr@1.0+7"
      options.environment = "production"
      options.sendDefaultPii = false
      options.enableNetworkTracking = false
      options.enableNetworkBreadcrumbs = false
      options.enableCaptureFailedRequests = false
      options.enableLogs = true
      options.enableMetrics = false
      options.tracesSampler = { _ in 1 }
      options.initialScope = { scope in
        scope.setUser(User())
        return scope
      }
      options.beforeSend = { PreviousSentryPrivacy.scrub($0) }
      options.beforeBreadcrumb = PreviousSentryPrivacy.scrub
      options.beforeSendSpan = PreviousSentryPrivacy.scrub
      options.beforeSendLog = PreviousSentryPrivacy.scrub
      capture.configure(options)
      return options
    }

    // A member's profile and a search, as an absolute URL, one of the app's own scheme, and a path.
    private static let profile = "https://screenr.club/people/alice-path?tab=alice-query#alice-hash"
    private static let appLink = "screenr://open/people/alice-link"
    private static let search = "/search?q=dune-query"
    // Longer than any number Sentry adds, such as a timestamp, an address, or a size, whose digits
    // could otherwise hold it. The largest 64-bit integer has 20.
    private static let titleID = "438631438631438631438631"
    private static let title = "/titles/movie/\(titleID)?item=dune-item"
    private static let urlValues = [
      "alice-path", "alice-query", "alice-hash", "alice-link", "dune-query", titleID, "dune-item",
    ]

    // A breadcrumb with private values in its message and data, and fields that name nothing.
    private static func breadcrumb() -> Breadcrumb {
      let breadcrumb = makeBreadcrumb(
        "http",
        [
          "url": profile, "to": title, "from": search, "http.query": "crumb-query",
          "http.fragment": "crumb-fragment", "http.url": "crumb-url", "title": "crumb-title",
          "view": "<UIButton: 0x1> crumb-view", "accessibilityIdentifier": "crumb-identifier",
          "arguments": ["crumb-argument"], "screen": "kept-screen", "state": "kept-state",
        ]
      )
      breadcrumb.message = "Loaded \(profile) and \(appLink), then \(search)"
      return breadcrumb
    }

    private static let breadcrumbValues =
      urlValues + [
        "crumb-query", "crumb-fragment", "crumb-url", "crumb-title", "crumb-view",
        "crumb-identifier", "crumb-argument",
      ]

    private static func user() -> User {
      let user = User(userId: "kept-user")
      user.email = "user-email@example.com"
      user.username = "user-username"
      user.name = "user-name"
      user.ipAddress = "203.0.113.7"
      user.geo = Geo()
      user.geo?.city = "user-city"
      user.data = ["nickname": "user-nickname"]
      return user
    }

    private static let userValues = [
      "user-email", "user-username", "user-name", "203.0.113.7", "user-city", "user-nickname",
    ]

    @Test func removesTheSameValuesFromAnEvent() async throws {
      let sent = try await send("event") {
        SentrySDK.configureScope { scope in
          scope.setUser(Self.user())
          // The scope's own breadcrumbs skip beforeBreadcrumb.
          scope.addBreadcrumb(Self.breadcrumb())
        }
        SentrySDK.addBreadcrumb(Self.breadcrumb())
        let event = Event(level: .error)
        event.message = SentryMessage(formatted: "event-message")
        event.serverName = "event-server"
        event.context = [
          "device": ["name": "device-name", "model": "kept-model"],
          "user info": ["NSErrorFailingURLStringKey": Self.profile, "reason": "info-reason"],
        ]
        let request = SentryRequest()
        request.url = Self.profile
        request.queryString = "request-query"
        request.fragment = "request-fragment"
        request.cookies = "request-cookie"
        request.headers = ["Authorization": "request-token"]
        request.method = "PATCH"
        event.request = request
        let captured = Exception(value: "captured-value \(Self.profile)", type: "Kept.Failure")
        let mechanism = Mechanism(type: "NSError")
        mechanism.desc = "captured-description"
        mechanism.data = ["NSLocalizedDescription": "captured-data", "url": Self.profile]
        mechanism.meta = MechanismContext()
        mechanism.meta?.error = SentryNSError(domain: "Kept.Failure", code: 4242)
        captured.mechanism = mechanism
        let hang = Exception(
          value: "kept-reason \(Self.profile) \(Self.appLink) \(Self.search) \(Self.title)",
          type: "Fatal App Hang Fully Blocked"
        )
        hang.mechanism = Mechanism(type: "AppHang")
        event.exceptions = [captured, hang]
        SentrySDK.capture(event: event)
      }

      sent.expectNeitherSends(
        Self.breadcrumbValues + Self.userValues + [
          "event-message", "event-server", "device-name", "info-reason", "request-query",
          "request-fragment", "request-cookie", "request-token", "captured-value",
          "captured-description", "captured-data",
        ]
      )
      sent.expectBothSend([
        "kept-user", "kept-model", "kept-screen", "kept-state", "kept-reason", "Kept.Failure",
        "Code: 4242", "PATCH", "https://screenr.club/people/:username", "/titles/:kind/:id",
      ])
    }

    // The previous rules kept a crash's reason, in the belief that the system wrote it. It can hold
    // what is on screen.
    @Test func removesACrashsTextThatThePreviousRulesKept() async throws {
      let sent = try await send("event") {
        let crash = Exception(value: "crash-reason", type: "Kept.Crash")
        crash.mechanism = Mechanism(type: "nsexception")
        crash.mechanism?.data = ["crash_info_messages": ["crash-message"]]
        let event = Event(level: .fatal)
        event.exceptions = [crash]
        SentrySDK.capture(event: event)
      }

      sent.expectBothSend(["Kept.Crash", "nsexception"])
      for value in ["crash-reason", "crash-message"] {
        #expect(sent.previous.contains(value), "The previous rules removed \(value).")
        #expect(!sent.current.contains(value), "Screenr now sends \(value).")
      }
    }

    // As the app captures an error, whose description and user info Sentry copies into the event.
    @Test func removesTheSameValuesFromACapturedError() async throws {
      enum Failure: Error { case noResults(query: String) }
      for error in [
        Failure.noResults(query: "swift-query"),
        NSError(
          domain: "Kept.Domain",
          code: 4242,
          userInfo: [
            NSLocalizedDescriptionKey: "error-description",
            "NSErrorFailingURLStringKey": Self.profile,
            NSUnderlyingErrorKey: NSError(
              domain: "Kept.Underlying",
              code: 7,
              userInfo: [NSDebugDescriptionErrorKey: "underlying-description \(Self.search)"]
            ),
          ]
        ),
      ] as [any Error] {
        let sent = try await send("event") { SentrySDK.capture(error: error) }
        sent.expectNeitherSends(
          Self.urlValues + ["swift-query", "error-description", "underlying-description"]
        )
      }
    }

    @Test func removesTheSameValuesFromATransactionAndItsSpans() async throws {
      let sent = try await send("transaction") {
        SentrySDK.configureScope { $0.setUser(Self.user()) }
        SentrySDK.addBreadcrumb(Self.breadcrumb())
        let transaction = SentrySDK.startTransaction(name: "kept-name", operation: "kept-operation")
        for url in [Self.profile, Self.title] {
          let span = transaction.startChild(
            operation: "http.client",
            description: "GET \(url) \(Self.appLink) \(Self.search)"
          )
          span.setData(value: url, key: "url")
          span.setData(value: "span-query", key: "http.query")
          span.setData(value: "span-fragment", key: "http.fragment")
          span.setData(value: "kept-data", key: "state")
          span.finish()
        }
        transaction.finish()
      }

      sent.expectNeitherSends(
        Self.breadcrumbValues + Self.userValues + ["span-query", "span-fragment"]
      )
      sent.expectBothSend([
        "kept-user", "kept-name", "kept-operation", "kept-data",
        "GET https://screenr.club/people/:username", "/titles/:kind/:id",
      ])
    }

    @Test func removesTheSameValuesFromALogLine() async throws {
      let sent = try await send("log") {
        SentrySDK.setUser(Self.user())
        SentrySDK.logger.warn("kept-line", attributes: ["status": 503])
      }

      sent.expectNeitherSends(Self.userValues)
      sent.expectBothSend(["kept-user", "kept-line", #""value":503"#])
    }

    // Feedback carries the scope's breadcrumbs and user, and Sentry sends it without beforeSend, so
    // Telemetry sets a user that holds only the ID.
    @Test func removesTheSameValuesFromFeedback() async throws {
      let sent = try await send("feedback") {
        SentrySDK.setUser(User(userId: "kept-user"))
        SentrySDK.addBreadcrumb(Self.breadcrumb())
        SentrySDK.capture(
          feedback: SentryFeedback(message: "kept-message", name: nil, email: nil, source: .custom)
        )
      }

      sent.expectNeitherSends(Self.breadcrumbValues)
      sent.expectBothSend(["kept-user", "kept-message"])
    }
  }
}

// The rules Telemetry set as Sentry's callbacks before AppTelemetry, unchanged.
private enum PreviousSentryPrivacy {
  // Breadcrumb data that names no member or content: Sentry's lifecycle, device, and network
  // fields, and Telemetry's request fields. Titles, view descriptions, and accessibility
  // identifiers from Sentry's touch and screen breadcrumbs are dropped.
  private static let breadcrumbKeys: Set<String> = [
    "action", "beingPresented", "charging", "connectivity", "duration_ms", "level", "method",
    "orientation", "parentViewController", "reason", "request_body_size", "request_id",
    "response_body_size", "screen", "state", "status_code",
  ]
  private static let urlKeys: Set<String> = ["url", "to", "from"]
  private static let spanDataDropped: Set<String> = ["http.query", "http.fragment"]
  private static let logAttributesDropped: Set<String> = [
    "user.name", "user.email", "user.username", "user.ip_address",
  ]

  static func scrub(_ event: Event) -> Event {
    var user: User?
    if let id = event.user?.userId {
      user = User(userId: id)
    }
    event.user = user
    if let request = event.request {
      let scrubbed = SentryRequest()
      if let url = request.url { scrubbed.url = reduce(url) }
      scrubbed.method = request.method
      scrubbed.bodySize = request.bodySize
      event.request = scrubbed
    }
    event.serverName = nil
    event.message = nil
    if var context = event.context {
      // A captured error's user info can hold URLs and messages.
      context["user info"] = nil
      if var device = context["device"] {
        device["name"] = nil
        context["device"] = device
      }
      event.context = context
    }
    for exception in event.exceptions ?? [] {
      scrub(exception)
    }
    event.breadcrumbs = event.breadcrumbs?.compactMap(scrub)
    return event
  }

  // A captured error keeps its domain, as the exception type, and its code. Its description, user
  // info, and debug description can hold content, as can a Swift error's associated values.
  // Crash and hang reasons come from the system and stay, with their URLs reduced.
  private static func scrub(_ exception: Exception) {
    guard let mechanism = exception.mechanism, mechanism.type == "NSError" else {
      if let value = exception.value {
        exception.value = RoutePattern.reducingURLs(in: value)
      }
      return
    }
    exception.value = "Code: \(mechanism.meta?.error?.code ?? 0)"
    mechanism.desc = nil
    mechanism.data = nil
  }

  static func scrub(_ breadcrumb: Breadcrumb) -> Breadcrumb? {
    if let message = breadcrumb.message {
      breadcrumb.message = RoutePattern.reducingURLs(in: message)
    }
    for (key, value) in breadcrumb.data ?? [:] {
      if urlKeys.contains(key), let url = value as? String {
        breadcrumb.setData(value: reduce(url), key: key)
      } else if !breadcrumbKeys.contains(key) {
        breadcrumb.setData(value: nil, key: key)
      }
    }
    return breadcrumb
  }

  static func scrub(_ span: any Span) -> (any Span)? {
    if let description = span.spanDescription {
      span.spanDescription = RoutePattern.reducingURLs(in: description)
    }
    for (key, value) in span.data {
      if spanDataDropped.contains(key) {
        span.removeData(key: key)
      } else if key == "url", let url = value as? String {
        span.setData(value: reduce(url), key: key)
      }
    }
    return span
  }

  static func scrub(_ log: SentryLog) -> SentryLog? {
    for key in logAttributesDropped {
      log.setAttribute(nil, forKey: key)
    }
    return log
  }

  private static func reduce(_ url: String) -> String {
    if url.hasPrefix("/") { return RoutePattern(path: url).value }
    guard let parsed = URL(string: url) else { return ":url" }
    return RoutePattern(url: parsed).value
  }
}
