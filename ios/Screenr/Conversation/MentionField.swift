import ScreenrKit
import SwiftUI

// A composer's text field with @ and # mentions, as on the web: typing @
// lists the friends who can be mentioned beneath the field, those whose name
// or username starts with what follows it, and # lists the titles the member
// has interacted with whose name does, with each one's kind and year.
// Tapping one puts the friend's current name, or the title's, in the text. A
// picked name edits as one unit: deleting into it removes all of it, and
// typing inside it turns it back into plain text.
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
  @State private var measure = Measure.settled
  @Environment(\.dynamicTypeSize) private var textSize

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      TextField(
        label,
        text: Binding(get: { text.body }, set: edit),
        selection: $selection,
        prompt: Text(prompt),
        axis: .vertical
      )
      .lineLimit(lines.lowerBound...(lines.upperBound + measure.extraLines))
      // After the text size changes, SwiftUI keeps the field's height for its
      // text laid out at the old size until the text changes: text that
      // wrapped at an accessibility size kept its lines' height once it fit
      // on one line at a smaller size. A different line limit has SwiftUI
      // measure the field again, so it takes one more line for a moment and
      // returns once the field has laid its text out at the new size.
      .onChange(of: textSize) {
        measure = .again
        Task { measure = .settled }
      }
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
          ForEach(picker.suggestions) { suggestion in
            Button {
              pick(suggestion)
            } label: {
              SuggestionLabel(suggestion: suggestion)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(identifier(of: suggestion))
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
    // VoiceOver says how many friends or titles the list holds, as the web's
    // status does, since the list opens without moving focus from the field.
    .onChange(of: picker.suggestions) { _, suggestions in
      guard let first = suggestions.first else { return }
      let count = suggestions.count
      let noun =
        switch first {
        case .person: count == 1 ? "friend" : "friends"
        case .title: count == 1 ? "title" : "titles"
        }
      AccessibilityNotification.Announcement("\(count) \(noun) to mention").post()
    }
  }

  private func identifier(of suggestion: MentionSuggestion) -> String {
    switch suggestion {
    case .person(let person): "mention-\(person.username)"
    case .title(let title): "mention-title-\(title.id)"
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

  private func pick(_ suggestion: MentionSuggestion) {
    guard let picked = picker.pick(suggestion, in: text) else { return }
    setText(picked.draft)
    place(picked.caret, in: picked.draft.body)
  }

  private func place(_ caret: Int, in body: String) {
    let index = String.Index(utf16Offset: min(caret, body.utf16.count), in: body)
    selection = TextSelection(insertionPoint: index)
  }
}

// Whether the field's line limit takes one more line, so SwiftUI measures the
// field again.
private enum Measure {
  case settled
  case again

  var extraLines: Int {
    switch self {
    case .settled: 0
    case .again: 1
    }
  }
}

// A suggestion's row: a friend's photo and name, or a title's name with its
// kind and year beneath.
private struct SuggestionLabel: View {
  let suggestion: MentionSuggestion

  var body: some View {
    switch suggestion {
    case .person(let person):
      PersonLabel(person: person)
    case .title(let title):
      VStack(alignment: .leading, spacing: 2) {
        Text(title.name)
          .font(.body.weight(.semibold))
        Text(title.details)
          .font(.subheadline)
          .foregroundStyle(.muted)
      }
      .multilineTextAlignment(.leading)
    }
  }
}
