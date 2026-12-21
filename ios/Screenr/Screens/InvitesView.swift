import ScreenrKit
import SwiftUI

// Invitations, `/invites`: create a link for up to 12 signups, share it, and
// revoke it. Settings opens it, and links open it in the Friends tab. The
// chosen limit lives outside the loaded content, so it outlasts a failed read.
struct InvitesView: View {
  let model: ScreenModel
  let destination: Destination
  @Environment(\.screenrAPI) private var api

  var body: some View {
    InvitationsScreen(
      screen: model,
      invitations: InvitationsModel(api: api) { [model] in await model.refresh() }
    )
  }
}

private struct InvitationsScreen: View {
  let screen: ScreenModel
  @State private var invitations: InvitationsModel
  @State private var revoking: Invitation?

  init(screen: ScreenModel, invitations: InvitationsModel) {
    self.screen = screen
    _invitations = State(initialValue: invitations)
  }

  var body: some View {
    ScreenContent(model: screen) { loaded in
      if case .invites(let page) = loaded.content {
        List {
          create
          if page.invitations.isEmpty {
            Section {
              Text("No active invitations.")
            } header: {
              SectionHeading("Active invitations")
            }
          }
          ForEach(Array(page.invitations.enumerated()), id: \.element.id) { index, invitation in
            InvitationSection(
              invitation: invitation,
              header: index == 0 ? "Active invitations" : nil,
              revoking: Binding(
                get: { revoking?.id == invitation.id },
                set: { asking in
                  if asking {
                    revoking = invitation
                  } else if revoking?.id == invitation.id {
                    revoking = nil
                  }
                }
              )
            ) {
              Task { await invitations.revoke(invitation) }
            }
          }
        }
      }
    }
  }

  private var create: some View {
    Section {
      Stepper(value: $invitations.limit, in: InvitationsModel.signupLimits) {
        LabeledContent("Maximum signups", value: "\(invitations.limit)")
      }
      Button {
        Task { await invitations.create() }
      } label: {
        Label(
          invitations.state == .creating ? "Creating…" : "Create invitation",
          systemImage: "link.badge.plus"
        )
      }
      .disabled(!invitations.canCreate)
    } header: {
      SectionHeading("New invitation")
    } footer: {
      VStack(alignment: .leading, spacing: 6) {
        Text("Only invite people 18 or older.")
        Text(
          "Invite someone to Screenr. Your link works for 30 days. When someone completes signup through it, you automatically become friends."
        )
        if let failure = invitations.failure {
          FailureLabel(failure)
        } else if let status = invitations.status {
          Text(status)
        }
      }
      .foregroundStyle(.muted)
    }
  }
}

// One active link: its signups and expiry, who joined through it, Share, and
// Revoke, which asks first.
private struct InvitationSection: View {
  let invitation: Invitation
  let header: String?
  @Binding var revoking: Bool
  let revoke: () -> Void

  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: 2) {
        Text("\(invitation.uses) of \(invitation.maxUses) signups")
          .font(.headline)
        Text("Expires \(invitation.expiresAt.formatted(date: .long, time: .omitted))")
          .font(.subheadline)
      }
      ForEach(invitation.joined, id: \.username) { person in
        NavigationLink(value: Destination.profile(username: person.username)) {
          Text("Joined: \(person.displayName) (@\(person.username))")
        }
      }
      if let link = invitation.link {
        ShareLink(
          item: link,
          subject: Text("Join me on Screenr"),
          message: Text("Join me on Screenr"),
          preview: SharePreview("Join me on Screenr")
        ) {
          Label("Share invitation link", systemImage: "square.and.arrow.up")
        }
      }
      Button(role: .destructive) {
        revoking = true
      } label: {
        DestructiveLabel(title: "Revoke invitation", systemImage: "xmark.circle")
      }
      .confirmationDialog(
        "Revoke this invitation? Its link will stop working.",
        isPresented: $revoking,
        titleVisibility: .visible
      ) {
        Button("Revoke", role: .destructive, action: revoke)
        Button("Cancel", role: .cancel) {}
      }
    } header: {
      if let header { SectionHeading(header) }
    }
  }
}
