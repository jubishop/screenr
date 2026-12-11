import Foundation

// The My services filter on Find a title and profile title lists, off until
// the viewer turns it on.
public enum ServiceFilter: Hashable, Sendable {
  case allServices
  // Titles on the viewer's saved subscription services or free.
  case myServices

  // Whether the filter keeps a title with this access, which the server
  // decided.
  public func includes(_ access: ViewingAccess) -> Bool {
    switch self {
    case .allServices: true
    case .myServices: access == .available
    }
  }
}
