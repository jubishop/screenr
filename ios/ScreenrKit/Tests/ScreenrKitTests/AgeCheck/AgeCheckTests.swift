import Foundation
import Testing

@testable import ScreenrKit

// The launch's age check, against a fake of Apple's Declared Age Range
// service.
@MainActor
struct AgeCheckTests {
  // Answers as the test sets it up, and records each gate the check asks
  // about.
  @MainActor
  final class FakeAgeAssurance: AgeAssurance {
    struct Failure: Error {}

    var required: Result<Bool, Failure>
    var answers: [Result<DeclaredAge, Failure>]
    // Runs as each age range is answered, such as to cancel the check's task.
    var answering: () -> Void = {}
    private(set) var gates: [Int] = []

    init(required: Result<Bool, Failure> = .success(true), answers: [DeclaredAge] = []) {
      self.required = required
      self.answers = answers.map { .success($0) }
    }

    func isRequired() async throws -> Bool {
      try Task.checkCancellation()
      return try required.get()
    }

    func declaredAge(gate: Int) async throws -> DeclaredAge {
      gates.append(gate)
      guard !answers.isEmpty else {
        Issue.record("The check asked for an age range more times than the test expected")
        throw Failure()
      }
      answering()
      return try answers.removeFirst().get()
    }
  }

  // Fails a request sent from a cancelled task, as URLSession does.
  struct CancellableTransport: HTTPTransport {
    let base: RecordingTransport

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
      if Task.isCancelled { throw URLError(.cancelled) }
      return try await base.send(request)
    }
  }

  @Test func neverAsksWhereTheLawDoesNotRequireIt() async throws {
    let service = FakeAgeAssurance(required: .success(false))
    let check = try Self.check()

    #expect(check.phase == .checking)
    await check.check(using: service)

    #expect(check.phase == .allowed)
    #expect(service.gates.isEmpty)
  }

  @Test(arguments: [18, 21])
  func allowsAnAdultWhereTheLawRequiresIt(lowerBound: Int) async throws {
    let service = FakeAgeAssurance(answers: [.shared(lowerBound: lowerBound)])
    let check = try Self.check()

    await check.check(using: service)

    #expect(check.phase == .allowed)
    #expect(service.gates == [18])
  }

  // A range that starts below 18 doesn't show the person is an adult, and
  // one with no lower bound starts below the lowest gate.
  @Test(arguments: [nil, 13, 16, 17])
  func refusesAMinor(lowerBound: Int?) async throws {
    let service = FakeAgeAssurance(answers: [.shared(lowerBound: lowerBound)])
    let check = try Self.check()

    await check.check(using: service)

    #expect(check.phase == .refused(.minor))
  }

  @Test func refusesSomeoneWhoDeclinesToShare() async throws {
    let service = FakeAgeAssurance(answers: [.declined])
    let check = try Self.check()

    await check.check(using: service)

    #expect(check.phase == .refused(.declined))
  }

  // Without knowing whether the law applies, the check can't let anyone in.
  @Test func refusesWhenTheServiceCannotSayWhetherTheLawApplies() async throws {
    let service = FakeAgeAssurance(required: .failure(FakeAgeAssurance.Failure()))
    let check = try Self.check()

    await check.check(using: service)

    #expect(check.phase == .refused(.failed))
    #expect(service.gates.isEmpty)
  }

  @Test func refusesWhenAskingForTheAgeRangeFails() async throws {
    let service = FakeAgeAssurance()
    service.answers = [.failure(FakeAgeAssurance.Failure())]
    let check = try Self.check()

    await check.check(using: service)

    #expect(check.phase == .refused(.failed))
  }

  // Someone who declined can share their age range in Settings, then try
  // again.
  @Test func checksAgainOnRetry() async throws {
    let service = FakeAgeAssurance(answers: [.declined, .shared(lowerBound: 18)])
    let check = try Self.check()
    await check.check(using: service)

    check.retry()
    #expect(check.phase == .checking)
    await check.check(using: service)

    #expect(check.phase == .allowed)
    #expect(service.gates == [18, 18])
  }

  // Each check runs once: SwiftUI can run the checking view's task again,
  // such as when the view reappears, and nothing asks once it passed.
  @Test func checksOnlyWhileChecking() async throws {
    let service = FakeAgeAssurance(answers: [.shared(lowerBound: 18)])
    let check = try Self.check()
    await check.check(using: service)

    await check.check(using: service)
    check.retry()

    #expect(check.phase == .allowed)
    #expect(service.gates == [18])
  }

  // A check whose view went away mid-check is no failure: the phase stays,
  // so the check runs again when the view returns.
  @Test func keepsCheckingWhenCancelled() async throws {
    let service = FakeAgeAssurance(answers: [.shared(lowerBound: 18)])
    let check = try Self.check()

    let task = Task { await check.check(using: service) }
    task.cancel()
    await task.value

    #expect(check.phase == .checking)
    await check.check(using: service)
    #expect(check.phase == .allowed)
  }

  // A session saved before a refusal, such as by a build without the check,
  // would let the share extension post, a notification's actions act, and a
  // shortcut run, since they use it and run no check. So refusing a minor or
  // a decline signs it out: the server ends it, which drops its push
  // devices, and the Keychain the extensions share forgets it.
  @Test(
    arguments: [(.shared(lowerBound: 16), .minor), (.declined, .declined)]
      as [(DeclaredAge, AgeCheck.Refusal)]
  )
  func signsOutASavedSessionWhenItRefuses(age: DeclaredAge, refusal: AgeCheck.Refusal)
    async throws
  {
    let test = try TestClient(token: "signed-token", replies: [try .json(200, ["success": true])])
    let check = Self.services(api: test.client, session: test.session).ageCheck

    await check.check(using: FakeAgeAssurance(answers: [age]))

    #expect(check.phase == .refused(refusal))
    #expect(test.transport.requests.map { $0.url?.path() } == ["/api/auth/sign-out"])
    #expect(test.header("Authorization") == "Bearer signed-token")
    #expect(test.session.phase == .signedOut)
    #expect(try test.keychain.read() == nil)
  }

  @Test(arguments: [DeclaredAge.shared(lowerBound: 16), .declined])
  func sendsNothingWithoutASavedSession(age: DeclaredAge) async throws {
    let test = try TestClient(replies: [])
    let check = Self.services(api: test.client, session: test.session).ageCheck

    await check.check(using: FakeAgeAssurance(answers: [age]))

    #expect(test.transport.requests.isEmpty)
  }

  // A failure, such as offline, is usually passing, so the session stays for
  // the next launch's check.
  @Test func keepsTheSessionWhenTheCheckFails() async throws {
    let test = try TestClient(token: "signed-token", replies: [])
    let check = Self.services(api: test.client, session: test.session).ageCheck
    let service = FakeAgeAssurance()
    service.answers = [.failure(FakeAgeAssurance.Failure())]

    await check.check(using: service)

    #expect(check.phase == .refused(.failed))
    #expect(test.transport.requests.isEmpty)
    #expect(test.session.phase == .signedIn)
    #expect(try test.keychain.read() == "signed-token")
  }

  // A sign-out the server doesn't confirm keeps the session, as Sign out does
  // elsewhere, and the next refusal, on Try again or at the next launch,
  // signs out again. Once signed out, a refusal sends nothing.
  @Test func signsOutAgainWhenTheServerDidNotConfirm() async throws {
    let test = try TestClient(
      token: "signed-token",
      replies: [.failure(URLError(.notConnectedToInternet)), try .json(200, ["success": true])]
    )
    let check = Self.services(api: test.client, session: test.session).ageCheck
    let service = FakeAgeAssurance(answers: [.declined, .declined, .declined])

    await check.check(using: service)
    #expect(test.session.phase == .signedIn)
    #expect(try test.keychain.read() == "signed-token")
    check.retry()
    await check.check(using: service)
    #expect(test.session.phase == .signedOut)
    #expect(try test.keychain.read() == nil)
    check.retry()
    await check.check(using: service)

    #expect(check.phase == .refused(.declined))
    #expect(test.transport.requests.count == 2)
  }

  // The refusal replaces the view whose task checked, which cancels that
  // task, so the sign-out runs on in a task of its own.
  @Test func signsOutThoughTheCheckIsCancelled() async throws {
    let keychain = InMemoryKeychain(token: "signed-token")
    let session = try SessionStore(keychain: keychain)
    let transport = RecordingTransport([try .json(200, ["success": true])])
    let client = ScreenrClient(
      serverURL: try #require(URL(string: "http://localhost:3000")),
      clientHeader: "ios/1.0/7",
      session: session,
      transport: CancellableTransport(base: transport),
      notifications: NotificationCenter()
    )
    let check = Self.services(api: client, session: session).ageCheck
    let service = FakeAgeAssurance(answers: [.declined])
    var checking: Task<Void, Never>?
    service.answering = { checking?.cancel() }

    checking = Task { await check.check(using: service) }
    await checking?.value

    #expect(check.phase == .refused(.declined))
    #expect(transport.requests.count == 1)
    #expect(session.phase == .signedOut)
    #expect(try keychain.read() == nil)
  }

  // Fixture launches answer from the scenario, not Apple's service, which UI
  // tests cannot drive.
  @Test func answersFromTheFixtureInFixtureLaunches() async throws {
    let expected: [(FixtureScenario.Age, AgeCheck.Phase)] = [
      (.notRequired, .allowed),
      (.adult, .allowed),
      (.minor, .refused(.minor)),
      (.declined, .refused(.declined)),
      (.failing, .refused(.failed)),
    ]
    for (age, phase) in expected {
      let system = FakeAgeAssurance(answers: [.shared(lowerBound: 18)])
      let check = try Self.check(fixture: FixtureAgeAssurance(age: age))

      await check.check(using: system)

      #expect(check.phase == phase, "\(age)")
      #expect(system.gates.isEmpty, "\(age)")
    }
  }

  // Fixture launches' services answer from the launch arguments' age, and
  // write each question to the request log, where UI tests see whether the
  // app asked. A refusal signs out the scenario's saved session.
  @Test func fixtureServicesAnswerAndLogTheAge() async throws {
    let configuration = try AppConfiguration(infoDictionary: [
      "ScreenrVariant": "dev",
      "ScreenrServerURL": "http://localhost:3000",
      "ScreenrAppGroup": "group.com.artisanalsoftware.Screenr.dev",
      "ScreenrGoogleClientID": "1083-abc.apps.googleusercontent.com",
      "CFBundleShortVersionString": "1.0",
      "CFBundleVersion": "1",
    ])
    let expected: [([String], AgeCheck.Phase, String)] = [
      ([], .allowed, "AGE required\n"),
      (
        ["-ScreenrFixtureAge", "minor"], .refused(.minor),
        "AGE required\nAGE range 18\nPOST /api/auth/sign-out {}\n"
      ),
    ]
    for (age, phase, lines) in expected {
      let log = FileManager.default.temporaryDirectory
        .appending(path: "age-check-\(UUID().uuidString).log")
      defer {
        do {
          try FileManager.default.removeItem(at: log)
        } catch {
          Issue.record("Could not remove \(log.path()): \(error)")
        }
      }
      let services = try AppServices(
        configuration: configuration,
        arguments: [
          "Screenr", "-ScreenrFixtures", TestFixtures.directory.path(), "-ScreenrFixtureLog",
          log.path(),
        ] + age
      )
      let system = FakeAgeAssurance(answers: [.shared(lowerBound: 18)])

      await services.ageCheck.check(using: system)

      #expect(services.ageCheck.phase == phase, "\(age)")
      #expect(try String(contentsOf: log, encoding: .utf8) == lines, "\(age)")
      #expect(system.gates.isEmpty, "\(age)")
    }
  }

  @Test func readsTheFixtureAgeFromTheLaunchArguments() throws {
    let directory = URL(filePath: "/f", directoryHint: .isDirectory)
    let plain = try APISource(arguments: ["Screenr", "-ScreenrFixtures", "/f"], variant: .dev)
    #expect(plain == .fixtures(directory: directory, scenario: FixtureScenario()))
    #expect(FixtureScenario().age == .notRequired)

    for age in ["notRequired", "adult", "minor", "declined", "failing"] {
      let source = try APISource(
        arguments: ["Screenr", "-ScreenrFixtures", "/f", "-ScreenrFixtureAge", age],
        variant: .dev
      )
      guard case .fixtures(_, let scenario) = source else {
        Issue.record("Expected the fixture API")
        return
      }
      #expect(scenario.age.rawValue == age)
    }
    #expect(throws: APISource.ArgumentError.self) {
      try APISource(arguments: ["Screenr", "-ScreenrFixtureAge", "teen"], variant: .dev)
    }
  }

  // A check for someone without a saved session, whose refusal sends nothing.
  private static func check(fixture: (any AgeAssurance)? = nil) throws -> AgeCheck {
    let test = try TestClient(replies: [])
    return AgeCheck(api: test.client, session: test.session, fixture: fixture)
  }

  // The app's services, whose age check signs out `session` through `api`.
  private static func services(api: any ScreenrAPI, session: SessionStore) -> AppServices {
    AppServices(
      api: api,
      session: session,
      identity: IdentityProviders(
        authorization: .system,
        google: GoogleSignIn(
          clientID: GoogleSignInTests.clientID,
          transport: RecordingTransport([])
        )
      )
    )
  }
}
