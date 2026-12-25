import ScreenrKit
import SwiftUI
import UIKit

// Which notifications reach the member's iPhones as pushes, and whether iOS
// lets Screenr send them to this one: Turn on notifications until the member
// decides, or a way to iOS Settings once they turn them off.
struct PushSettingsSection: View {
  let settings: SettingsContext
  @Environment(PushNotifications.self) private var push
  @Environment(\.openURL) private var openURL

  init(_ settings: SettingsContext) {
    self.settings = settings
  }

  var body: some View {
    Section {
      switch push.permission {
      case .undecided:
        Button("Turn on notifications", systemImage: "bell.badge") {
          Task { await push.askForPermission() }
        }
      case .denied:
        Button("Open iOS Settings", systemImage: "gear") {
          if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
            openURL(url)
          }
        }
      case .allowed, .unknown:
        EmptyView()
      }
      if let saved = settings.page.pushSettings {
        ForEach(saved.kinds, id: \.self) { kind in
          // While a change saves, its switch keeps focus but ignores changes.
          Toggle(
            kind.title,
            isOn: Binding(
              get: { model.isOn(kind, saved: saved) == true },
              set: { enabled in Task { await model.set(kind, enabled) } }
            )
          )
        }
      }
      SettingsFailureRow(model.failure, at: .push)
    } header: {
      SectionHeading("Push notifications")
    } footer: {
      SettingsFooter(text: footer)
    }
    // The member may have changed the permission in iOS Settings.
    .task { await push.readPermission() }
  }

  private var model: PushSettingsModel { settings.models.push }

  private var footer: String {
    switch push.permission {
    case .denied:
      "Notifications are off for Screenr on this iPhone. Turn on Allow Notifications in iOS Settings to get them."
    case .undecided, .allowed, .unknown:
      "Get a notification on your iPhone as each of these happens."
    }
  }
}

extension PushKind {
  fileprivate var title: String {
    switch self {
    case .friendRequest: "Friend requests"
    case .friendAccepted: "Accepted friend requests"
    case .comment: "Comments on your posts"
    case .reply: "Replies to your comments"
    case .friendActivity: "Friend activity"
    case .recommendation: "Recommendations from your agent"
    case .mention: "Mentions"
    case .pick: "Titles friends save to watch with you"
    }
  }
}
