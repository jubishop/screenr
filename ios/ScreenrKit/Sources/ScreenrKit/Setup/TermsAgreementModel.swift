import Foundation
import Observation

// The terms agreement, as on the web, which every member gives once before
// anything else, so a new member before setup: one checkbox confirming
// they're 18 or older and agree to the terms of use, and Continue, which waits
// for it. The server records the agreement and words any problem.
@MainActor
@Observable
public final class TermsAgreementModel {
  public enum Activity: Hashable, Sendable {
    case idle
    case agreeing
  }

  // The public terms and privacy policy, which the agreement links to. They
  // open in Safari, since the app doesn't claim either page.
  public static let termsURL = Destination.site.appending(path: "terms")
  public static let privacyURL = Destination.site.appending(path: "privacy")

  // The checkbox.
  public var agreed = false
  public private(set) var activity = Activity.idle
  // What went wrong with the last attempt, in words for the member.
  public private(set) var failure: String?

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let onAgreed: @MainActor () async -> Void

  // `onAgreed` runs once the server records the agreement, such as to go on
  // to setup or the app.
  public init(api: any ScreenrAPI, onAgreed: @escaping @MainActor () async -> Void) {
    self.api = api
    self.onAgreed = onAgreed
  }

  public var canContinue: Bool { activity == .idle && agreed }

  public func agree() async {
    guard canContinue else { return }
    activity = .agreeing
    failure = nil
    defer { activity = .idle }
    do throws(APIError) {
      _ = try await api.send(.agreeTerms)
    } catch {
      failure = error.explanation(otherwise: "Could not save your agreement. Try again.")
      return
    }
    await onAgreed()
  }
}
