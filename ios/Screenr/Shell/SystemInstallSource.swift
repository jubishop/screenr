import ScreenrKit
import StoreKit

// Reads StoreKit's `AppTransaction` environment to tell TestFlight installs
// apart from App Store installs.
nonisolated struct SystemInstallSource: AppTransactionEnvironmentSource {
  func environment() async throws -> AppTransactionEnvironment? {
    switch try await AppTransaction.shared {
    case .verified(let transaction):
      switch transaction.environment {
      case .production: .production
      case .sandbox: .sandbox
      case .xcode: .xcode
      default: .other(transaction.environment.rawValue)
      }
    case .unverified:
      nil
    }
  }
}
