import ScreenrKit
import SwiftUI
import UIKit

// The member's personal API key, as the web's Account page shows it.
// Without a key, Generate API key opens a sheet that makes one. With a key,
// the section shows its start and dates, Rotate key, which asks first and
// opens the same sheet, and Revoke key, which asks first. API documentation
// opens the API's public documentation in Safari, and Recommendations guide
// how an AI agent uses the key to recommend titles.
struct APIKeySection: View {
  static let about =
    "Use a personal API key to read and change your Screenr data from your own scripts and tools. It can do anything you can in Screenr except manage your account. Keep it secret, like a password."

  let settings: SettingsContext
  @State private var askingToRotate = false
  @State private var askingToRevoke = false
  @Environment(\.screenrAPI) private var api
  @Environment(\.identityProviders) private var providers

  init(_ settings: SettingsContext) {
    self.settings = settings
  }

  var body: some View {
    Section {
      if let key = settings.page.apiKey {
        SettingRow("Key", value: "\(key.start)…")
        SettingRow("Created", value: Self.shown(key.createdAt))
        SettingRow("Last used", value: key.lastUsedAt.map(Self.shown) ?? "Never")
        Button {
          askingToRotate = true
        } label: {
          Label("Rotate key", systemImage: "arrow.triangle.2.circlepath")
        }
        .confirmationDialog(
          "Rotate your API key?",
          isPresented: $askingToRotate,
          titleVisibility: .visible
        ) {
          Button("Rotate key", role: .destructive) { openNewKey() }
          Button("Cancel", role: .cancel) {}
        } message: {
          Text("The current key stops working right away.")
        }
        Button(role: .destructive) {
          askingToRevoke = true
        } label: {
          DestructiveLabel(
            title: model.revoking ? "Revoking…" : "Revoke key",
            systemImage: "xmark.circle"
          )
        }
        .confirmationDialog(
          "Revoke your API key?",
          isPresented: $askingToRevoke,
          titleVisibility: .visible
        ) {
          Button("Revoke key", role: .destructive) {
            Task { await model.revoke() }
          }
          Button("Cancel", role: .cancel) {}
        } message: {
          Text("Scripts that use it stop working right away.")
        }
      } else {
        Button {
          openNewKey()
        } label: {
          Label("Generate API key", systemImage: "key")
        }
      }
      SettingsFailureRow(model.failure, at: .apiKey)
      Link(destination: APIKeyModel.documentation) {
        Label("API documentation", systemImage: "book")
      }
      Link(destination: APIKeyModel.recommendationsGuide) {
        Label("Recommendations guide", systemImage: "sparkles")
      }
    } header: {
      SectionHeading("API key")
    } footer: {
      SettingsFooter(text: Self.about)
    }
    .disabled(model.revoking)
  }

  private var model: APIKeyModel { settings.models.apiKey }

  private static func shown(_ date: Date) -> String {
    date.formatted(date: .abbreviated, time: .shortened)
  }

  private func openNewKey() {
    guard let providers else {
      preconditionFailure("Inject the services with .screenrServices(_:) before making a key")
    }
    let screen = settings.screen
    settings.open(
      .newAPIKey(
        NewAPIKeyModel(
          api: api,
          member: MemberConfirmation(account: settings.page, viewer: settings.user),
          providers: providers
        ) {
          await screen.refresh()
        }
      )
    )
  }
}

// Makes the key, first confirming it's the member with a new sign-in when
// the server asks, then shows it once with Copy key, as a sheet over
// Settings. Done closes it, and the key with it.
struct NewAPIKeySheet: View {
  let model: NewAPIKeyModel
  @State private var copied = false
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 24) {
          switch model.step {
          case .making:
            ProgressView("Making your API key…")
              .frame(maxWidth: .infinity)
          case .verify:
            Text("First, confirm it’s you by signing in again.")
              .font(.headline)
            if let failure = model.failure { FailureLabel(failure) }
            SignInControls(model: model.signIn)
          case .made(let key):
            made(key)
          case .failed:
            if let failure = model.failure { FailureLabel(failure) }
            Button {
              Task { await model.make() }
            } label: {
              Label("Try again", systemImage: "arrow.clockwise")
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
          }
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 24)
        .frame(maxWidth: 480, alignment: .leading)
        .frame(maxWidth: .infinity)
      }
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("New API key")
      .toolbarTitleDisplayMode(.inline)
      .toolbar {
        if case .made = model.step {
          ToolbarItem(placement: .confirmationAction) {
            Button("Done") { dismiss() }
          }
        } else {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel", systemImage: "xmark", role: .cancel) { dismiss() }
              .disabled(model.step == .making)
          }
        }
      }
      // The key shows only here, so only Done closes it.
      .interactiveDismissDisabled(model.step != .verify && model.step != .failed)
    }
    .task { await model.make() }
  }

  @ViewBuilder private func made(_ key: String) -> some View {
    Text("Copy your new API key now. You won’t be able to see it again.")
      .font(.headline)
    Text(key)
      .font(.body.monospaced())
      .textSelection(.enabled)
      .accessibilityIdentifier("New API key")
    Button {
      UIPasteboard.general.string = key
      copied = true
    } label: {
      Label("Copy key", systemImage: "doc.on.doc")
        .frame(maxWidth: .infinity)
    }
    .buttonStyle(.accent)
    .controlSize(.large)
    if copied {
      Text("Key copied.")
        .foregroundStyle(.muted)
    }
  }
}
