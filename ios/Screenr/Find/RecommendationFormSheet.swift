import ScreenrKit
import SwiftUI

// The member's note on a recommendation, which their agent reads. A failure
// shows the server's words here and keeps the form, which can't close while it
// saves.
struct RecommendationFormSheet: View {
  let form: RecommendationForm
  let model: ForYouModel
  @FocusState private var editing: Bool

  private var saving: Bool { form.state == .saving }

  var body: some View {
    @Bindable var form = form
    NavigationStack {
      Form {
        if let failure = form.state.failure {
          Section {
            FailureLabel(failure)
          }
        }
        Section {
          TextField(
            "Your note",
            text: Binding(get: { form.text }, set: { form.setText($0) }),
            axis: .vertical
          )
          .lineLimit(3...8)
          .focused($editing)
        } header: {
          SectionHeading(form.name)
        }
        if form.canRemoveNote {
          Section {
            Button(role: .destructive) {
              form.isConfirmingRemoval = true
            } label: {
              DestructiveLabel(title: "Remove note", systemImage: "trash")
            }
            .confirmationDialog(
              "Remove your note? Its text will be erased.",
              isPresented: $form.isConfirmingRemoval,
              titleVisibility: .visible
            ) {
              Button("Remove", role: .destructive) {
                Task { await model.removeNote(form) }
              }
              Button("Cancel", role: .cancel) {}
            }
          }
        }
      }
      .disabled(saving)
      .safeAreaInset(edge: .bottom, spacing: 0) {
        FormNoteBar {
          Text("Only you and your agent see it.")
        }
      }
      .navigationTitle("Your note")
      .toolbarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", systemImage: "xmark", role: .cancel) { model.form = nil }
            .disabled(saving)
        }
        ToolbarItem(placement: .confirmationAction) {
          if saving {
            ProgressView()
          } else {
            Button("Save note", systemImage: "checkmark", role: .confirm) {
              Task { await model.send(form) }
            }
            .disabled(!form.canSend)
          }
        }
      }
      .interactiveDismissDisabled(saving)
    }
    .onAppear { editing = true }
  }
}
