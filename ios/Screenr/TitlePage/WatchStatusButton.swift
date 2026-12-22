import ScreenrKit
import SwiftUI

// The viewer's watch status for a title, or Want to watch while there is
// none, as a button that opens the status choices. `asking` is false at
// another card's button, as in `leavingConfirmation(_:at:asking:)`.
struct WatchStatusButton: View {
  let header: TitleHeader
  let model: TitlePageModel
  var asking = true
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      // The chevron marks it as a menu of statuses, unlike its neighbors.
      HStack(spacing: 6) {
        Label(header.statusLabel, systemImage: header.status == nil ? "plus" : "checkmark")
        MenuChevron()
      }
    }
    .buttonStyle(.feedAction(chosen: header.status != nil))
    .accessibilityIdentifier("watch-status")
    .leavingConfirmation(model, at: .status, asking: asking)
  }
}
