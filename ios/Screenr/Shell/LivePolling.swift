import ScreenrKit
import SwiftUI

extension View {
  // Keeps a live read current while the view is visible and the app is
  // active: it reports appearing, disappearing, and the app's activity, reads
  // on pull-to-refresh, and reads when a push notification arrives.
  func livePolling<Value: Decodable & Hashable & Sendable>(_ model: LiveRead<Value>) -> some View {
    modifier(PullToRefresh(model: model))
      .modifier(LivePolling(model: model))
  }
}

private struct LivePolling<Value: Decodable & Hashable & Sendable>: ViewModifier {
  let model: LiveRead<Value>
  @Environment(ShellModel.self) private var shell

  // The shell's activity is read when each event happens, not when the view
  // last rendered, so a view that appears as the app becomes active polls.
  func body(content: Content) -> some View {
    content
      .onAppear { model.appeared(appActive: shell.isAppActive) }
      .onDisappear { model.disappeared() }
      .onChange(of: shell.isAppActive) { _, isActive in model.appActivityChanged(isActive) }
      .onChange(of: shell.liveRefreshes) { model.refreshIfLive() }
  }
}

// Apart from `LivePolling`, which each push notification renders again: a new
// refresh action would change the environment, and with it render every menu
// on the screen again, which loses a tap in progress on an open one.
private struct PullToRefresh<Value: Decodable & Hashable & Sendable>: ViewModifier {
  let model: LiveRead<Value>

  func body(content: Content) -> some View {
    content.refreshable { await model.refresh() }
  }
}
