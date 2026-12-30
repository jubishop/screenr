import Foundation

// iOS's push side for fixture launches, so UI tests never meet the system's
// permission prompt. It reports the scenario's permission, and a member who
// has not decided allows notifications when asked. It gets no device token,
// so the app never registers a device, and it leaves the badge and
// Notification Center alone, posting no alerts.
@MainActor
public final class FixturePushSystem: PushSystem {
  private var current: PushPermission

  public init(permission: PushPermission) {
    current = permission
  }

  public func permission() async -> PushPermission { current }

  public func requestPermission() async throws -> PushPermission {
    if current == .undecided { current = .allowed }
    return current
  }

  public func registerForRemoteNotifications() {}

  public func setBadgeCount(_ count: Int) async throws {}

  public func removeDeliveredNotifications() {}

  public func post(_ alert: FailedActionAlert) async throws {}
}

// iOS's own push side for fixture launches with the `system` permission.
// `record` sees `asking` as the app asks for the permission, and each permission
// iOS reports, for the request log, so a UI test knows whether iOS answered and
// whether its prompt is still to come.
@MainActor
public final class LoggedPushSystem: PushSystem {
  private let system: any PushSystem
  private let record: (String) throws -> Void

  public init(_ system: any PushSystem, record: @escaping (String) throws -> Void) {
    self.system = system
    self.record = record
  }

  public func permission() async -> PushPermission {
    log("asking")
    return logged(await system.permission())
  }

  public func requestPermission() async throws -> PushPermission {
    logged(try await system.requestPermission())
  }

  public func registerForRemoteNotifications() { system.registerForRemoteNotifications() }

  public func setBadgeCount(_ count: Int) async throws { try await system.setBadgeCount(count) }

  public func removeDeliveredNotifications() { system.removeDeliveredNotifications() }

  public func post(_ alert: FailedActionAlert) async throws { try await system.post(alert) }

  private func logged(_ permission: PushPermission) -> PushPermission {
    log("\(permission)")
    return permission
  }

  private func log(_ event: String) {
    do {
      try record(event)
    } catch {
      Log.push.warning("Logging the notification permission failed", .error(error))
    }
  }
}

extension FixtureScenario {
  // The push permission a fixture launch starts with, or `system` for iOS's
  // own permission and APNs registration, such as to check pushes that
  // `xcrun simctl push` sends.
  public enum Push: String, Hashable, Sendable {
    case undecided
    case allowed
    case denied
    case system

    // The fixture push system's permission, or nil for iOS's.
    public var permission: PushPermission? {
      switch self {
      case .undecided: .undecided
      case .allowed: .allowed
      case .denied: .denied
      case .system: nil
      }
    }
  }
}
