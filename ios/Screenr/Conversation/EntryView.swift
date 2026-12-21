import ScreenrKit
import SwiftUI

// One feed entry: its poster and title, the author's action and time, any
// season label, rating, and text, then its actions and its discussion. A
// card of one person's close-together actions names them all in its author
// line and shows its review's rating and text. A spoiler hides the text,
// reactions, and discussion until the reader reveals them; the label and
// rating stay outside the cover. Compact entries, on title pages, leave the
// title's details and actions to the page header. At accessibility sizes the
// poster moves above the byline and title, and the author's photo above
// their name and action, so the text gets the entry's full width rather than
// a few letters per line.
struct EntryView: View {
  let feed: FeedModel
  let entry: FeedEntry
  let viewer: String
  var style = EntryStyle.full
  // The reply a permalink names in this entry, or nil.
  var targetReply: String?
  // Whether a permalink names this entry, which then shows highlighted.
  var highlighted = false

  @Environment(\.feedNow) private var now
  @Environment(\.dynamicTypeSize) private var size

  private var item: FeedItem { entry.item }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      let layout =
        size.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
        : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
      layout {
        if style == .full, let title = item.title {
          NavigationLink(value: title.destination) {
            PosterImage(path: item.posterPath, name: title.name)
          }
          .buttonStyle(.plain)
        }
        VStack(alignment: .leading, spacing: 6) {
          byline
          if style == .full, let title = item.title {
            NavigationLink(value: title.destination) {
              VStack(alignment: .leading, spacing: 2) {
                Text(title.name)
                  .font(.headline)
                  .multilineTextAlignment(.leading)
                Text(title.details)
                  .font(.footnote)
                  .foregroundStyle(.muted)
              }
              .frame(minHeight: 44)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
          }
          details
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      actions
      ReactionPicker(feed: feed, target: ReactionTarget(entry: item.id), summary: item.reactions)
      WriteFailure(message: feed.titleFailure(for: item))
      WriteFailure(message: feed.failure(for: .entry(item.id)))
      WriteFailure(message: feed.state(of: ReactionTarget(entry: item.id)).failure)
      if !feed.isHidden(item) {
        ThreadView(feed: feed, entry: entry, viewer: viewer, targetReply: targetReply)
      }
    }
    .padding()
    .background {
      if highlighted { Color.accentColor.opacity(0.12) }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("entry-\(item.id)")
  }

  // The author, linked to their profile, and what they did when.
  private var byline: some View {
    NavigationLink(value: Destination.profile(username: item.username)) {
      let layout =
        size.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
        : AnyLayout(HStackLayout(alignment: .center, spacing: 8))
      layout {
        Avatar(Avatar.Member(item))
        VStack(alignment: .leading, spacing: 0) {
          Text(item.displayName)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
          // One wrapping line, such as "finished and reviewed · 2h · Edited".
          Text(
            item.activityLine(
              style: style,
              time: RelativeTime.label(entry.visibleActivity, now: now)
            )
          )
          .font(.subheadline)
          .foregroundStyle(.muted)
          .multilineTextAlignment(.leading)
          .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(minHeight: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  @ViewBuilder private var details: some View {
    if let label = item.discussionLabel {
      Text(label)
        .font(.caption.weight(.semibold))
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Color.accentColor.opacity(0.15), in: Capsule())
    }
    if let removed = item.removedLabel {
      Text(removed)
        .foregroundStyle(.muted)
    }
    if let rating = item.content.rating {
      Text(ReviewStars.symbols(rating))
        .foregroundStyle(.tint)
    }
    if feed.isHidden(item) {
      Button {
        feed.reveal(item)
      } label: {
        Label("Contains spoilers · Reveal discussion", systemImage: "eye.slash")
      }
      .buttonStyle(.feedAction)
    } else if let body = item.content.body, !body.isEmpty {
      MentionBody(text: body, mentions: item.content.mentions)
    }
  }

  // Delete for the author's comment or post; Recommend, the watch status, and
  // Rate or review on a full entry's title; reactions unless the spoiler
  // cover or a removal hides them; Comment unless the cover hides the
  // discussion; sharing the entry's link; and Report for another member's
  // post, comment, or review.
  private var actions: some View {
    FlowLayout {
      if feed.canDelete(item, viewer: viewer) {
        Button(role: .destructive) {
          feed.askToDelete(item)
        } label: {
          Label("Delete", systemImage: "trash")
        }
        .feedConfirmation(feed, at: .entry(item.id))
      }
      if style == .full, let header = TitleHeader(item) {
        TitleActionIcons(feed: feed, item: item, viewer: viewer, header: header)
      }
      if !feed.isHidden(item), !item.isErased {
        ReactionControls(
          feed: feed,
          target: ReactionTarget(entry: item.id),
          summary: item.reactions
        )
      }
      if !feed.isHidden(item) {
        // Opens the composer beneath the discussion.
        Button {
          feed.open(.entry(item.id))
        } label: {
          Label("Comment", systemImage: "bubble.left")
        }
        .labelStyle(.iconOnly)
      }
      ShareButton(destination: item.link(), subject: item.title?.name ?? "A post on Screenr")
        .labelStyle(.iconOnly)
      if let report = ReportSubject(entry: item, viewer: viewer) {
        Button {
          feed.reports.open(report)
        } label: {
          Label(report.actionLabel, systemImage: "flag")
        }
        .labelStyle(.iconOnly)
      }
    }
    .buttonStyle(.feedAction)
  }
}

// A full entry's title actions, the reader's own entries included, as icons
// that show the reader's choices for its title: Recommend, the watch status,
// which opens the title page's status choices, and Rate or review, which
// opens its review form. They follow the title page's rules, such as asking
// before a top 10 title's Recommend is withdrawn, and one write runs at a
// time.
private struct TitleActionIcons: View {
  let feed: FeedModel
  let item: FeedItem
  let viewer: String
  let header: TitleHeader

  var body: some View {
    Group {
      Button {
        Task { await feed.toggleRecommend(item, viewer: viewer) }
      } label: {
        Label("Recommend", systemImage: header.recommendSymbol)
      }
      .buttonStyle(.feedAction(chosen: header.recommended))
      .leavingConfirmation(feed.titleActions, at: .recommend, asking: actsForTitle)
      // The chevron marks it as a menu of statuses, unlike its neighbors.
      Button {
        feed.openStatus(item, viewer: viewer)
      } label: {
        HStack(spacing: 6) {
          Label(header.statusName, systemImage: header.statusSymbol)
          MenuChevron()
        }
      }
      .buttonStyle(.feedAction(chosen: header.status != nil))
      .leavingConfirmation(feed.titleActions, at: .status, asking: actsForTitle)
      Button {
        feed.openReview(item, viewer: viewer)
      } label: {
        Label(header.reviewLabel, systemImage: header.reviewSymbol)
      }
      .buttonStyle(.feedAction(chosen: header.review != nil))
    }
    .labelStyle(.iconOnly)
    .disabled(feed.titleActions.write == .saving)
  }

  // Whether the title actions act for this entry, which then asks before
  // its title leaves the top 10.
  private var actsForTitle: Bool { feed.actsForTitle(of: item) }
}
