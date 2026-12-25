import AppTelemetry
import Foundation
import Sentry
import Synchronization

#if canImport(UIKit)
import UIKit
#endif

// Crash, error, hang, and performance reporting through Sentry, which AppTelemetry starts only in
// Release builds. Dev builds never start Sentry, so they send nothing. What Release builds send is
// pseudonymous and holds no member content: the user is the opaque Screenr user ID, URLs become
// route patterns, and SentryPrivacy, then AppTelemetry's own scrub, check everything sent. With
// problem reports turned off in Settings, only feedback goes.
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

  // Whether this build reports, which it does from `start()` on.
  public let state: State
  // What someone had chosen about the app's reports before Sentry started.
  let startingChoice: ReportChoice
  private let configuration: TelemetryConfiguration
  private let hooks: TelemetryHooks
  // AppTelemetry's, from `start()` on. Only screens sign in, send feedback, or change the choice,
  // and none shows before then.
  private let started = Mutex<AppTelemetry.Telemetry?>(nil)
  private let logSink: SentryLogSink?
  private let api: Log
  // The route patterns whose unreadable responses this launch has reported.
  private let reportedRoutes = Mutex<Set<String>>([])

  // Reads the choice in `choiceFile`, which `start()` starts Sentry with. Create it early in launch,
  // so what it logs afterward reaches Sentry.
  public convenience init(
    configuration: AppConfiguration,
    gitCommit: String,
    choiceFile: ReportChoiceFile,
    router: LogRouter = .shared
  ) {
    self.init(
      variant: configuration.variant,
      version: configuration.version,
      build: configuration.build,
      gitCommit: gitCommit,
      router: router,
      sessionRoll: Double.random(in: 0..<1),
      reportChoice: choiceFile.read()
    )
  }

  // Logs finished API calls, as every build does, but never starts Sentry: the share extension's
  // telemetry. Its log file is what the app's feedback form attaches from it.
  public static func localOnly(router: LogRouter = .shared) -> Telemetry {
    Telemetry(
      variant: .dev,
      version: "",
      build: "",
      gitCommit: "",
      router: router,
      sessionRoll: 1
    )
  }

  // sessionRoll, from 0 up to 1, decides whether this session is traced. Tests set more options,
  // such as where Sentry sends, with configure.
  init(
    variant: AppConfiguration.Variant,
    version: String,
    build: String,
    gitCommit: String,
    router: LogRouter,
    sessionRoll: Double,
    reportChoice: ReportChoice = .on(since: nil),
    configure: @escaping @Sendable (Options) -> Void = { _ in }
  ) {
    state = variant == .release ? .reporting : .off
    startingChoice = reportChoice
    api = Log(.api, router: router)
    let environment: TelemetryEnvironment =
      switch variant {
      case .dev: .development
      case .release: .release("production")
      }
    let traced = sessionRoll < Self.tracedShare
    configuration = TelemetryConfiguration(
      dsn: Self.releaseDSN,
      bundleID: Self.bundleID,
      version: version,
      build: build,
      gitCommit: gitCommit,
      environment: environment,
      crashText: .drop,
      reportChoice: reportChoice
    )
    hooks = TelemetryHooks(
      processEvent: SentryPrivacy.scrub,
      processBreadcrumb: SentryPrivacy.scrub,
      configureOptions: { options in
        Self.setOptions(options, traced: traced)
        configure(options)
      }
    )
    logSink = state == .reporting ? SentryLogSink() : nil
    if let logSink { router.add(logSink) }
  }

  // Starts Sentry in a Release build, which sends only feedback when the choice is off. Call it once,
  // from the app delegate's `application(_:willFinishLaunchingWithOptions:)`. Any earlier,
  // `UIApplication.shared` is nil, so Sentry takes a launch in the background for one in the
  // foreground and reports hangs that never happened, so a debug build stops there.
  @MainActor public func start() {
    #if canImport(UIKit)
    assert(
      // `UIApplication.shared` claims never to be nil, so only its Objective-C value can tell.
      UIApplication.value(forKey: "sharedApplication") is UIApplication,
      "Start Sentry from the app delegate, once UIApplication exists."
    )
    #endif
    startSentry()
  }

  // Package tests start here, since they run without a `UIApplication`.
  @MainActor func startSentry() {
    let sentry = AppTelemetry.Telemetry.start(configuration, hooks: hooks)
    started.withLock { $0 = sentry }
    logSink?.start()
  }

  var hasStarted: Bool { sentry != nil }

  private var sentry: AppTelemetry.Telemetry? { started.withLock { $0 } }

  // Turns the reports the app sends by itself off or on again, at once, and deletes those that wait
  // to be sent.
  @MainActor func setReportChoice(_ choice: ReportChoice) {
    sentry?.setReportChoice(choice)
  }

  // Sets the signed-in member's opaque Screenr user ID as the Sentry user, with nothing else.
  public func signIn(userID: String) {
    sentry?.setUser(id: userID)
  }

  // Clears the Sentry user.
  public func signOut() {
    sentry?.setUser(id: nil)
  }

  // Reports an error as a Sentry issue, tagged with the request ID of the API call behind it.
  public func capture(_ error: any Error, requestID: String? = nil) {
    guard sentry?.isReporting == true else { return }
    SentrySDK.capture(error: error) { scope in
      if let requestID { scope.setTag(value: requestID, key: "request_id") }
    }
  }

  // Sends the Send feedback form's reports to Sentry, or nil in Dev builds, which send nothing.
  public var feedback: (any FeedbackSender)? {
    state == .reporting ? SentryFeedbackSender(telemetry: self) : nil
  }

  fileprivate func sendFeedback(_ message: String, attachments: [Attachment]) {
    sentry?.sendFeedback(message, attachments: attachments)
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

    guard sentry?.isReporting == true else { return }
    let breadcrumb = Breadcrumb(level: breadcrumbLevel, category: "http")
    breadcrumb.type = "http"
    breadcrumb.setData(value: record.method, key: "method")
    breadcrumb.setData(value: route.value, key: "url")
    // AppTelemetry drops a URL's query, which holds the pattern of the screen that a call loads.
    breadcrumb.setData(value: route.value, key: "route")
    breadcrumb.setData(value: record.requestID, key: "request_id")
    breadcrumb.setData(value: record.duration.milliseconds, key: "duration_ms")
    breadcrumb.setData(value: record.status, key: "status_code")
    SentrySDK.addBreadcrumb(breadcrumb)

    let end = Date.now
    let start = end.addingTimeInterval(-record.duration.milliseconds / 1_000)
    let context = TransactionContext(
      name: "\(record.method) \(route.path)",
      operation: "http.client"
    )
    let transaction = SentrySDK.startTransaction(transactionContext: context)
    transaction.startTimestamp = start
    transaction.setTag(value: record.requestID, key: "request_id")
    transaction.setData(value: record.status, key: "http.response.status_code")
    transaction.finish(status: spanStatus)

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

  // Screenr's Sentry options beyond the ones AppTelemetry sets, which turn off personal data,
  // screenshots, and replays, and turn on hangs, MetricKit, and logs.
  static func setOptions(_ options: Options, traced: Bool) {
    // Sentry's URLSession instrumentation would record full URLs and queries. Telemetry records
    // API calls itself, with route patterns.
    options.enableNetworkTracking = false
    options.enableNetworkBreadcrumbs = false
    options.enableGraphQLOperationTracking = false
    options.tracePropagationTargets = []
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
    options.reportAccessibilityIdentifier = false
    options.enableStandaloneAppStartTracing = true
    options.enableUIViewControllerTracing = false
    options.enableUserInteractionTracing = false
    #endif
  }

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

// Sends warnings and above to Sentry logs, with the category and fields as attributes. Sentry drops
// a line logged before it starts, so those of the app's first moments wait for `start()`.
final class SentryLogSink: LogSink {
  // Far more lines than a launch logs before Sentry starts, so one that never starts it stops there.
  private static let waitingLimit = 100

  // The first lines logged, which wait in memory, or nil once Sentry has started.
  private let waiting = Mutex<[LogEntry]?>([])

  func record(_ entry: LogEntry) {
    guard entry.level >= .warning else { return }
    let waits = waiting.withLock { waiting in
      guard let count = waiting?.count else { return false }
      if count < Self.waitingLimit { waiting?.append(entry) }
      return true
    }
    if !waits { send(entry) }
  }

  func start() {
    let entries = waiting.withLock { waiting in
      defer { waiting = nil }
      return waiting ?? []
    }
    for entry in entries { send(entry) }
  }

  private func send(_ entry: LogEntry) {
    var attributes: [String: Any] = ["category": entry.category.name]
    for field in entry.fields {
      switch field.value {
      case .int(let value): attributes[field.name] = value
      case .double(let value): attributes[field.name] = value
      case .bool(let value): attributes[field.name] = value
      case .string(let value): attributes[field.name] = value
      }
    }
    let logger = SentrySDK.logger
    switch entry.level {
    case .debug, .info, .notice: return
    case .warning: logger.warn(entry.message, attributes: attributes)
    case .error: logger.error(entry.message, attributes: attributes)
    case .fault: logger.fatal(entry.message, attributes: attributes)
    }
  }
}

// Sends feedback as Sentry user feedback, with the screenshots and log tails as attachments. It
// names no one: the feedback has no name or email, and its user is the opaque Screenr user ID
// that Telemetry set. Sentry skips beforeSend for feedback, so this relies on the scope's user
// holding only that ID and on SentryPrivacy checking each breadcrumb as it is added.
struct SentryFeedbackSender: FeedbackSender {
  let telemetry: Telemetry

  func send(_ feedback: Feedback) {
    let screenshots = feedback.screenshots.enumerated()
      .map { index, jpeg in
        Attachment(data: jpeg, filename: "screenshot-\(index + 1).jpg", contentType: "image/jpeg")
      }
    let logs = feedback.logs.map { log in
      Attachment(data: log.data, filename: log.filename, contentType: "application/x-ndjson")
    }
    telemetry.sendFeedback(feedback.message, attachments: screenshots + logs)
  }
}
