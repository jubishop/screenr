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
      switch look {
      case .page:
        WatchStatusLabel(name: header.statusShortName, symbol: header.statusSymbol)
      case .card:
        WatchStatusLabel(
          name: header.statusLabel,
          symbol: header.status == nil ? "plus" : "checkmark"
        )
      }
    }
    .buttonStyle(.feedAction(chosen: header.status != nil))
    .accessibilityIdentifier("watch-status")
    .leavingConfirmation(model, at: .status, asking: asking)
  }
}

// A watch status between its icon and the chevron that marks its button as a
// menu of statuses, unlike the button's neighbors.
struct WatchStatusLabel: View {
  let name: String
  let symbol: String

  var body: some View {
    HStack(spacing: 6) {
      Label(name, systemImage: symbol)
      MenuChevron()
    }
  }
}
