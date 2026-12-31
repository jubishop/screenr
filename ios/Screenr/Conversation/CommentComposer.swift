import ScreenrKit
import SwiftUI

// The one form for a reply, a comment on an entry, and a new conversation:
// the text field, Contains spoilers, Cancel, and the posting button. It opens
// focused, and Cancel keeps the draft, which its model holds. A failure shows
// beneath the form until the next post. In a feed, it tells the feed when it
// has focus, so the feed can show it above the keyboard.
struct CommentComposer<Context: View>: View {
  // The text field's name, such as "Add your reply".
  let fieldLabel: String
  let submitLabel: String
  // The text with its mentions, and @'s suggestions.
  let text: MentionDraft
  let setText: (MentionDraft) -> Void
  let mentions: MentionPicker
  @Binding var spoiler: Bool
  let state: WriteState
  let canPost: Bool
  let post: () -> Void
  let cancel: () -> Void
  // Shown above the field, such as the reply's destination or season pickers.
  @ViewBuilder var context: () -> Context
  @FocusState private var focused: Bool
  // The field takes focus as the composer opens, and not again when its
  // screen reappears, such as after a pop or a tab switch: a keyboard that
  // came back as that transition animates could deadlock the app, as one
  // could under a closing sheet (see `keyboardSafeSheet(item:content:)`).
  // The reader taps the field to go on.
  @State private var opening = Opening.pending
  @State private var place = ComposerPlace()
  @Environment(\.composerFocus) private var composerFocus

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      context()
      // The field's place includes the suggestions beneath it, so the feed
      // keeps them above the keyboard too.
      MentionField(
        label: fieldLabel,
        prompt: "What do you think?",
        lines: 3...10,
        text: text,
        setText: setText,
        picker: mentions,
        focused: $focused
      )
      .onGeometryChange(for: CGFloat.self, of: \.size.height) { place.fieldHeight = $0 }
      .id(place.field)
      Toggle("Contains spoilers", isOn: $spoiler)
      HStack {
        Button("Cancel", action: cancel)
          .buttonStyle(.feedAction)
        Spacer()
        Button(action: post) {
          Text(state == .saving ? "Posting…" : submitLabel)
        }
        .buttonStyle(PostButtonStyle())
        .disabled(!canPost)
      }
      if case .failed(let message) = state {
        Text(message)
          .font(.footnote)
          .foregroundStyle(.danger)
      }
    }
    .padding(12)
    .background(RoundedRectangle(cornerRadius: 12).strokeBorder(.separator))
    .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .named(FeedContent())) }) {
      place.frame = $0
    }
    .id(place.composer)
    .onAppear {
      composerFocus?.opened(place)
      guard opening == .pending else { return }
      opening = .focused
      focused = true
    }
    .onChange(of: focused) { _, focused in
      if focused { composerFocus?.took(place) } else { composerFocus?.lost(place) }
    }
    // The field may grow a line, suggestions open beneath it, or a failure
    // show beneath Post. A change of text size, which also resizes the
    // composer, leaves the feed's place.
    .onChange(of: text) { if focused { composerFocus?.changed(place) } }
    .onChange(of: mentions.suggestions) { if focused { composerFocus?.changed(place) } }
    .onChange(of: state) { if focused { composerFocus?.changed(place) } }
    .onDisappear {
      composerFocus?.lost(place)
      composerFocus?.closed(place)
    }
  }
}

// Where a composer is, for a feed to scroll it into view and keep it still:
// the IDs of the composer and its text field, the composer's place in the
// feed's content, and the field's height. Measuring changes no state, so the
// composer does not render again.
final class ComposerPlace {
  private let id = UUID()
  var frame = CGRect.zero
  var fieldHeight = 0.0

  var composer: ComposerScrollID { ComposerScrollID(composer: id, part: .composer) }
  var field: ComposerScrollID { ComposerScrollID(composer: id, part: .field) }
}

struct ComposerScrollID: Hashable {
  enum Part {
    case composer
    case field
  }

  let composer: UUID
  let part: Part
}

// Whether a composer's field has taken its opening focus.
private enum Opening {
  case pending
  case focused
}

// The composer's posting button: filled with the accent color, or muted
// while there is nothing to post, keeping its text's contrast either way.
private struct PostButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    PostButtonLabel(isPressed: configuration.isPressed) { configuration.label }
  }
}

private struct PostButtonLabel<Label: View>: View {
  let isPressed: Bool
  @ViewBuilder let label: () -> Label
  @Environment(\.isEnabled) private var isEnabled

  var body: some View {
    label()
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(isEnabled ? AnyShapeStyle(.onAccent) : AnyShapeStyle(.muted))
      .padding(.horizontal, 16)
      .frame(minHeight: 44)
      .background(
        Capsule().fill(isEnabled ? Color.accentColor : Color(uiColor: .secondarySystemFill))
      )
      .contentShape(Capsule())
      .opacity(isPressed ? 0.7 : 1)
  }
}

extension CommentComposer where Context == EmptyView {
  init(
    fieldLabel: String,
    submitLabel: String,
    text: MentionDraft,
    setText: @escaping (MentionDraft) -> Void,
    mentions: MentionPicker,
    spoiler: Binding<Bool>,
    state: WriteState,
    canPost: Bool,
    post: @escaping () -> Void,
    cancel: @escaping () -> Void
  ) {
    self.init(
      fieldLabel: fieldLabel,
      submitLabel: submitLabel,
      text: text,
      setText: setText,
      mentions: mentions,
      spoiler: spoiler,
      state: state,
      canPost: canPost,
      post: post,
      cancel: cancel
    ) { EmptyView() }
  }
}

// A comment or reply composer for one place in an entry's discussion.
struct DiscussionComposer: View {
  let feed: FeedModel
  let target: ComposerTarget
  let entry: FeedEntry

  var body: some View {
    let nested = if case .reply = target { true } else { false }
    CommentComposer(
      fieldLabel: nested ? "Your nested reply" : "Add your reply",
      submitLabel: "Post reply",
      text: feed.draft(for: target).text,
      setText: { feed.setText($0, for: target) },
      mentions: feed.mentionPicker(for: target),
      spoiler: Binding(
        get: { feed.draft(for: target).spoiler },
        set: { feed.setSpoiler($0, for: target) }
      ),
      state: feed.state(of: target),
      canPost: feed.canPost(target, in: entry),
      post: { Task { await feed.post(target, in: entry) } },
      cancel: { feed.close(target) },
      context: {
        if let label = feed.composerLabel(target, in: entry) {
          Text(label)
            .font(.footnote)
            .foregroundStyle(.muted)
        }
      }
    )
  }
}
