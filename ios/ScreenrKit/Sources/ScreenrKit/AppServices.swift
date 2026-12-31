import Foundation
import SwiftUI

// The protocol-typed clients the app's views use, which tests replace with
// fakes. The app builds them once and injects them with
// `.screenrServices(_:)`; views read `@Environment(\.screenrAPI)`,
// `@Environment(SessionStore.self)`, `@Environment(PendingInvitation.self)`,
// `@Environment(\.identityProviders)`, `@Environment(\.visitTracker)`,
// `@Environment(\.imageSource)`, `@Environment(\.avatarImages)`,
// `@Environment(\.posterImages)`, `@Environment(\.photoLibrary)`,
// `@Environment(\.feedbackService)`, `@Environment(\.trailerLoading)`,
// `@Environment(AgeCheck.self)`, and `@Environment(\.installSource)`.
public struct AppServices: Sendable {
  // The process the services run in: the app, or one of its extensions.
  public enum Host: Hashable, Sendable {
    case app
    case shareExtension
    case notificationExtension
  }

  public let api: any ScreenrAPI
  public let session: SessionStore
  public let invitation: PendingInvitation
  public let identity: IdentityProviders
  public let photoLibrary: PhotoLibrary
  // Posters and profile photos load through `imageSession`, which keeps them
  // in `imageCache`. Avatars keep their decoded photos in `avatars`, and
  // Circle its posters in `posters`. All empty when the session ends.
  public let imageCache: URLCache
  public let imageSession: URLSession
  public let avatars: AvatarImages
  public let posters: PosterImages
  // The app reports its scene phase here, for the visits the client marks.
  public let visits: VisitTracker
  // The poster and profile photo requests for `AsyncImage`.
  public let images: ImageSource
  // Where the Send feedback form sends, and the log it attaches.
  public let feedback: FeedbackService
  // Where trailers' players load from.
  public let trailers: TrailerLoading
  // Where the share extension reports how it ended its host's request.
  public let shareEndings: ShareEndings
  // iOS's notification permission, APNs registration, and badge, or nil in
  // the extensions, which leave them to the app.
  public let push: (any PushSystem)?
  // The app's age check at launch, which the extensions leave to the app.
  // Its refusal of a minor or a decline signs out `session`.
  public let ageCheck: AgeCheck
  // Fixture override for StoreKit's `AppTransaction` environment, or nil to
  // read the system's transaction.
  public let installSource: (any AppTransactionEnvironmentSource)?
  // `api` when it is the Screenr client rather than a fake, whose
  // connections `close()` releases.
  private let client: ScreenrClient?

  @MainActor
  public init(
    api: any ScreenrAPI,
    session: SessionStore,
    invitation: PendingInvitation = PendingInvitation(),
    identity: IdentityProviders,
    photoLibrary: PhotoLibrary = .system,
    imageCache: URLCache = URLCache(memoryCapacity: 16 << 20, diskCapacity: 0),
    visits: VisitTracker = VisitTracker(),
    images: ImageSource = .none,
    feedback: FeedbackService = .none,
    trailers: TrailerLoading = .network,
    shareEndings: ShareEndings = .none,
    push: (any PushSystem)? = nil,
    ageAssurance: (any AgeAssurance)? = nil,
    installSource: (any AppTransactionEnvironmentSource)? = nil
  ) {
    self.api = api
    self.session = session
    self.invitation = invitation
    self.identity = identity
    self.photoLibrary = photoLibrary
    self.imageCache = imageCache
    self.visits = visits
    self.images = images
    self.feedback = feedback
    self.trailers = trailers
    self.shareEndings = shareEndings
    self.push = push
    ageCheck = AgeCheck(api: api, session: session, fixture: ageAssurance)
    self.installSource = installSource
    client = api as? ScreenrClient
    let imageSession = URLSession(configuration: Self.imageConfiguration(cache: imageCache))
    self.imageSession = imageSession
    let avatars = AvatarImages.network(session: imageSession)
    self.avatars = avatars
    let posters = PosterImages.network(session: imageSession)
    self.posters = posters
    session.onEnd { _ in
      imageCache.removeAllCachedResponses()
      avatars.removeAll()
      posters.removeAll()
    }
    // An extension that got 401 removed the token and ran no end handler
    // here, so a launch without a session empties the cache too.
    if session.phase == .signedOut { imageCache.removeAllCachedResponses() }
    // A deleted account leaves nothing in the Keychain. The client removed
    // the session token, and an invitation link kept for joining goes too.
    session.onEnd { ending in
      if ending == .accountDeleted { invitation.finish() }
    }
  }

  // The live client and Keychain session and invitation, or in Screenr Dev,
  // the fixture API when the launch arguments name a fixtures directory. The
  // fixture API also stands in for Apple's and Google's authorization and
  // iOS's push permission, keeps the invitation in memory, and writes
  // feedback to its request log rather than to `feedback`, the build's
  // sender, which Screenr Dev lacks. Its request log also shows how the
  // share extension ended its requests. The app's launch starts the request
  // log, and the extensions add to it. Only the app's client marks visits;
  // the extensions' send none. `push` is iOS's own push system, which the
  // app target provides; the extensions have none. The fixture API also
  // answers the age check with the scenario's age. At the app's first launch
  // after an install, `launch` ends the session a deleted install left in
  // the Keychain, which the fixture API never reads. The app asks Safari for
  // an invitation before a new person's first sign-in only on an iPhone
  // where no member has signed in: one with a session now, or whose deleted
  // install left one.
  @MainActor
  public init(
    configuration: AppConfiguration,
    arguments: [String],
    observer: (any APIRequestObserver)? = nil,
    feedback: (any FeedbackSender)? = nil,
    logFile: LogFile? = nil,
    host: Host = .app,
    launch: InstallLaunch = .later,
    push system: (any PushSystem)? = nil
  ) throws {
    let source = try APISource(arguments: arguments, variant: configuration.variant)
    let keychain: any KeychainStorage
    let invitation: PendingInvitation
    let transport: any HTTPTransport
    let authorization: IdentityProviders.Authorization
    let photoLibrary: PhotoLibrary
    let imageCache: URLCache
    let feedbackSender: (any FeedbackSender)?
    let trailers: TrailerLoading
    let shareEndings: ShareEndings
    let push: (any PushSystem)?
    let pickup: InvitationPickup?
    let ageAssurance: (any AgeAssurance)?
    let installSource: (any AppTransactionEnvironmentSource)?
    // Whether a member signed in on this iPhone before this launch.
    var member = false
    switch source {
    case .network:
      push = system
      keychain = SystemKeychain(accessGroup: configuration.appGroup)
      invitation = PendingInvitation(
        storage: SystemKeychain.invitation(accessGroup: configuration.appGroup)
      )
      transport = URLSessionTransport()
      member =
        try launch.endEarlierSession(
          keychain: keychain,
          serverURL: configuration.serverURL,
          clientHeader: configuration.clientHeader,
          transport: transport
        ) != nil
      // Only the Release app is associated with screenr.club, whose pickup
      // callback iOS hands to no other app.
      if host == .app, configuration.variant == .release {
        pickup = InvitationPickup(
          serverURL: configuration.serverURL,
          browser: .system,
          members: SystemKeychain.member(accessGroup: configuration.appGroup)
        )
      } else {
        pickup = nil
      }
      authorization = .system
      photoLibrary = .system
      imageCache = URLCache(
        memoryCapacity: 32 << 20,
        diskCapacity: 256 << 20,
        directory: URL.cachesDirectory.appending(path: "Images", directoryHint: .isDirectory)
      )
      feedbackSender = feedback
      trailers = .network
      shareEndings = .none
      ageAssurance = nil
      installSource = nil
    case .fixtures(let directory, let scenario):
      let token: String? =
        switch scenario.session {
        case .signedIn: FixtureTransport.token
        case .signedOut: nil
        case .expired: FixtureTransport.expiredToken
        }
      keychain = InMemoryKeychain(token: token)
      invitation = PendingInvitation()
      let fixtures = try FixtureTransport(directory: directory, scenario: scenario, host: host)
      transport = fixtures
      feedbackSender = fixtures.feedback
      authorization = .fixture
      photoLibrary = .fixture
      imageCache = URLCache(memoryCapacity: 16 << 20, diskCapacity: 0)
      // Trailers load nothing; the request log shows what they asked for.
      trailers = .recording(fixtures.recordWebLoad)
      // The request log shows how the share extension ended its request.
      shareEndings = .recording(fixtures.recordShareEnding)
      if let system {
        if let permission = scenario.push.permission {
          push = FixturePushSystem(permission: permission)
        } else {
          push = LoggedPushSystem(system, record: fixtures.recordPushPermission)
        }
      } else {
        push = nil
      }
      if host == .app, let outcome = scenario.pickup {
        pickup = InvitationPickup(
          serverURL: configuration.serverURL,
          browser: .fixture(FixtureInvitationPickup(outcome: outcome)),
          members: InMemoryKeychain()
        )
      } else {
        pickup = nil
      }
      ageAssurance = FixtureAgeAssurance(age: scenario.age, record: fixtures.recordAgeCheck)
      if let install = scenario.install {
        installSource = FixtureInstallSource(install: install)
      } else {
        installSource = nil
      }
    }
    let session = try SessionStore(keychain: keychain)
    if member || session.phase == .signedIn { pickup?.memberSignedIn() }
    let visits = VisitTracker()
    let images: ImageSource =
      switch source {
      case .network:
        ImageSource(
          serverURL: configuration.serverURL,
          clientHeader: configuration.clientHeader,
          session: session
        )
      // The fixture API serves no images, so tests never reach the network.
      // Solid posters come from a data URL.
      case .fixtures(_, let scenario):
        switch scenario.posters {
        case .placeholders: .none
        case .solid: .solidPosters
        case .white: .whitePosters
        }
      }
    self.init(
      api: ScreenrClient(
        serverURL: configuration.serverURL,
        clientHeader: configuration.clientHeader,
        session: session,
        transport: transport,
        observer: observer,
        visits: host == .app ? visits : nil
      ),
      session: session,
      invitation: invitation,
      identity: IdentityProviders(
        authorization: authorization,
        google: GoogleSignIn(clientID: configuration.googleClientID, transport: transport),
        pickup: pickup
      ),
      photoLibrary: photoLibrary,
      imageCache: imageCache,
      visits: visits,
      images: images,
      feedback: FeedbackService(sender: feedbackSender, logFile: logFile),
      trailers: trailers,
      shareEndings: shareEndings,
      push: push,
      ageAssurance: ageAssurance,
      installSource: installSource
    )
  }

  // Lets the requests in flight finish, then releases the client's and the
  // images' connections. Nothing sends through these services after.
  func close() {
    client?.close()
    imageSession.finishTasksAndInvalidate()
  }

  // Images send no cookies, and their responses' caching headers apply.
  static func imageConfiguration(cache: URLCache) -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.default
    configuration.urlCache = cache
    configuration.requestCachePolicy = .useProtocolCachePolicy
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    return configuration
  }
}

// Where the app's requests go. UI tests launch Screenr Dev against the
// checked-in fixtures with these launch arguments:
//
//   -ScreenrFixtures <path to ios/ScreenrKit/Fixtures>
//   -ScreenrFixtureViewer <username>          (default alice)
//   -ScreenrFixtureSession signedIn|signedOut|expired (default signedIn)
//   -ScreenrFixtureProfile complete|pending   (default complete)
//   -ScreenrFixtureTerms agreed|pending       (default agreed)
//   -ScreenrFixtureOverride <fixture name>    (repeatable)
//   -ScreenrFixtureFailure <fixture name>
//   -ScreenrFixtureLog <file for a line per API request>
//   -ScreenrFixtureUpdate <fixture name>      (repeatable)
//   -ScreenrFixtureUpdateSignal <file whose creation brings the updates>
//   -ScreenrFixtureOutageSignal <file whose existence fails every request>
//   -ScreenrFixtureHolds <directory where a file at a request's path holds it>
//   -ScreenrFixturePush undecided|allowed|denied|system (default undecided)
//   -ScreenrFixturePosters placeholders|solid|white (default placeholders)
//   -ScreenrFixturePickup found|missing|declined (default: no pickup)
//   -ScreenrFixtureAge notRequired|adult|minor|declined|failing
//                                             (default notRequired)
//   -ScreenrFixtureInstall appStore|testFlight (default: system AppTransaction)
//
// Release builds ignore them.
public enum APISource: Hashable, Sendable {
  case network
  case fixtures(directory: URL, scenario: FixtureScenario)

  public struct ArgumentError: Error, Hashable, Sendable, CustomStringConvertible {
    public let description: String
  }

  public init(arguments: [String], variant: AppConfiguration.Variant) throws(ArgumentError) {
    var directory: URL?
    var scenario = FixtureScenario()
    var remaining = arguments.dropFirst()[...]
    while let argument = remaining.popFirst() {
      guard argument.hasPrefix("-ScreenrFixture") else { continue }
      guard let value = remaining.popFirst() else {
        throw ArgumentError(description: "\(argument) needs a value")
      }
      switch argument {
      case "-ScreenrFixtures": directory = URL(filePath: value, directoryHint: .isDirectory)
      case "-ScreenrFixtureViewer": scenario.viewer = value
      case "-ScreenrFixtureOverride": scenario.overrides.append(value)
      case "-ScreenrFixtureFailure": scenario.failure = value
      case "-ScreenrFixtureLog": scenario.requestLog = URL(filePath: value)
      case "-ScreenrFixtureUpdate": scenario.updates.append(value)
      case "-ScreenrFixtureUpdateSignal": scenario.updateSignal = URL(filePath: value)
      case "-ScreenrFixtureOutageSignal": scenario.outageSignal = URL(filePath: value)
      case "-ScreenrFixtureHolds":
        scenario.holds = URL(filePath: value, directoryHint: .isDirectory)
      case "-ScreenrFixturePush":
        guard let push = FixtureScenario.Push(rawValue: value) else {
          throw ArgumentError(
            description: "\(argument) is undecided, allowed, denied, or system, not \(value)"
          )
        }
        scenario.push = push
      case "-ScreenrFixturePosters":
        guard let posters = FixtureScenario.Posters(rawValue: value) else {
          throw ArgumentError(description: "\(argument) is placeholders or solid, not \(value)")
        }
        scenario.posters = posters
      case "-ScreenrFixturePickup":
        guard let pickup = FixtureScenario.Pickup(rawValue: value) else {
          throw ArgumentError(
            description: "\(argument) is found, missing, or declined, not \(value)"
          )
        }
        scenario.pickup = pickup
      case "-ScreenrFixtureAge":
        guard let age = FixtureScenario.Age(rawValue: value) else {
          throw ArgumentError(
            description:
              "\(argument) is notRequired, adult, minor, declined, or failing, not \(value)"
          )
        }
        scenario.age = age
      case "-ScreenrFixtureInstall":
        guard let install = FixtureScenario.Install(rawValue: value) else {
          throw ArgumentError(description: "\(argument) is appStore or testFlight, not \(value)")
        }
        scenario.install = install
      case "-ScreenrFixtureSession":
        guard let session = FixtureScenario.Session(rawValue: value) else {
          throw ArgumentError(
            description: "\(argument) is signedIn, signedOut, or expired, not \(value)"
          )
        }
        scenario.session = session
      case "-ScreenrFixtureProfile":
        guard let profile = FixtureScenario.Profile(rawValue: value) else {
          throw ArgumentError(description: "\(argument) is complete or pending, not \(value)")
        }
        scenario.profile = profile
      case "-ScreenrFixtureTerms":
        guard let terms = FixtureScenario.Terms(rawValue: value) else {
          throw ArgumentError(description: "\(argument) is agreed or pending, not \(value)")
        }
        scenario.terms = terms
      default:
        throw ArgumentError(description: "Unknown launch argument \(argument)")
      }
    }
    guard variant == .dev, let directory else {
      self = .network
      return
    }
    self = .fixtures(directory: directory, scenario: scenario)
  }
}

extension EnvironmentValues {
  @Entry public var screenrAPI: any ScreenrAPI = MissingAPI()
  // Nil outside `.screenrServices(_:)`.
  @Entry public var identityProviders: IdentityProviders?
  // Nil outside `.screenrServices(_:)`.
  @Entry public var visitTracker: VisitTracker?
  @Entry public var imageSource = ImageSource.none
  @Entry public var avatarImages = AvatarImages.none
  @Entry public var posterImages = PosterImages.none
  @Entry public var photoLibrary: PhotoLibrary = .system
  @Entry public var feedbackService = FeedbackService.none
  @Entry public var trailerLoading = TrailerLoading.network
  @Entry public var installSource: (any AppTransactionEnvironmentSource)?
}

extension View {
  public func screenrServices(_ services: AppServices) -> some View {
    environment(\.screenrAPI, services.api)
      .environment(services.session)
      .environment(services.invitation)
      .environment(\.identityProviders, services.identity)
      .environment(\.visitTracker, services.visits)
      .environment(\.imageSource, services.images)
      .environment(\.avatarImages, services.avatars)
      .environment(\.posterImages, services.posters)
      .environment(\.photoLibrary, services.photoLibrary)
      .environment(\.feedbackService, services.feedback)
      .environment(\.trailerLoading, services.trailers)
      .environment(services.ageCheck)
      .environment(\.installSource, services.installSource)
      .asyncImageURLSession(services.imageSession)
  }
}

// The environment's default, so a view outside `.screenrServices(_:)` fails
// loudly instead of reaching no server.
private struct MissingAPI: ScreenrAPI {
  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    preconditionFailure("Inject the API with .screenrServices(_:) before sending \(request.route)")
  }
}
