@testable import ScreenrKit

// Preferences kept in memory for package tests, so swift test never leaves
// plist files in the Mac's preferences directory.
final class InMemoryDefaults: DefaultsStorage {
  private enum Value {
    case bool(Bool)
    case strings([String])
  }

  private var values: [String: Value] = [:]

  func bool(forKey key: String) -> Bool {
    guard case .bool(let value) = values[key] else { return false }
    return value
  }

  func set(_ value: Bool, forKey key: String) {
    values[key] = .bool(value)
  }

  func stringArray(forKey key: String) -> [String]? {
    guard case .strings(let value) = values[key] else { return nil }
    return value
  }

  func set(_ value: [String], forKey key: String) {
    values[key] = .strings(value)
  }

  func removeObject(forKey key: String) {
    values.removeValue(forKey: key)
  }
}
