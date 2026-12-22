import Foundation
import Observation

// The member's personal API key in Settings, as the web's Account page
// offers it. Revoke ends the key at once; Generate and Rotate open a
// `NewAPIKeyModel` sheet.
@MainActor
@Observable
public final class APIKeyModel {
  // The API's public documentation, and the guide to recommendations from an
  // AI agent, which open in Safari, since the app doesn't claim their paths.
  public static let documentation = Destination.site.appending(path: "docs/api")
  public static let recommendationsGuide = Destination.site
    .appending(path: "docs/recommendations")

  public private(set) var revoking = false
  // Why the last revocation did not happen.
  public private(set) var failure: String?

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let onChange: @MainActor () async -> Void

  // `onChange` reads the screen again after a change.
  public init(api: any ScreenrAPI, onChange: @escaping @MainActor () async -> Void) {
    self.api = api
    self.onChange = onChange
  }

  public func revoke() async {
    guard !revoking else { return }
    revoking = true
    failure = nil
    defer { revoking = false }
    do {
      _ = try await api.send(.revokeAPIKey)
    } catch {
      if error.kind != .cancelled {
        failure = error.explanation(otherwise: "Your API key could not be revoked. Try again.")
      }
      return
    }
    await onChange()
  }
}

// Making the member's API key, or rotating it, which ends the old one, in a
// sheet over Settings. The server makes a key only from a sign-in in the
// last ten minutes, so an older session first confirms it's the member with
// a new sign-in, by any method their account has, and the key follows
// without another tap. The whole key shows only here.
@MainActor
@Observable
public final class NewAPIKeyModel {
  public enum Step: Hashable, Sendable {
    case making
    // Signing in again. After a sign-in the server still found too old,
    // `failure` holds its reason.
    case verify
    // The new key, which no later read shows.
    case made(key: String)
    // No key was made; `failure` says why, and the member can try again.
    case failed
  }

  public private(set) var step = Step.making
  public private(set) var failure: String?
  // Confirms it's the member, with the sign-in screen's methods.
  public let signIn: SignInModel

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let onMake: @MainActor () async -> Void
  @ObservationIgnored private var sending = false
  @ObservationIgnored private var signedInAgain = false
  // The key's request after a confirming sign-in, which tests wait for.
  @ObservationIgnored private(set) var afterSignIn: Task<Void, Never>?

  // `onMake` reads the screen again once the key is made.
  public init(
    api: any ScreenrAPI,
    member: MemberConfirmation,
    providers: IdentityProviders,
    onMake: @escaping @MainActor () async -> Void
  ) {
    self.api = api
    self.onMake = onMake
    signIn = SignInModel(api: api, confirming: member, providers: providers)
    signIn.onConfirm { [weak self] in self?.confirmed() }
  }

  // Asks the server for a new key, once the sheet opens and again on Try
  // again. A key already made stays.
  public func make() async {
    if sending { return }
    if case .made = step { return }
    sending = true
    defer { sending = false }
    step = .making
    failure = nil
    let made: NewAPIKey
    do {
      made = try await api.send(.makeAPIKey)
    } catch {
      if error.asksForNewSignIn {
        signIn.useAnotherEmail()
        step = .verify
        // The sheet already asks for the first sign-in.
        if signedInAgain {
          failure = error.explanation(otherwise: "Confirm it’s you again with a new sign-in.")
        }
      } else {
        step = .failed
        if error.kind != .cancelled {
          failure = error.explanation(otherwise: "Your API key could not be made. Try again.")
        }
      }
      return
    }
    step = .made(key: made.key)
    await onMake()
  }

  private func confirmed() {
    guard step == .verify else { return }
    signedInAgain = true
    afterSignIn = Task { await make() }
  }
}
