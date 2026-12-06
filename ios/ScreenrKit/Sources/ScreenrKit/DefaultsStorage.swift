import Foundation

// Key-value preferences storage. The app and its extensions use UserDefaults;
// package tests use an in-memory store so swift test leaves no plist files in
// the Mac's preferences directory.
protocol DefaultsStorage {
  func bool(forKey key: String) -> Bool
  func set(_ value: Bool, forKey key: String)
  func stringArray(forKey key: String) -> [String]?
  func set(_ value: [String], forKey key: String)
  func removeObject(forKey key: String)
}

// Preferences stored in UserDefaults.
struct SystemDefaults: DefaultsStorage {
  private let defaults: UserDefaults

  init(_ defaults: UserDefaults) {
    self.defaults = defaults
  }

  func bool(forKey key: String) -> Bool {
    defaults.bool(forKey: key)
  }

  func set(_ value: Bool, forKey key: String) {
    defaults.set(value, forKey: key)
  }

  func stringArray(forKey key: String) -> [String]? {
    defaults.stringArray(forKey: key)
  }

  func set(_ value: [String], forKey key: String) {
    defaults.set(value, forKey: key)
  }

  func removeObject(forKey key: String) {
    defaults.removeObject(forKey: key)
  }
}
