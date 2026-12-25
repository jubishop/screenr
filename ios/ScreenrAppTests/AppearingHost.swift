import SwiftUI

// Hosts a SwiftUI view in a test's window, and tells when it appears.
final class AppearingHost<Content: View>: UIHostingController<Content> {
  private let (appearances, appeared) = AsyncStream.makeStream(of: Void.self)

  func waitUntilItAppears() async {
    for await _ in appearances { return }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    appeared.yield()
  }
}
