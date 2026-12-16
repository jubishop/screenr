import Foundation
import Observation

// Apple's Declared Age Range service: whether the law where the person is
// requires apps to check their age category, and the age range they share.
// The app wraps the system's service; tests and fixture launches use fakes.
@MainActor
public protocol AgeAssurance {
  // True where the law requires the app to check the person's age category.
  func isRequired() async throws -> Bool
  // Asks for the person's age range around `gate`, which can show Apple's
  // sheet where they choose whether to share it.
  func declaredAge(gate: Int) async throws -> DeclaredAge
}

// What the person shares about their age.
public enum DeclaredAge: Hashable, Sendable {
  case declined
  // The youngest age in the shared range, or nil when it starts below the
  // lowest gate. Where the law requires the check, the system bounds the
  // range by the law's age categories rather than Screenr's gate.
  case shared(lowerBound: Int?)
}

// Screenr is for people 18 or older. Where the law requires apps to check the
// age category that Apple shares, the app checks it at each launch, before
// sign-in, and refuses anyone the category doesn't show to be an adult: a
// minor, someone who declines to share, and anyone whose check fails.
// Refusing a minor or a decline signs out a session saved before the
// refusal, which the share extension, notification actions, and shortcuts
// would otherwise use without a check; a failure, usually passing, keeps it.
// Elsewhere it never asks. The age stays in this check: the app never sends
// it to the server, keeps it, or logs it.
@MainActor
@Observable
public final class AgeCheck {
  public enum Phase: Hashable, Sendable {
    case checking
    case allowed
    case refused(Refusal)
  }

  public enum Refusal: Hashable, Sendable {
    // The shared range starts below 18.
    case minor
    // The person declined to share their age range.
    case declined
    // The check failed, such as when the service was unavailable.
    case failed
  }

  public static let minimumAge = 18

  public private(set) var phase = Phase.checking {
    didSet {
      guard phase != .checking else { return }
      let waiting = self.waiting
      self.waiting = []
      for continuation in waiting { continuation.resume(returning: phase == .allowed) }
    }
  }
  // The fixture launch's stand-in for Apple's service, which UI tests cannot
  // drive, or nil for the service the app passes to `check(using:)`.
  @ObservationIgnored private let fixture: (any AgeAssurance)?
  // Callers of `allows()` while the check runs.
  @ObservationIgnored private var waiting: [CheckedContinuation<Bool, Never>] = []
  // Where a refusal signs out the saved session.
  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let session: SessionStore

  public init(api: any ScreenrAPI, session: SessionStore, fixture: (any AgeAssurance)? = nil) {
    self.api = api
    self.session = session
    self.fixture = fixture
  }

  // Checks once while the phase is `checking`. A check that its task's
  // cancellation interrupts leaves the phase as it was, to check again.
  public func check(using system: any AgeAssurance) async {
    guard phase == .checking else { return }
    let service = fixture ?? system
    do {
      guard try await service.isRequired() else {
        phase = .allowed
        return
      }
      switch try await service.declaredAge(gate: Self.minimumAge) {
      case .shared(let lowerBound?) where lowerBound >= Self.minimumAge:
        phase = .allowed
      case .shared:
        phase = .refused(.minor)
        await signOut()
      case .declined:
        phase = .refused(.declined)
        await signOut()
      }
    } catch {
      guard !Task.isCancelled else { return }
      Log.app.notice("The age check failed", .error(error))
      phase = .refused(.failed)
    }
  }

  // Waits while the check runs, then says whether it let the person in, for
  // what must not reach the server before the check, such as a tapped
  // notification.
  public func allows() async -> Bool {
    switch phase {
    case .allowed: true
    case .refused: false
    case .checking: await withCheckedContinuation { waiting.append($0) }
    }
  }

  // Checks again after a refusal, such as once the person shares their age
  // range in Settings.
  public func retry() {
    if case .refused = phase { phase = .checking }
  }

  // Signs out the saved session, if any, as Sign out does: the server ends
  // it and the client removes its token, or if the server doesn't confirm,
  // it stays for the next refusal to try again. The server learns of a
  // sign-out, never the age, and the log lines, at most notice level, which
  // stays in the log file, don't name the refusal. The refusal replaces the
  // view whose task checked, cancelling that task, so the sign-out runs in a
  // task of its own.
  private func signOut() async {
    guard session.token != nil else { return }
    let api = api
    let signOut = Task {
      Log.session.info("Signing out the saved session")
      do throws(APIError) {
        _ = try await api.send(.signOut)
      } catch  where error.kind == .signedOut {
        Log.session.info("The saved session had already ended")
      } catch {
        Log.session.notice(
          "Could not sign out the saved session",
          .error(error),
          .identifier("request_id", error.requestID)
        )
      }
    }
    await signOut.value
  }
}
