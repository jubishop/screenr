import ScreenrKit
import SwiftUI

// The member's note on a recommendation, which their agent reads, or the
// dismissal of one with that note. A failure shows the server's words here
// and keeps the form, which can't close while it sends.
struct RecommendationFormSheet: View {
  let form: RecommendationForm
  let model: ForYouModel
  @FocusState private var editing: Bool

  private var sending: Bool { form.state == .saving }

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
            form.purpose == .note ? "Your note" : "Add a note for your agent (optional)",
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
      .disabled(sending)
      .safeAreaInset(edge: .bottom, spacing: 0) {
        FormNoteBar {
          Text(
            form.purpose == .note
              ? "Only you and your agent see it."
              : "Dismissing moves it to Past recommendations."
          )
        }
      }
      // A longer title for a dismissal is cut short beside its button.
      .navigationTitle(form.purpose == .note ? "Your note" : "Dismiss")
      .toolbarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", systemImage: "xmark", role: .cancel) { model.form = nil }
            .disabled(sending)
        }
        ToolbarItem(placement: .confirmationAction) {
          if sending {
            ProgressView()
          } else {
            send
              .disabled(!form.canSend)
          }
        }
      }
      .interactiveDismissDisabled(sending)
    }
    // A dismissal's note is optional, so only a note opens with the keyboard.
    .onAppear { editing = form.purpose == .note }
  }

  @ViewBuilder private var send: some View {
    switch form.purpose {
    case .note:
      Button("Save note", systemImage: "checkmark", role: .confirm) {
        Task { await model.send(form) }
      }
    case .dismissal:
      Button("Dismiss", role: .confirm) {
        Task { await model.send(form) }
      }
    }
  }
}
