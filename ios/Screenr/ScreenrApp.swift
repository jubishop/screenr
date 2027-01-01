import AppIntents
import ScreenrKit
import SwiftUI

@main
struct ScreenrApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  private let services: AppServices
  private let shell: ShellModel
  private let push: PushNotifications
  private let problemReports: ProblemReportsModel
  private let logFile: LogFile?
  private let telemetry: Telemetry
  private let colorScheme: ColorScheme?
  private let fixedTime: Date?
  private let auditProbe: AuditProbe?

  init() {
    let configuration: AppConfiguration
    let gitCommit: String
    let pushTarget: PushTarget
    do {
      let info = Bundle.main.infoDictionary ?? [:]
      configuration = try AppConfiguration(infoDictionary: info)
      gitCommit = try AppConfiguration.gitCommit(infoDictionary: info)
      pushTarget = try AppConfiguration.pushTarget(infoDictionary: info)
    } catch {
      fatalError("The build's Screenr settings are invalid: \(error)")
    }
    // This reads what Sentry may send. The app delegate starts Sentry as launch goes on, since
    // `UIApplication` doesn't exist yet.
    let choiceFile = ReportChoiceFile()
    let telemetry = Telemetry(
      configuration: configuration,
      gitCommit: gitCommit,
      choiceFile: choiceFile
    )
    self.telemetry = telemetry
    AppDelegate.telemetry = telemetry
    let problemReports = ProblemReportsModel(file: choiceFile, telemetry: telemetry)
    self.problemReports = problemReports
    let launch: InstallLaunch
    if let directory = LogFile.directory(appGroup: configuration.appGroup) {
      let logFile = LogFile(directory: directory, name: "app")
      // Before this launch logs, so the log shows only earlier launches.
      launch = InstallLaunch.record(defaults: .standard, appLog: logFile)
      LogRouter.shared.add(logFile)
      self.logFile = logFile
    } else {
      launch = InstallLaunch.record(defaults: .standard, appLog: nil)
      logFile = nil
      Log.app.fault("The app group container is unavailable, so the log file is off")
    }
    Log.app.info(
      "Launched",
      .label("variant", configuration.variant),
      .label("telemetry", telemetry.state),
      .bool("problem_reports", problemReports.isOn),
      .bool("first_since_install", launch == .first)
    )
    let arguments = ProcessInfo.processInfo.arguments
    if !LaunchAnimations.areEnabled(in: arguments, variant: configuration.variant) {
      UIView.setAnimationsEnabled(false)
    }
    // Screenr Dev's share extension answers from the same fixtures.
    FixtureHandoff(configuration: configuration)?.keep(arguments)
    do {
      services = try AppServices(
        configuration: configuration,
        arguments: arguments,
        observer: telemetry,
        feedback: telemetry.feedback,
        logFile: logFile,
        launch: launch,
        push: SystemPush()
      )
    } catch {
      fatalError("Screenr could not start its API client: \(error)")
    }
    // Spotlight on this device finds the titles the member's screens show
    // they interacted with, with posters the image cache already holds. It
    // forgets them when the session ends.
    let images = services.images
    let imageCache = services.imageCache
    let spotlight = TitleSpotlight(
      index: SpotlightIndex { path in
        guard let request = images.poster(path) else { return nil }
        return imageCache.cachedResponse(for: request)?.data
      },
      session: services.session,
      record: TitleSpotlight.record
    )
    // Error reports name the signed-in member's opaque user ID once a screen
    // shows who they are, and stop when the session ends; the next member
    // starts over at the friends feed, or at a link the member followed into
    // an expired session.
    let shell = ShellModel(
      api: services.api,
      router: Router(invitation: services.invitation),
      onViewer: { viewer in telemetry.signIn(userID: viewer.userId) },
      onScreen: { screen in spotlight.screenLoaded(screen) }
    )
    self.shell = shell
    // The app passes its push system, so the services always have one.
    guard let pushSystem = services.push else {
      fatalError("Screenr started without its push system")
    }
    let push = PushNotifications(
      api: services.api,
      shell: shell,
      ageCheck: services.ageCheck,
      system: pushSystem,
      target: pushTarget,
      session: services.session
    )
    self.push = push
    AppDelegate.push = push
    services.session.onEnd { ending in
      telemetry.signOut()
      shell.sessionEnded(ending)
      push.sessionEnded()
    }
    services.session.onTermsRequired { shell.termsRequired() }
    // Siri and the Shortcuts app run the intents in this process, which
    // registers what their `@Dependency` properties read before any runs.
    // The framework declares its shared manager `nonisolated(unsafe)`.
    let shortcuts = ShortcutActions(
      api: services.api,
      session: services.session,
      router: shell.router,
      spotlight: spotlight
    )
    unsafe AppDependencyManager.shared.add(dependency: shortcuts)
    if let link = LaunchLink.url(in: arguments, variant: configuration.variant) {
      shell.router.open(link)
    }
    colorScheme = LaunchAppearance.colorScheme(in: arguments, variant: configuration.variant)
    do {
      fixedTime = try LaunchTime.fixed(in: arguments, variant: configuration.variant)
    } catch {
      fatalError("The launch's fixed time is invalid: \(error)")
    }
    auditProbe = AuditProbe.launch(in: arguments, variant: configuration.variant)
    if let tap = PushTap.launch(arguments, variant: configuration.variant) {
      Task { await push.open(tap) }
    }
  }

  var body: some Scene {
    WindowGroup {
      AppRootView()
        .screenrServices(services)
        .environment(shell)
        .environment(push)
        .environment(problemReports)
        .preferredColorScheme(colorScheme)
        .overlay { AuditProbeView(place: .everyScreen) }
        .environment(\.auditProbe, auditProbe)
        .environment(\.fixedTime, fixedTime)
    }
  }
}
