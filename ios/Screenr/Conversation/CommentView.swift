import ScreenrKit
import SwiftUI

// One comment in a discussion: its author, time, the person it answers, and
// its text, behind a reveal when it is a spoiler. A removed comment keeps its
// place as "Comment removed", and an unavailable one, such as a blocked
// member's, shows no author or text. Live comments have Reply, Report for
// another member's, Delete or Remove, and reactions. In Circle, the author and
// time share one line, the text lines up beneath the name, and the actions are
// plain icons.
struct CommentView: View {
  let feed: FeedModel
  let comment: Comment
  let entry: FeedEntry
  let viewer: String
  // The comment a permalink names, which shows highlighted.
  var highlighted = false
  @Environment(\.pendingReplyScroll) private var pendingScroll
  @Environment(\.conversationLook) private var look
  @Environment(\.posterPalette) private var palette
  @Environment(\.dynamicTypeSize) private var size
  // The author's photo in Circle, past which the name and text start.
  @ScaledMetric private var photoSize: CGFloat = 24
  private static let photoGap: CGFloat = 8

  var body: some View {
    let target = ReactionTarget(entry: entry.id, reply: comment.id)
    let textStart = look == .circle && !size.isAccessibilitySize ? photoSize + Self.photoGap : 0
    VStack(alignment: .leading, spacing: look == .circle ? 0 : 6) {
      switch look {
      case .standard: heading
      case .circle: circleHeading
      }
      VStack(alignment: .leading, spacing: 6) { details(target) }
        .padding(.leading, textStart)
      if comment.isLive, look == .circle {
        ReactionStrip(feed: feed, target: target, summary: comment.reactions, viewer: viewer)
      }
    }
    .padding(.vertical, 6)
    .padding(.horizontal, highlighted ? 8 : 0)
    .background {
      if highlighted { highlight }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("comment-\(comment.id)")
    .modifier(RowMeasure(row: .comment(comment.id)))
    .id(FeedScrollTarget.comment(comment.id))
    .onAppear {
      if let pendingScroll, pendingScroll.comment == comment.id { pendingScroll.scroll(comment.id) }
    }
  }

  @ViewBuilder private var highlight: some View {
    let shape = RoundedRectangle(cornerRadius: 10)
    switch look {
    case .standard: shape.fill(Color.accentColor.opacity(0.12))
    case .circle: shape.strokeBorder(Color(palette.accent), lineWidth: 2)
    }
  }

  // Everything beneath the heading, but for Circle's open reactions.
  @ViewBuilder
  private func details(_ target: ReactionTarget) -> some View {
    if !comment.unavailable, let addressed = comment.addressedUsername {
      Text("Replying to @\(addressed)")
        .font(.footnote)
        .foregroundStyle(.muted)
    }
    content
    if comment.isLive {
      actions(target)
      if look == .standard {
        ReactionPicker(feed: feed, target: target, summary: comment.reactions, viewer: viewer)
      }
      WriteFailure(message: feed.failure(for: .comment(comment.id)))
      WriteFailure(message: feed.state(of: target).failure)
    }
  }

  // The author's photo and name with the time, such as "Ben Ortiz · Dec 28",
  // or what a removed or unavailable comment says in their place. The photo
  // opens the profile as the name does, so only the name shows in
  // accessibility.
  @ViewBuilder private var circleHeading: some View {
    if let member = Avatar.Member(comment), let username = comment.username {
      let profile = Destination.profile(username: username)
      let photoSide = max(44, photoSize)
      HStack(alignment: .bottom, spacing: 0) {
        NavigationLink(value: profile) {
          Avatar(member, size: 24)
            .frame(width: photoSide, height: photoSide, alignment: .bottomLeading)
            .contentShape(Rectangle())
        }
        .accessibilityHidden(true)
        // The rest of the photo's hit area lies beneath the name's.
        .padding(.trailing, photoSize + Self.photoGap - photoSide)
        NavigationLink(value: profile) {
          RelativeTimeText(comment.createdAt) { time in
            Text(AttributedString(name: member.name, then: " · " + time))
          }
          .font(.footnote)
          .foregroundStyle(Color(palette.soft))
          .multilineTextAlignment(.leading)
          .frame(minHeight: photoSize)
          .frame(minHeight: 44, alignment: .bottom)
          .contentShape(Rectangle())
        }
      }
      .buttonStyle(.plain)
      .padding(.bottom, 2)
      // The hit areas reach up past the line, clear of the text beneath.
      .padding(.top, -12)
    } else {
      heading
    }
  }

  private var heading: some View {
    HStack(alignment: .center, spacing: 8) {
      if let member = Avatar.Member(comment), let username = comment.username {
        NavigationLink(value: Destination.profile(username: username)) {
          HStack(spacing: 8) {
            Avatar(member, size: 28)
            VStack(alignment: .leading, spacing: 0) {
              Text(member.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
              Text("@\(username)")
                .font(.footnote)
                .foregroundStyle(.muted)
            }
          }
          .frame(minHeight: 44)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      } else {
        Avatar(nil, size: 28)
        Text(comment.hasDeletedAuthor ? "Comment removed" : "Comment unavailable")
          .font(.subheadline)
          .foregroundStyle(.muted)
      }
      Spacer(minLength: 0)
      if !comment.unavailable {
        RelativeTimeText(comment.createdAt)
          .font(.footnote)
          .foregroundStyle(.muted)
      }
    }
  }

  @ViewBuilder private var content: some View {
    if comment.unavailable || comment.hasDeletedAuthor {
      EmptyView()
    } else if comment.removed {
      Text("Comment removed")
        .foregroundStyle(.muted)
    } else if feed.isHidden(comment) {
      Button {
        feed.reveal(comment)
      } label: {
        Label("Contains spoilers · Reveal comment", systemImage: "eye.slash")
      }
      .buttonStyle(.feedAction)
    } else {
      MentionBody(text: comment.body, mentions: comment.mentions ?? [])
    }
  }

  private func actions(_ target: ReactionTarget) -> some View {
    FlowLayout {
      Button {
        feed.open(.reply(entry: entry.id, comment: comment.id))
      } label: {
        Label("Reply", systemImage: "arrowshape.turn.up.left")
      }
      .labelStyle(.iconOnly)
      if let report = ReportSubject(reply: comment, in: entry.item, viewer: viewer) {
        Button {
          feed.reports.open(report)
        } label: {
          Label("Report", systemImage: "flag")
        }
      }
      if let removal = feed.removal(of: comment, in: entry.item, viewer: viewer) {
        Button(role: .destructive) {
          feed.askToRemove(comment, in: entry.item, viewer: viewer)
        } label: {
          Label(removal.label, systemImage: "trash")
        }
        .feedConfirmation(feed, at: .comment(comment.id))
      }
      if !feed.isHidden(comment) {
        switch look {
        case .standard: ReactionControls(feed: feed, target: target, summary: comment.reactions)
        case .circle:
          ReactionTallyButton(
            feed: feed,
            target: target,
            summary: comment.reactions,
            emptyColor: Color(palette.soft)
          )
        }
      }
    }
    .modifier(CommentActionLook(look: look))
  }
}

// A comment's actions: capsules, or in Circle, plain icons.
private struct CommentActionLook: ViewModifier {
  let look: ConversationLook
  @Environment(\.posterPalette) private var palette

  func body(content: Content) -> some View {
    switch look {
    case .standard:
      content
        .labelStyle(.titleAndIcon)
        .buttonStyle(.feedAction)
    case .circle:
      content
        .labelStyle(.iconOnly)
        .buttonStyle(CommentIconStyle(color: Color(palette.soft)))
    }
  }
}

private struct CommentIconStyle: ButtonStyle {
  let color: Color

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(configuration.role == .destructive ? .danger : color)
      .frame(minWidth: 44, minHeight: 44, alignment: .leading)
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.6 : 1)
  }
}
