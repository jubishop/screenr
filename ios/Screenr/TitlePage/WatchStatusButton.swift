import ScreenrKit
import SwiftUI

// The viewer's watch status for a title, as a button that opens the status
// choices. `asking` is false at another card's button, as in
// `leavingConfirmation(_:at:asking:)`.
struct WatchStatusButton: View {
  enum Look {
    // The status's own icon and name, or "Watch" for none, as in a feed.
    case page
    // A checked status, or "Want to watch" with a plus for none, on a For you
    // card.
    case card
  }

  let header: TitleHeader
  let model: TitlePageModel
  let look: Look
  var asking = true
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      // The chevron marks it as a menu of statuses, unlike its neighbors.
      HStack(spacing: 6) {
        switch look {
        case .page:
          Label(header.statusShortName, systemImage: header.statusSymbol)
        case .card:
          Label(header.statusLabel, systemImage: header.status == nil ? "plus" : "checkmark")
        }
        MenuChevron()
      }
    }
    .buttonStyle(.feedAction(chosen: header.status != nil))
    .accessibilityIdentifier("watch-status")
    .leavingConfirmation(model, at: .status, asking: asking)
  }
}
