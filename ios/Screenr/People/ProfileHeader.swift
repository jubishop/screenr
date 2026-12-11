import ScreenrKit
import SwiftUI

// The top of a profile: the person's photo and @username beneath the
// navigation title's name, and the action their relationship offers: Watch
// together with a friend, beside the bell for their activity, or the friend
// request's next step. A failed action's message, or what the bell did,
// follows.
struct ProfileHeader: View {
  let profile: Profile
  let relationship: Relationship
  let actions: ProfileModel

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 16) {
        Avatar(profile.person, size: 64)
        VStack(alignment: .leading, spacing: 2) {
          Text(profile.person.displayName)
            .font(.title3.bold())
          Text("@" + profile.person.username)
            .foregroundStyle(.muted)
        }
      }
      if let action = relationship.action {
        HStack(spacing: 12) {
          actionButton(action)
          if let isOn = actions.activityNotifications(profile, relationship) {
            activityNotifications(isOn)
          }
        }
        .controlSize(.large)
      }
      if let failure = actions.failure {
        Text(failure)
          .foregroundStyle(.danger)
      }
      if let notice = actions.notice {
        Text(notice)
      }
    }
    .padding(.horizontal)
  }

  // The bell, filled while the viewer gets notifications about all of the
  // friend's activity. While a change saves, it shows the new choice and
  // ignores taps.
  private func activityNotifications(_ isOn: Bool) -> some View {
    Toggle(
      isOn: Binding(
        get: { isOn },
        set: { enabled in
          Task { await actions.setActivityNotifications(enabled, for: profile.person) }
        }
      )
    ) {
      Label("Activity notifications", systemImage: isOn ? "bell.fill" : "bell")
        .labelStyle(.iconOnly)
    }
    .toggleStyle(.button)
    // A button toggle is borderless while off; bordered keeps its capsule,
    // and the size of its hit region, in both states.
    .buttonStyle(.bordered)
  }

  @ViewBuilder
  private func actionButton(_ action: ProfileAction) -> some View {
    let label = PendingLabel(title: action.label, sending: actions.activity != .idle)
    switch action {
    case .watchTogether:
      NavigationLink(value: Destination.watchTogether(with: [profile.person.username])) {
        Text(action.label)
      }
      .buttonStyle(.accent)
    case .cancelRequest:
      Button {
        Task { await actions.run(action, for: profile.person) }
      } label: {
        label
      }
      .buttonStyle(.bordered)
      .disabled(actions.activity != .idle)
    case .acceptRequest, .sendRequest:
      Button {
        Task { await actions.run(action, for: profile.person) }
      } label: {
        label
      }
      .buttonStyle(.accent)
      .disabled(actions.activity != .idle)
    }
  }
}

// More actions in the toolbar: Unfriend for a friend, and Block, which each
// ask first, in `profileConfirmation(_:)`; then Report, which opens the
// report form, in `reporting(_:)`.
struct ProfileMenu: View {
  let person: Person
  let relationship: Relationship
  let actions: ProfileModel
  let reports: ReportModel

  var body: some View {
    Menu {
      ForEach(relationship.menu, id: \.self) { item in
        Button(item.label, role: .destructive) {
          actions.ask(item, about: person, relationship)
        }
      }
      if let report = ReportSubject(profile: person, relationship) {
        Button("Report") { reports.open(report) }
      }
    } label: {
      Label("More actions", systemImage: "ellipsis")
    }
    .accessibilityLabel("More actions for \(person.displayName)")
    .disabled(actions.activity != .idle)
  }
}

extension View {
  // Unfriend's or Block's confirmation, which closes if the friendship ends
  // elsewhere. The profile presents it outside its content, so a failed read
  // beneath leaves it open.
  func profileConfirmation(_ actions: ProfileModel) -> some View {
    modifier(ProfileConfirmationDialog(actions: actions))
  }
}

private struct ProfileConfirmationDialog: ViewModifier {
  let actions: ProfileModel

  func body(content: Content) -> some View {
    content
      .confirmationDialog(
        actions.confirmation?.title ?? "",
        isPresented: Binding(
          get: { actions.confirmation != nil },
          set: { if !$0 { actions.cancelConfirmation() } }
        ),
        titleVisibility: .visible,
        presenting: actions.confirmation
      ) { confirmation in
        Button(confirmation.action, role: .destructive) {
          Task { await actions.confirm(confirmation) }
        }
        Button("Cancel", role: .cancel) { actions.cancelConfirmation() }
      } message: { confirmation in
        Text(confirmation.message)
      }
  }
}

// The person's Want to watch, Watching, and Recommends pages, for the person
// and their friends, stacked as full-width rows in that order.
struct ProfileListLinks: View {
  let username: String

  var body: some View {
    VStack(spacing: 0) {
      ProfileListLink(
        name: "Want to watch",
        destination: .wantToWatch(username: username),
        identifier: "want-to-watch"
      )
      ProfileListLink(
        name: "Watching",
        destination: .watching(username: username),
        identifier: "watching"
      )
      ProfileListLink(
        name: "Recommends",
        destination: .recommends(username: username),
        identifier: "recommends"
      )
    }
  }
}

// One of the links. Its identifier tells it from a feed entry's Want to
// watch, Watching, or Recommend.
private struct ProfileListLink: View {
  let name: String
  let destination: Destination
  let identifier: String

  var body: some View {
    NavigationLink(value: destination) {
      HStack {
        Text(name)
          .font(.headline)
        Spacer(minLength: 8)
        Image(systemName: "chevron.right")
          .font(.footnote.bold())
          .foregroundStyle(.muted)
      }
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(identifier)
    .padding(.horizontal)
  }
}

// The person's friends, collapsed beneath a count as on the web, each
// opening their profile. Pending requests stay private.
struct ProfileFriends: View {
  let friends: [Person]
  @State private var expanded = false

  var body: some View {
    DisclosureGroup(isExpanded: $expanded) {
      VStack(alignment: .leading, spacing: 12) {
        ForEach(friends) { friend in
          NavigationLink(value: Destination.profile(username: friend.username)) {
            PersonLabel(person: friend)
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(.rect)
          }
          .buttonStyle(.plain)
        }
        if friends.isEmpty {
          Text("No friends to show yet.")
            .foregroundStyle(.muted)
        }
      }
      .padding(.top, 12)
    } label: {
      Text("Friends (\(friends.count))")
        .font(.headline)
    }
    .padding(.horizontal)
  }
}
