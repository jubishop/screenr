import ScreenrKit
import SwiftUI

// A composer's text field with @ mentions, as on the web: typing @ lists the
// friends who can be mentioned beneath the field, those whose name or
// username starts with what follows it, and tapping one puts their current
// name in the text. A picked name edits as one unit: deleting into it removes
// all of it, and typing inside it turns it back into plain text.
struct MentionField: View {
  let label: String
  let prompt: String
  let lines: ClosedRange<Int>
  let text: MentionDraft
  let setText: (MentionDraft) -> Void
  let picker: MentionPicker
  var focused: FocusState<Bool>.Binding
  // For UI tests to find the field; its label otherwise.
  var identifier: String?
  @State private var selection: TextSelection?

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      TextField(
        label,
        text: Binding(get: { text.body }, set: edit),
        selection: $selection,
        prompt: Text(prompt),
        axis: .vertical
      )
      .lineLimit(lines)
      .focused(focused)
      .padding(8)
      .background(
        Color(uiColor: .secondarySystemBackground),
        in: RoundedRectangle(cornerRadius: 8)
      )
      .accessibilityLabel(label)
      .accessibilityIdentifier(identifier ?? label)
      if !picker.suggestions.isEmpty {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(picker.suggestions) { person in
            Button {
              pick(person)
            } label: {
              PersonLabel(person: person)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("mention-\(person.username)")
          }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(RoundedRectangle(cornerRadius: 8).strokeBorder(.separator))
      }
    }
    .onChange(of: selection) { follow() }
    .onChange(of: text) { follow() }
    .onChange(of: focused.wrappedValue) { follow() }
    // VoiceOver says how many friends the list holds, as the web's status
    // does, since the list opens without moving focus from the field.
    .onChange(of: picker.suggestions.count) { _, count in
      guard count > 0 else { return }
      AccessibilityNotification.Announcement(
        "\(count) \(count == 1 ? "friend" : "friends") to mention"
      )
      .post()
    }
  }

  // Where the selection is in UTF-16 code units, if it is one range of the
  // text the field shows.
  private var selected: Range<Int>? {
    guard let selection, case .selection(let range) = selection.indices,
      range.upperBound <= text.body.endIndex
    else { return nil }
    return range.lowerBound.utf16Offset(in: text.body)..<range.upperBound.utf16Offset(in: text.body)
  }

  private func follow() {
    guard focused.wrappedValue, let selected, selected.isEmpty else {
      picker.follow(text, caret: nil)
      return
    }
    picker.follow(text, caret: selected.lowerBound)
  }

  private func edit(_ body: String) {
    let edited = text.editing(to: body, near: selected)
    setText(edited.draft)
    if let caret = edited.caret { place(caret, in: edited.draft.body) }
  }

  private func pick(_ person: Person) {
    guard let picked = picker.pick(person, in: text) else { return }
    setText(picked.draft)
    place(picked.caret, in: picked.draft.body)
  }

  private func place(_ caret: Int, in body: String) {
    let index = String.Index(utf16Offset: min(caret, body.utf16.count), in: body)
    selection = TextSelection(insertionPoint: index)
  }
}
