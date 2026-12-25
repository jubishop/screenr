import ScreenrKit
import SwiftUI

// Whether the app sends reports of its crashes and other problems by itself.
// This iPhone keeps the choice, so it needs nothing from the account screen.
struct ProblemReportsSection: View {
  @Environment(ProblemReportsModel.self) private var model

  var body: some View {
    @Bindable var model = model
    Section {
      Toggle("Send problem reports", isOn: $model.isOn)
      SettingsFailureRow(model.failure, at: .problemReports)
    } header: {
      SectionHeading("Problem reports")
    } footer: {
      SettingsFooter(
        text:
          "Screenr sends reports of crashes, errors, and performance on this iPhone, so we can fix problems. They carry an ID for your account, but never your name or anything you write. Feedback you send goes either way."
      )
    }
  }
}
