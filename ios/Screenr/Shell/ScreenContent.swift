import ScreenrKit
import SwiftUI

// A member screen's states: a spinner while it first loads, the error with
// Try again after a failed read, and the loaded screen. A failed read keeps
// the last loaded screen mounted beneath the error, hidden and disabled, so
// a confirmation dialog attached to a control in it stays open at that
// control and works once reads succeed again. iOS 27 points a dialog's
// popover at the view it's attached to, so one attached to the whole screen
// pointed near the top or middle of the screen, at no control.
struct ScreenContent<Content: View>: View {
  let model: ScreenModel
  @ViewBuilder let content: (Screen) -> Content

  var body: some View {
    // The states share one container, so the screen's root stays the same
    // view as they change. When the root itself changed, a confirmation
    // dialog attached outside this view stayed on screen through a failed
    // read but closed in SwiftUI's eyes, and its buttons did nothing.
    ZStack {
      if let screen = kept {
        // Only a failed read leaves the read without a value once loaded.
        content(screen)
          .keptBeneathFailure(hidden: model.value == nil)
      }
      switch model.phase {
      case .loading:
        ProgressView("Loading")
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      case .failed(let error):
        ReadFailureView(error: error) {
          await model.refresh()
        }
      case .loaded(let screen):
        switch screen.content {
        case .redirect:
          ProgressView("Loading")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .unknown:
          MessageView(
            title: "Update Screenr",
            systemImage: "arrow.down.app",
            message: "This page needs a newer version of Screenr."
          )
        default:
          EmptyView()
        }
      }
    }
  }

  // The screen the content shows: the last loaded one, unless it has none.
  private var kept: Screen? {
    guard let screen = model.lastLoaded else { return nil }
    switch screen.content {
    case .redirect, .unknown: return nil
    default: return screen
    }
  }
}

extension View {
  // Keeps a live read's last loaded content mounted, and while `hidden`,
  // beneath a failed read's error, hides it from sight, touch, and
  // accessibility. Disabling it takes the keyboard from a field in it and
  // disables its toolbar items; a confirmation dialog it presents stays open,
  // with its buttons working.
  func keptBeneathFailure(hidden: Bool) -> some View {
    opacity(hidden ? 0 : 1)
      .disabled(hidden)
      .allowsHitTesting(!hidden)
      .accessibilityHidden(hidden)
  }
}

// A failed read: the reason and Try again. Pull-to-refresh also reads again.
struct ReadFailureView: View {
  let error: APIError
  let retry: () async -> Void

  var body: some View {
    MessageView(title: title, systemImage: symbol, message: error.readExplanation) {
      Button("Try again") {
        Task { await retry() }
      }
      .buttonStyle(.bordered)
    }
  }

  private var title: String {
    switch error.kind {
    case .notFound: "Not found"
    case .offline: "No connection"
    default: "Screenr didn't load"
    }
  }

  private var symbol: String {
    switch error.kind {
    case .notFound: "questionmark.square.dashed"
    case .offline: "wifi.slash"
    default: "exclamationmark.triangle"
    }
  }
}
