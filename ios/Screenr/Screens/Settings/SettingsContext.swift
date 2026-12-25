import ScreenrKit
import SwiftUI

// What every Settings section reads: the loaded account screen, the signed-in
// member, a way to read the screen again after a change, the sections'
// models, and a way to open an editor sheet. Editor sheets and the models
// belong to the Settings screen rather than to a section, so a failed read,
// which hides the sections behind the error, keeps an open editor with its
// draft, a change in flight, a change's failure or confirmation, and a
// sign-out's failure alert.
struct SettingsContext {
  let page: AccountScreen
  let user: Person
  let screen: ScreenModel
  let models: SettingsModels
  let open: (SettingsEditor) -> Void

  func refresh() async {
    await screen.refresh()
  }
}

// The models of the sections that act in place rather than in an editor sheet.
struct SettingsModels {
  let photo: ProfilePhotoModel
  let push: PushSettingsModel
  let activityEmail: ActivityEmailModel
  let countFreeServices: CountFreeServicesModel
  let accountLink: AccountLinkModel
  let apiKey: APIKeyModel
  let signOut: SignOutModel

  // `refresh` reads the screen again after a change.
  init(
    api: any ScreenrAPI,
    providers: IdentityProviders,
    refresh: @escaping @MainActor () async -> Void
  ) {
    photo = ProfilePhotoModel(api: api)
    push = PushSettingsModel(api: api, onSave: refresh)
    activityEmail = ActivityEmailModel(api: api, onSave: refresh)
    countFreeServices = CountFreeServicesModel(api: api, onSave: refresh)
    accountLink = AccountLinkModel(api: api, providers: providers, onLink: refresh)
    apiKey = APIKeyModel(api: api, onChange: refresh)
    signOut = SignOutModel(api: api)
  }

  // Why the last change failed in each section that shows it in its own row.
  var failures: [SettingsFailurePlace: String] {
    [
      .push: push.failure,
      .activityEmail: activityEmail.failure,
      .countFreeServices: countFreeServices.failure,
      .signInMethods: accountLink.failure,
      .apiKey: apiKey.failure,
    ]
    .compactMapValues(\.self)
  }
}

// A section with a row for why its last change failed, which Settings scrolls
// to as the change fails.
enum SettingsFailurePlace: Hashable {
  case push
  case activityEmail
  case countFreeServices
  case signInMethods
  case apiKey
  case problemReports
}

// Why a section's last change failed, beneath its controls. This is a row
// rather than part of the footer because a list can scroll to a row that is
// off screen, but not to a footer.
struct SettingsFailureRow: View {
  let failure: String?
  let place: SettingsFailurePlace

  init(_ failure: String?, at place: SettingsFailurePlace) {
    self.failure = failure
    self.place = place
  }

  var body: some View {
    if let failure {
      FailureLabel(failure)
        .id(place)
    }
  }
}

// An editor that Settings shows as a sheet.
enum SettingsEditor: Identifiable {
  case profile(ProfileEditorModel)
  case streamingServices(StreamingServicesModel)
  case feedback(FeedbackModel)
  case deleteAccount(AccountDeletionModel)
  case newAPIKey(NewAPIKeyModel)

  var id: ObjectIdentifier {
    switch self {
    case .profile(let model): ObjectIdentifier(model)
    case .streamingServices(let model): ObjectIdentifier(model)
    case .feedback(let model): ObjectIdentifier(model)
    case .deleteAccount(let model): ObjectIdentifier(model)
    case .newAPIKey(let model): ObjectIdentifier(model)
    }
  }
}

// A setting's name and value. The value keeps the primary color, since the
// system's gray value color falls short of the audit's contrast check.
struct SettingRow: View {
  let title: String
  let value: String

  init(_ title: String, value: String) {
    self.title = title
    self.value = value
  }

  var body: some View {
    LabeledContent(title) {
      Text(value)
        .foregroundStyle(Color.primary)
    }
  }
}

// A section's footer, with what the last change did. The system's footer gray
// falls short of 4.5:1 contrast, so footers use `.muted`.
struct SettingsFooter: View {
  let text: String
  var status: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(text)
      if let status { Text(status) }
    }
    .foregroundStyle(.muted)
  }
}
