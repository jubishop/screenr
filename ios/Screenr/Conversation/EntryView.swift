import ScreenrKit
import SwiftUI

// One feed entry: its poster and title, the author's action and time with the
// entry's menu, any season label, rating, and text, then its three actions and
// its discussion. A card of one person's close-together actions names them all
// in its author line and shows its review's rating and text. A spoiler hides
// the text, reactions, and discussion until the reader reveals them; the label
// and rating stay outside the cover. Compact entries, on title pages, leave
// the title's details and actions to the page header. At accessibility sizes
// the poster moves above the byline and title, and the author's photo above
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

  @Environment(\.dynamicTypeSize) private var size

  private var item: FeedItem { entry.item }

  var body: some View {
    // The reader's place for a full entry's title, which its actions show.
    let header = style == .full ? TitleHeader(item) : nil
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
          authorLine(header)
          // The menu's failures show here, since a long text can put the row
          // beneath it off screen.
          WriteFailure(message: feed.titleFailure(for: item, at: .recommend))
          WriteFailure(message: feed.failure(for: .entry(item.id)))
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
      if header != nil || !feed.isHidden(item) { actions(header) }
      ReactionPicker(feed: feed, target: ReactionTarget(entry: item.id), summary: item.reactions)
      WriteFailure(message: feed.titleFailure(for: item, at: .status))
      WriteFailure(message: feed.titleFailure(for: item, at: .pick))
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

  // The byline, then the entry's menu at the line's end. At accessibility
  // sizes the menu sits beside the author's photo, over the byline's empty
  // corner, so it takes no width from the text beneath.
  private func authorLine(_ header: TitleHeader?) -> some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(ZStackLayout(alignment: .topTrailing))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 8))
    return layout {
      byline
        .frame(maxWidth: .infinity, alignment: .leading)
      EntryMenu(feed: feed, item: item, viewer: viewer, header: header)
        .equatable()
    }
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
          RelativeTimeText(entry.visibleActivity) { time in
            Text(item.activityLine(style: style, time: time))
          }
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

  // The watch status for a full entry's title; reactions unless the spoiler
  // cover or a removal hides them; and Comment unless the cover hides the
  // discussion. The entry's menu holds the rest. The three share one line
  // where their icons fit, and reaction counts can wrap onto more.
  private func actions(_ header: TitleHeader?) -> some View {
    FlowLayout {
      if let header {
        EntryStatusButton(feed: feed, item: item, viewer: viewer, header: header)
          .sharesFlowLine()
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
        .sharesFlowLine()
      }
    }
    .buttonStyle(.feedAction)
  }
}

// The reader's watch status for a full entry's title, their own entries
// included, which opens the title page's status choices beneath the friend to
// watch the title with: its icon and name, or its icon alone where the name
// leaves no room on the line for React and Comment. It follows the title
// page's rules, such as asking before a top 10 title switches to Want to
// watch, and waits while a title action saves.
private struct EntryStatusButton: View {
  let feed: FeedModel
  let item: FeedItem
  let viewer: String
  let header: TitleHeader

  var body: some View {
    ViewThatFits(in: .horizontal) {
      button(header.statusShortName)
        .labelStyle(.titleAndIcon)
      button(header.statusName)
        .labelStyle(.iconOnly)
    }
    .buttonStyle(.feedAction(chosen: header.status != nil))
    .disabled(feed.titleActions.write == .saving)
    .leavingConfirmation(feed.titleActions, at: .status, asking: feed.actsForTitle(of: item))
  }

  // The chevron marks it as a menu of statuses, unlike its neighbors.
  private func button(_ name: String) -> some View {
    Button {
      feed.openStatus(item, viewer: viewer)
    } label: {
      HStack(spacing: 6) {
        Label(name, systemImage: header.statusSymbol)
        MenuChevron()
      }
    }
  }
}

// An entry's ⋯ menu: Recommend and Rate or review for a full entry's title,
// which show the reader's choices and follow the title page's rules, one write
// at a time; sharing the entry's link; and last, Report for another member's
// post, comment, or review, or Delete for the author's own. Its button asks
// before a top 10 title's Recommend is withdrawn, and before Delete. Rendering
// it again replaces its open list, which loses a tap in progress, so it's equal
// while what it shows and acts on is, whatever else changes in the entry, such
// as a reaction or a reply.
private struct EntryMenu: View, Equatable {
  let feed: FeedModel
  let item: FeedItem
  let viewer: String
  let header: TitleHeader?
  // The height of the author's photo, which grows with the text, so ⋯ stays
  // level with its middle.
  @ScaledMetric private var photoHeight: CGFloat = 32

  static func == (old: Self, new: Self) -> Bool {
    old.feed === new.feed && old.viewer == new.viewer && old.header == new.header
      && old.item.id == new.item.id && old.item.title == new.item.title
      && old.item.recommended == new.item.recommended
      && old.report == new.report && old.isDeletable == new.isDeletable
  }

  private var report: ReportSubject? { ReportSubject(entry: item, viewer: viewer) }
  private var isDeletable: Bool { feed.canDelete(item, viewer: viewer) }

  var body: some View {
    Menu {
      if let header {
        Group {
          Toggle(
            isOn: Binding(
              get: { header.recommended },
              set: { _ in Task { await feed.toggleRecommend(item, viewer: viewer) } }
            )
          ) {
            Label(header.recommendShortName, systemImage: "hand.thumbsup")
          }
          Button {
            feed.openReview(item, viewer: viewer)
          } label: {
            Label(header.reviewLabel, systemImage: header.reviewSymbol)
          }
        }
        .disabled(feed.titleActions.write == .saving)
      }
      ShareButton(destination: item.link(), subject: item.title?.name ?? "A post on Screenr")
      if let report {
        Button(role: .destructive) {
          feed.reports.open(report)
        } label: {
          Label("Report", systemImage: "flag")
        }
      }
      if isDeletable {
        Button(role: .destructive) {
          feed.askToDelete(item)
        } label: {
          Label("Delete", systemImage: "trash")
        }
      }
    } label: {
      Label("More actions", systemImage: "ellipsis")
        .labelStyle(.iconOnly)
        .foregroundStyle(.muted)
        .frame(minWidth: 44, minHeight: max(44, photoHeight), alignment: .trailing)
        .contentShape(Rectangle())
    }
    .menuStyle(.button)
    .buttonStyle(.plain)
    .leavingConfirmation(feed.titleActions, at: .recommend, asking: feed.actsForTitle(of: item))
    .feedConfirmation(feed, at: .entry(item.id))
  }
}
