import Foundation
import Sentry
import Synchronization

// Crash, error, hang, and performance reporting through Sentry, which runs only in Release
// builds. Dev builds never start Sentry, so they send nothing. What Release builds send is
// pseudonymous and holds no member content: the user is the opaque Screenr user ID, URLs become
// route patterns, and SentryPrivacy checks every event, breadcrumb, span, and log line.
public final class Telemetry: APIRequestObserver {
  public enum State: String, Sendable, Equatable, CaseIterable {
    case off
    case reporting
  }

  // The screenr-ios project's DSN. It is public: every Release build contains it.
  static let releaseDSN =
    "https://7835b8d6ce485bae558bdc65d7f373ee@o4508469263663104.ingest.us.sentry.io/4512251383513088"
  // The share of sessions, that is, app launches, whose app launch and API calls are traced.
  static let tracedShare = 0.2
  // Only Release builds report, so the release name, like Sentry's default, starts with their
  // bundle ID.
  static let bundleID = "com.artisanalsoftware.Screenr"

  public let state: State
  private let reporter: (any SentryReporter)?
  private let api: Log
  // The route patterns whose unreadable responses this launch has reported.
  private let reportedRoutes = Mutex<Set<String>>([])

  public convenience init(configuration: AppConfiguration, router: LogRouter = .shared) {
    self.init(
      variant: configuration.variant,
      version: configuration.version,
      build: configuration.build,
      router: router,
      sessionRoll: Double.random(in: 0..<1),
      start: SentrySDKReporter.start
    )
  }

  // Logs finished API calls, as every build does, but never starts Sentry: the share extension's
  // telemetry. Its log file is what the app's feedback form attaches from it.
  public static func localOnly(router: LogRouter = .shared) -> Telemetry {
    Telemetry(variant: .dev, version: "", build: "", router: router, sessionRoll: 1) { _ in
      preconditionFailure("Local-only telemetry never starts Sentry")
    }
  }

  // sessionRoll, from 0 up to 1, decides whether this session is traced.
  init(
    variant: AppConfiguration.Variant,
    version: String,
    build: String,
    router: LogRouter,
    sessionRoll: Double,
    start: (sending Options) -> any SentryReporter
  ) {
    api = Log(.api, router: router)
    switch variant {
    case .dev:
      reporter = nil
      state = .off
    case .release:
      let reporter = start(
        Self.options(traced: sessionRoll < Self.tracedShare, version: version, build: build)
      )
      router.add(SentryLogSink(reporter: reporter))
      self.reporter = reporter
      state = .reporting
    }
  }

  // Sets the signed-in member's opaque Screenr user ID as the Sentry user, with nothing else.
  public func signIn(userID: String) {
    reporter?.setUser(User(userId: userID))
  }

  // Clears the Sentry user. An empty user, rather than none, keeps Sentry from filling in its
  // installation ID; SentryPrivacy then sends the event with no user at all.
  public func signOut() {
    reporter?.setUser(User())
  }

  // Reports an error as a Sentry issue, tagged with the request ID of the API call behind it.
  public func capture(_ error: any Error, requestID: String? = nil) {
    var tags: [String: String] = [:]
    if let requestID { tags["request_id"] = requestID }
    reporter?.capture(error: error, tags: tags)
  }

  // Sends the Send feedback form's reports to Sentry, or nil in Dev builds, which send nothing.
  public var feedback: (any FeedbackSender)? {
    guard let reporter else { return nil }
    return SentryFeedbackSender(reporter: reporter)
  }

  // Logs a finished API call and adds it to Sentry as a breadcrumb and, in traced sessions, a
  // transaction, each tagged with its request ID, unless it is a successful poll. A response the
  // app cannot read also opens a Sentry issue. The API client reports every call here. Its route
  // is already a pattern; reducing it again keeps a raw path from reaching Sentry.
  public func requestFinished(_ record: APIRequestRecord) {
    let route = RoutePattern(path: record.route)
    var fields: [LogField] = [
      LogField(name: "method", value: .string(record.method)),
      .route(route),
      .identifier("request_id", record.requestID),
    ]
    if let status = record.status { fields.append(.int("status", status)) }
    if let error = record.error {
      fields += Self.outcome(of: error)
    }
    let (level, breadcrumbLevel, spanStatus) = Self.severity(
      status: record.status,
      error: record.error?.kind
    )
    fields.append(.duration("duration_ms", record.duration))
    // An open screen polls every few seconds, usually getting an unchanged 304. A successful poll
    // logs only at debug level, which the log file leaves out, and skips Sentry, so polling cannot
    // crowd out the log tail that feedback attaches or the breadcrumbs before a crash, or spend
    // traces. Writes, failures, and first reads are recorded in full.
    if record.trigger == .poll, record.error == nil {
      api.write(.debug, "Request finished", fields)
      return
    }
    api.write(level, "Request finished", fields)

    guard let reporter else { return }
    let breadcrumb = Breadcrumb(level: breadcrumbLevel, category: "http")
    breadcrumb.type = "http"
    breadcrumb.setData(value: record.method, key: "method")
    breadcrumb.setData(value: route.value, key: "url")
    breadcrumb.setData(value: record.requestID, key: "request_id")
    breadcrumb.setData(value: record.duration.milliseconds, key: "duration_ms")
    breadcrumb.setData(value: record.status, key: "status_code")
    reporter.add(breadcrumb)

    let end = Date.now
    let start = end.addingTimeInterval(-record.duration.milliseconds / 1_000)
    let context = TransactionContext(
      name: "\(record.method) \(route.path)",
      operation: "http.client"
    )
    reporter.recordTransaction(context) { transaction in
      transaction.startTimestamp = start
      transaction.setTag(value: record.requestID, key: "request_id")
      transaction.setData(value: record.status, key: "http.response.status_code")
      transaction.finish(status: spanStatus)
    }

    // A response the app cannot read, such as a body that no longer decodes, is a defect in the app
    // or the server. An open screen polls its route every few seconds, so each route reports once
    // a launch, within Sentry's error quota.
    if let error = record.error, error.kind == .invalidResponse,
      reportedRoutes.withLock({ $0.insert(route.value).inserted })
    {
      capture(error, requestID: record.requestID)
    }
  }

  // A failed call's outcome and error, and for a body that did not decode, DecodingError's case
  // and coding path.
  private static func outcome(of error: APIError) -> [LogField] {
    guard error.kind != .cancelled else { return [.constant("outcome", "cancelled")] }
    var fields: [LogField] = [.constant("outcome", "failed"), .constant("error", error.kind.name)]
    if let failure = error.decodingFailure {
      fields.append(.label("decoding", failure.reason))
      if !failure.codingPath.isEmpty { fields.append(.codingPath(failure)) }
    }
    return fields
  }

  // How a finished call logs, adds its breadcrumb, and ends its span. Most 4xx answers are
  // expected, such as not found or an ended session, so they log at info. A 5xx, no response, or a
  // response the app cannot use, whatever its status, logs a warning.
  private static func severity(
    status: Int?,
    error: APIError.Kind?
  ) -> (LogLevel, SentryLevel, SentrySpanStatus) {
    switch (status, error) {
    case (_, .cancelled?): (.info, .info, .cancelled)
    case (let status?, _) where (400..<500).contains(status):
      (.info, .warning, spanStatus(forHTTPStatus: status))
    case (let status?, _) where status >= 500: (.warning, .error, spanStatus(forHTTPStatus: status))
    case (let status?, nil): (.info, .info, spanStatus(forHTTPStatus: status))
    case (_?, _?): (.warning, .error, .internalError)
    case (nil, _): (.warning, .error, .unavailable)
    }
  }

  static func options(traced: Bool, version: String, build: String) -> Options {
    let options = Options()
    options.dsn = releaseDSN
    options.environment = "production"
    // The release and dist name the build, in Sentry's default form but from the build's
    // settings. The feedback issue workflow reads them.
    options.releaseName = "\(bundleID)@\(version)+\(build)"
    options.dist = build
    options.sendDefaultPii = false
    // Sentry's URLSession instrumentation would record full URLs and queries. Telemetry records
    // API calls itself, with route patterns.
    options.enableNetworkTracking = false
    options.enableNetworkBreadcrumbs = false
    options.enableCaptureFailedRequests = false
    options.enableGraphQLOperationTracking = false
    options.tracePropagationTargets = []
    // The hang tracker stays on for its fatal report, sent on the next launch when iOS or the
    // member ended the app during a hang: sentry-cocoa 9's watchdog termination report leaves that
    // case to it. beforeSend drops the tracker's other events. sentry-cocoa 10 removes this setting,
    // so its update removes the setting and that filter together.
    options.enableAppHangTracking = true
    options.enableMetricKit = true
    // Sentry keeps 250 frames of a stack trace, and the one that sentry-cocoa flattens from a
    // MetricKit hang's call tree can run to thousands. So each MetricKit event also carries iOS's
    // raw diagnostic, with the whole tree: stack addresses and device metadata, but no content.
    options.enableMetricKitRawPayload = true
    options.enableLogs = true
    // Traces cover app launch and API calls, in one session of five.
    options.enableAutoPerformanceTracing = true
    options.enableFileIOTracing = false
    options.enableDataSwizzling = false
    options.enableFileManagerSwizzling = false
    options.enableCoreDataTracing = false
    options.enableTimeToFullDisplayTracing = false
    options.enableMetrics = false
    options.tracesSampler = { _ in NSNumber(value: traced ? 1 : 0) }
    #if canImport(UIKit)
    options.attachScreenshot = false
    options.attachViewHierarchy = false
    options.reportAccessibilityIdentifier = false
    options.sessionReplay.sessionSampleRate = 0
    options.sessionReplay.onErrorSampleRate = 0
    options.enableStandaloneAppStartTracing = true
    options.enableUIViewControllerTracing = false
    options.enableUserInteractionTracing = false
    #endif
    // Until sign-in, events have no user, as after sign-out.
    options.initialScope = { scope in
      scope.setUser(User())
      return scope
    }
    options.beforeSend = Self.beforeSend
    options.beforeBreadcrumb = SentryPrivacy.scrub
    options.beforeSendSpan = SentryPrivacy.scrub
    options.beforeSendLog = SentryPrivacy.scrub
    return options
  }

  // Drops the hang tracker's non-fatal events, then scrubs the rest. The tracker sends one when a
  // hang of 2 seconds or more ends, and it reported launch stalls that held no Screenr code, so
  // hangs come from MetricKit's hang diagnostics, which iOS itself records. Its fatal report of a
  // hang, whose type starts with "Fatal App Hang", goes out.
  private static func beforeSend(_ event: Event) -> Event? {
    if let exception = event.exceptions?.first, exception.mechanism?.type == "AppHang",
      let type = exception.type, nonFatalAppHangTypes.contains(type)
    {
      return nil
    }
    return SentryPrivacy.scrub(event)
  }

  private static let nonFatalAppHangTypes: Set<String> = [
    "App Hang Fully Blocked", "App Hang Non Fully Blocked", "App Hanging",
  ]

  private static func spanStatus(forHTTPStatus status: Int) -> SentrySpanStatus {
    switch status {
    case 200..<400: .ok
    case 401: .unauthenticated
    case 403: .permissionDenied
    case 404: .notFound
    case 408: .deadlineExceeded
    case 409: .aborted
    case 426: .failedPrecondition
    case 429: .resourceExhausted
    case 400..<500: .invalidArgument
    case 503: .unavailable
    default: .internalError
    }
  }
}

// Sends warnings and above to Sentry logs, with the category and fields as attributes.
struct SentryLogSink: LogSink {
  let reporter: any SentryReporter

  func record(_ entry: LogEntry) {
    let level: SentryLog.Level
    switch entry.level {
    case .debug, .info, .notice: return
    case .warning: level = .warn
    case .error: level = .error
    case .fault: level = .fatal
    }
    var attributes: [String: Any] = ["category": entry.category.name]
    for field in entry.fields {
      switch field.value {
      case .int(let value): attributes[field.name] = value
      case .double(let value): attributes[field.name] = value
      case .bool(let value): attributes[field.name] = value
      case .string(let value): attributes[field.name] = value
      }
    }
    reporter.log(level, entry.message, attributes: attributes)
  }
}

// Sends feedback as Sentry user feedback, with the screenshots and log tails as attachments. It
// names no one: the feedback has no name or email, and its user is the opaque Screenr user ID
// that Telemetry set. Sentry skips beforeSend for feedback, so this relies on the scope's user
// holding only that ID.
struct SentryFeedbackSender: FeedbackSender {
  let reporter: any SentryReporter

  func send(_ feedback: Feedback) {
    var attachments: [Attachment] = []
    for (index, jpeg) in feedback.screenshots.enumerated() {
      attachments.append(
        Attachment(data: jpeg, filename: "screenshot-\(index + 1).jpg", contentType: "image/jpeg")
      )
    }
    for log in feedback.logs {
      attachments.append(
        Attachment(data: log.data, filename: log.filename, contentType: "application/x-ndjson")
      )
    }
    reporter.capture(
      feedback: SentryFeedback(
        message: feedback.message,
        name: nil,
        email: nil,
        source: .custom,
        attachments: attachments
      )
    )
  }
}
