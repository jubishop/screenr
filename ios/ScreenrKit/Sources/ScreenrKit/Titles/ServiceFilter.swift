import Foundation

// The My services filter on Find a title and profile title lists, off until
// the viewer turns it on.
public enum ServiceFilter: Hashable, Sendable {
  case allServices
  // Titles on the viewer's saved services, by subscription or free, or free
  // on any service while their Count free services setting is on.
  case myServices

  // The filter's explanation, by whether the viewer's free services count.
  public static func note(countingFree: Bool) -> String {
    countingFree
      ? "Includes your saved services and free options." : "Includes your saved services."
  }

  // Where the filter keeps titles, as its messages name the place.
  static func place(countingFree: Bool) -> String {
    countingFree ? " on your services or free" : " on your services"
  }

  // Whether the filter keeps a title with this access, which the server
  // decided.
  public func includes(_ access: ViewingAccess) -> Bool {
    switch self {
    case .allServices: true
    case .myServices: access == .available
    }
  }
}
