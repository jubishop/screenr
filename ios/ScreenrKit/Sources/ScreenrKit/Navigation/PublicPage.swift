import Foundation

// Public pages on screenr.club that open in Safari, since the app doesn't
// claim them in its universal links.
public enum PublicPage: String, CaseIterable, Hashable, Sendable, Identifiable {
  case privacy
  case terms
  case support
  case credits

  public var id: String { rawValue }

  public var title: String {
    switch self {
    case .privacy: "Privacy policy"
    case .terms: "Terms of Use"
    case .support: "Support"
    case .credits: "Catalog credits"
    }
  }

  public var systemImage: String {
    switch self {
    case .privacy: "hand.raised"
    case .terms: "doc.text"
    case .support: "questionmark.circle"
    case .credits: "film"
    }
  }

  public var url: URL {
    Destination.site.appending(path: rawValue)
  }
}
