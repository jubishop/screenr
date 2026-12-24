import ScreenrKit
import SwiftUI

// Settings: the account screen at `/account`, in the sheet that the You tab's
// gear opens. Each section is its own view in Settings/ and takes a
// `SettingsContext`, so a new setting adds its section here in one line.
struct AccountView: View {
  let model: ScreenModel
  let destination: Destination
  @Environment(\.screenrAPI) private var api
  @Environment(\.identityProviders) private var providers

  var body: some View {
    SettingsScreen(
      model: model,
      models: SettingsModels(api: api, providers: injectedProviders) { [model] in
        await model.refresh()
      }
    )
  }

  private var injectedProviders: IdentityProviders {
    guard let providers else {
      preconditionFailure("Inject the services with .screenrServices(_:) before linking")
    }
    return providers
  }
}

// The editor sheets and the sections' models live here, outside the screen's
// content, so a failed read, which hides the sections behind the error,
// keeps an open editor with its draft, a change in flight, a change's failure
// or confirmation, and a sign-out's failure alert. As a change fails, the list
// scrolls just far enough to show why, which can be far below its control.
private struct SettingsScreen: View {
  let model: ScreenModel
  @State private var models: SettingsModels
  @State private var editor: SettingsEditor?
  @Environment(ProblemReportsModel.self) private var problemReports

  init(model: ScreenModel, models: SettingsModels) {
    self.model = model
    _models = State(initialValue: models)
  }

  var body: some View {
    ScreenContent(model: model) { screen in
      if case .account(let page) = screen.content {
        let settings = SettingsContext(
          page: page,
          user: screen.user,
          screen: model,
          models: models,
          open: { editor = $0 }
        )
        ScrollViewReader { proxy in
          List {
            ProfileSection(settings)
            PhotoSection(settings)
            InvitationsSection(settings)
            PushSettingsSection(settings)
            ActivityEmailSection(settings)
            StreamingServicesSection(settings)
            SignInMethodsSection(settings)
            APIKeySection(settings)
            FeedbackSection(settings)
            ProblemReportsSection()
            AboutSection()
            SignOutSection(settings)
            DeleteAccountSection(settings)
          }
          .onChange(of: failures) { old, new in
            guard let failed = new.first(where: { old[$0.key] != $0.value }) else { return }
            withAnimation { proxy.scrollTo(failed.key) }
          }
        }
      }
    }
    .keyboardSafeSheet(item: $editor) { editor in
      switch editor {
      case .profile(let model): ProfileEditorSheet(model: model)
      case .streamingServices(let model): StreamingServicesSheet(model: model)
      case .feedback(let model): FeedbackSheet(model: model)
      case .deleteAccount(let model): AccountDeletionSheet(model: model)
      case .newAPIKey(let model): NewAPIKeySheet(model: model)
      }
    }
    .signOutFailure(models.signOut)
  }

  private var failures: [SettingsFailurePlace: String] {
    var failures = models.failures
    failures[.problemReports] = problemReports.failure
    return failures
  }
}
