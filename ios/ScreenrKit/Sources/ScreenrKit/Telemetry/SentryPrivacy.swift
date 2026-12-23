import Foundation
import Sentry

// What Screenr removes from everything it sends to Sentry, through AppTelemetry's processEvent and
// processBreadcrumb hooks. AppTelemetry's own scrub runs after these: it keeps only the user's ID,
// drops the device and server names, a request's headers and cookies, and a log line's user, and
// strips URLs of their query and fragment. These rules remove what names a member or content in
// Screenr: every URL becomes its route pattern, breadcrumbs keep only data that names no content,
// and captured errors keep their type and code but not their message.
enum SentryPrivacy {
  // Breadcrumb data that names no member or content: Sentry's lifecycle, device, and network
  // fields, and Telemetry's request fields. Titles, view descriptions, and accessibility
  // identifiers from Sentry's touch and screen breadcrumbs are dropped.
  private static let breadcrumbKeys: Set<String> = [
    "action", "beingPresented", "charging", "connectivity", "duration_ms", "level", "method",
    "orientation", "parentViewController", "reason", "request_body_size", "request_id",
    "response_body_size", "screen", "state", "status_code",
  ]
  private static let urlKeys: Set<String> = ["url", "to", "from", "route"]

  static func scrub(_ event: Event) -> Event? {
    if let request = event.request {
      request.url = request.url.map(reduce)
    }
    event.message = nil
    // A captured error's user info can hold URLs and messages.
    event.context?["user info"] = nil
    for exception in event.exceptions ?? [] {
      scrub(exception)
    }
    // The scope's own breadcrumbs skip processBreadcrumb.
    event.breadcrumbs = event.breadcrumbs?.compactMap(scrub)
    // AppTelemetry has no hook for spans, but a transaction brings its spans here.
    for span in (event as? Transaction)?.spans ?? [] {
      scrub(span)
    }
    return event
  }

  // A captured error keeps its domain, as the exception type, and its code. Its description, user
  // info, and debug description can hold content, as can a Swift error's associated values.
  // AppTelemetry has already dropped a crash's text, since it can hold what is on screen or in
  // memory. A hang's comes from the system and stays, with its URLs reduced.
  private static func scrub(_ exception: Exception) {
    guard let mechanism = exception.mechanism, mechanism.type == "NSError" else {
      exception.value = exception.value.map(RoutePattern.reducingURLs)
      return
    }
    exception.value = "Code: \(mechanism.meta?.error?.code ?? 0)"
    mechanism.desc = nil
    mechanism.data = nil
  }

  static func scrub(_ breadcrumb: Breadcrumb) -> Breadcrumb? {
    breadcrumb.message = breadcrumb.message.map(RoutePattern.reducingURLs)
    for (key, value) in breadcrumb.data ?? [:] {
      if urlKeys.contains(key), let url = value as? String {
        breadcrumb.setData(value: reduce(url), key: key)
      } else if !breadcrumbKeys.contains(key) {
        breadcrumb.setData(value: nil, key: key)
      }
    }
    return breadcrumb
  }

  private static func scrub(_ span: any Span) {
    span.spanDescription = span.spanDescription.map(RoutePattern.reducingURLs)
    if let url = span.data["url"] as? String {
      span.setData(value: reduce(url), key: "url")
    }
  }

  private static func reduce(_ url: String) -> String {
    if url.hasPrefix("/") { return RoutePattern(path: url).value }
    guard let parsed = URL(string: url) else { return ":url" }
    return RoutePattern(url: parsed).value
  }
}
