"use client";
import { Link } from "./pending-navigation";
import { useEffect, useRef, useState } from "react";
import {
  actionsPhrase,
  progressPhrase,
  reviewPhrase,
  topTenPhrase,
  type FeedItem,
  type MentionCard,
  type Person,
} from "../shared";
import { api, useInteractive } from "./client";
import { Poster } from "./poster";
import { live, removable, reportableComment, ThreadView } from "./thread";
import { preservePosition } from "./position";
import { Reactions } from "./reactions";
import { Icon } from "./icons";
import { Avatar } from "./avatar";
import { ActivityTime } from "./activity-time";
import { titleDetails } from "./title-card";
import { ActionButton } from "./action-button";
import { ConfirmAction } from "./confirmation";
import { useCopyLink } from "./copy-link";
import { MoreActions } from "./more-actions";
import { around, useRemovalFocus, type FocusTarget } from "./removal-focus";
import { ReviewStars } from "./review";
import { MentionText } from "./mentions";
import { MentionCardView } from "./mention-card";
import { entryPath, memberPath } from "../member-routes";
import {
  useEntryTitleActions,
  type ChangeFinishedDate,
  type ChangeWatchStatus,
  type TitleActivity,
} from "./entry-title-actions";
import { ReportFollowUp, ReportForm, type ReportedAuthor } from "./report";
import {
  acceptActivity,
  acceptCards,
  feedLayout,
  placeCards,
  withOlder,
  type AcceptedActivity,
} from "../feed-layout";

// A TV comment's label, such as "Season 2" or "Season 2, Episode 4".
function discussionLabel(season: number, episode: number | null) {
  return `Season ${season}${episode === null ? "" : `, Episode ${episode}`}`;
}

// The author line of a card that combines one person's close-together
// actions for a title, such as "finished, reviewed, and recommends". The card
// has one date, so no action names its own.
export const cardPhrase = (item: FeedItem) =>
  actionsPhrase([item, ...item.combined]);

// The entry whose review a card shows, or the entry itself.
const reviewOf = (item: FeedItem) =>
  [item, ...item.combined].find((entry) => entry.item_type === "review") ??
  item;

export function FeedView({
  snapshot,
  cards,
  user,
  refresh,
  activity,
  watchStatus,
  finishedDate,
  busy,
  target,
  targetUnavailable,
  available,
  showEmpty,
  compact,
  shownEntry,
  older,
  showOlder,
  olderThan,
}: {
  // Null while a failed read clears the screen, when `available` is false,
  // or while the screen offers no feed.
  snapshot: FeedItem[] | null;
  // A title page's mentioned-in cards, with the title's name, placed among
  // its entries (docs/title-feed.md#mentioned-in-cards), or null elsewhere.
  cards: { title: string; items: MentionCard[] } | null;
  user: Person;
  refresh: () => Promise<void>;
  activity: TitleActivity;
  watchStatus: ChangeWatchStatus;
  finishedDate: ChangeFinishedDate;
  busy: boolean;
  target: { item: string; reply?: string } | null;
  targetUnavailable: boolean;
  available: boolean;
  showEmpty: boolean;
  compact: boolean;
  shownEntry: { item: string } | null;
  // Whether the history has entries older than the snapshot's, which Show
  // older reads (docs/title-feed.md#paged-histories).
  older: boolean;
  showOlder: () => Promise<void>;
  // Entries this old or older came through Show older, not as new activity,
  // so they show at once. Every entry newer than the window's start was
  // already in it.
  olderThan: string | null;
}) {
  const [known, setKnown] = useState<AcceptedActivity | null>(() =>
    snapshot ? acceptActivity(snapshot) : null,
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  // The last entry shown when Show older last read, until that read ends.
  const [olderAfter, setOlderAfter] = useState<{ last?: string } | null>(null);
  const interactive = useInteractive();
  // Keep only identities when access is unavailable. The current authorized
  // snapshot is always the source of rendered server content. A card keeps
  // the place, drafts, and other state of the first of its entries shown, so
  // another of its entries coming to hold it changes none of them.
  const [slots, setSlots] = useState(() => snapshot?.map((c) => c.id) ?? []);
  const accepted = known ?? acceptActivity(snapshot ?? []);
  if (!known && snapshot) setKnown(accepted);
  const [knownCards, setKnownCards] = useState<ReadonlySet<string> | null>(
    () => (snapshot && cards ? acceptCards(cards.items) : null),
  );
  if (!knownCards && snapshot && cards) setKnownCards(acceptCards(cards.items));
  if (olderThan && snapshot) {
    const extended = withOlder(accepted, snapshot, olderThan);
    if (extended !== accepted) setKnown(extended);
  }
  // Large feeds hold thousands of entries, so lookups use sets and maps
  // built once per render instead of scanning the list for each entry.
  const slotted = new Set(slots);
  const slotOf = (c: FeedItem) =>
    slotted.has(c.id)
      ? c.id
      : (c.combined.find((other) => slotted.has(other.id))?.id ?? c.id);
  const newSlots =
    snapshot?.filter((c) => !slotted.has(slotOf(c))).map((c) => c.id) ?? [];
  if (newSlots.length) setSlots([...slots, ...newSlots]);
  const { entries: visible, incoming } = feedLayout(
    snapshot ?? [],
    accepted,
    user.user_id,
  );
  const placed = placeCards(
    visible,
    snapshot ? (cards?.items ?? []) : [],
    knownCards,
    user.user_id,
  );
  const visibleById = new Map(visible.map((c) => [c.id, c]));
  const visibleBySlot = new Map(visible.map((c) => [slotOf(c), c]));
  const order = [
    ...visibleBySlot.keys(),
    ...slots.filter((id) => !visibleBySlot.has(id)),
  ];
  // The rows shown: the visible entries' slots with the cards among them,
  // then the slots of entries no longer visible.
  const rows = [
    ...placed.rows.map((row) =>
      "card" in row ? { card: row.card } : { slot: slotOf(row.entry) },
    ),
    ...slots.filter((id) => !visibleBySlot.has(id)).map((slot) => ({ slot })),
  ];
  // Show older keeps focus while older entries remain. When it leaves with
  // the last of them, focus moves to the first entry it added, so keyboard
  // users continue from there.
  const lastShown = visible.at(-1);
  const addedSlot =
    olderAfter && order[order.indexOf(olderAfter.last ?? "") + 1];
  const firstAdded =
    addedSlot && (visibleBySlot.get(addedSlot)?.id ?? addedSlot);
  useEffect(() => {
    if (!olderAfter || loadingOlder) return;
    setOlderAfter(null);
    if (older || document.activeElement !== document.body) return;
    if (firstAdded) document.getElementById(`item-${firstAdded}`)?.focus();
  }, [olderAfter, loadingOlder, older, firstAdded]);
  // A friend line name can name an entry still waiting behind New activity.
  // Showing it accepts the pending activity, as New activity would.
  const [handledEntry, setHandledEntry] = useState(shownEntry);
  if (shownEntry !== handledEntry) {
    setHandledEntry(shownEntry);
    if (
      snapshot &&
      shownEntry &&
      !visibleById.has(shownEntry.item) &&
      snapshot.some((c) => c.id === shownEntry.item)
    )
      setKnown(acceptActivity(snapshot));
  }
  return (
    <section
      className="interactive-feed"
      aria-label="Activity feed"
      // Focus moves to the feed when its last entry leaves.
      tabIndex={-1}
    >
      {targetUnavailable && <p>This activity is unavailable.</p>}
      <div className="feed-updates">
        {snapshot && incoming + placed.incoming > 0 && (
          <button
            className="new-replies"
            onClick={() =>
              preservePosition(() => {
                setKnown(acceptActivity(snapshot));
                if (cards) setKnownCards(acceptCards(cards.items));
              })
            }
          >
            New activity ({incoming + placed.incoming})
          </button>
        )}
      </div>
      <div className="feed-list">
        {rows.map((row) => {
          if ("card" in row)
            return (
              <MentionCardView
                key={`mention-${row.card.id}`}
                card={row.card}
                title={cards!.title}
              />
            );
          const { slot } = row;
          const item = visibleBySlot.get(slot) ?? null;
          const id = item?.id ?? slot;
          return (
            <FeedEntry
              key={slot}
              item={item}
              available={available}
              user={user}
              refresh={refresh}
              activity={activity}
              watchStatus={watchStatus}
              finishedDate={finishedDate}
              busy={busy}
              target={target?.item === id ? target : null}
              compact={compact}
              shown={shownEntry?.item === id ? shownEntry : null}
            />
          );
        })}
      </div>
      {snapshot && !placed.rows.length && showEmpty && (
        <p className="empty">
          Your entries and friends’ discussions will appear here.
        </p>
      )}
      {snapshot && older && (
        <ActionButton
          className="secondary feed-older"
          disabled={!interactive}
          unavailable={loadingOlder}
          onClick={() => {
            setLoadingOlder(true);
            setOlderAfter({ last: lastShown && slotOf(lastShown) });
            void showOlder().finally(() => setLoadingOlder(false));
          }}
        >
          Show older
        </ActionButton>
      )}
    </section>
  );
}

function FeedEntry({
  item,
  available,
  user,
  refresh,
  activity,
  watchStatus,
  finishedDate,
  busy,
  target,
  compact,
  shown,
}: {
  item: FeedItem | null;
  available: boolean;
  user: Person;
  refresh: () => Promise<void>;
  activity: TitleActivity;
  watchStatus: ChangeWatchStatus;
  finishedDate: ChangeFinishedDate;
  busy: boolean;
  target: { item: string; reply?: string } | null;
  compact: boolean;
  shown: { item: string } | null;
}) {
  const interactive = useInteractive();
  const [revealed, setRevealed] = useState(false);
  // Delete waits for its confirmation beneath the entry's action line, and so
  // does a title action that would take the title out of the reader's top 10
  // (see entry-title-actions.tsx). A comment's Delete or Remove waits beneath
  // the comment.
  const [confirming, setConfirming] = useState(false);
  const [confirmingComment, setConfirmingComment] = useState<string | null>(
    null,
  );
  // An open report form, for the entry beneath its action line or for a
  // comment beneath that comment, and the offer to block once a report is
  // sent. The offer stays after the report hides the entry from the reader.
  const [reporting, setReporting] = useState(false);
  const [reportingComment, setReportingComment] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState<ReportedAuthor | null>(null);
  // The entry's Comment button opens the composer beneath its discussion.
  const [commenting, setCommenting] = useState(false);
  // A failed read hides the entry. While a confirmation or report form is
  // open, the entry keeps the item from the last read, so it stays, alone,
  // with its action waiting for the next read.
  const [lastItem, setLastItem] = useState(item);
  const held = available ? item : lastItem;
  const hiddenSpoiler = !!held?.spoiler && !revealed;
  const navigated = useRef("");
  useEffect(() => {
    if (!target || !item) return;
    // A hidden reply links to its discussion first. Revealing the discussion
    // then reaches the reply, without repeated polls moving the reader.
    const id =
      target.reply && !hiddenSpoiler
        ? `comment-${target.reply}`
        : `item-${target.item}`;
    if (navigated.current === id) return;
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ block: "start" });
      navigated.current = id;
    }
  }, [target, item, hiddenSpoiler]);
  // Move to an entry chosen from the friend line once it is shown, and focus
  // it so keyboard users continue from there.
  const handledShow = useRef<object | null>(null);
  useEffect(() => {
    if (!shown || !item || handledShow.current === shown) return;
    handledShow.current = shown;
    const element = document.getElementById(`item-${item.id}`);
    element?.scrollIntoView({ block: "start" });
    element?.focus({ preventScroll: true });
  }, [shown, item]);
  const link = useCopyLink();
  // The entry's More actions, which takes focus back from what its choices
  // open.
  const menuButton = useRef<HTMLButtonElement>(null);
  const entry = useRef<HTMLElement>(null);
  const removal = useRemovalFocus();
  // Where focus goes when this entry's content leaves with its control: the
  // entry, then the nearest entry still shown, then the feed.
  const entryFocus = (): FocusTarget[] => [
    entry.current,
    ...around(entry.current, entry.current?.parentElement, ".feed-entry"),
    entry.current?.closest(".interactive-feed"),
  ];
  // Every entry but a post without a title belongs to a movie or show.
  const title =
    held?.title_id && held.title_name !== null && held.kind
      ? {
          id: held.title_id,
          name: held.title_name,
          kind: held.kind,
          release_date: held.release_date ?? "",
        }
      : null;
  const titleURL = title ? memberPath({ kind: "title", id: title.id }) : "";
  // Comments and posts can be deleted, keeping their replies.
  const deletable = held?.item_type === "comment" || held?.item_type === "post";
  // Want to watch from a friend's entry reports where it was saved; a card
  // with an active Recommend counts as one, whichever entry holds it. The
  // reader's own entry has no save surface.
  const own = held?.owner_id === user.user_id;
  const titleActions = useEntryTitleActions({
    title: compact ? null : title,
    choices: held && {
      status: held.viewer_status,
      finishedOn: held.viewer_finished_on,
      recommended: held.viewer_recommended,
      topTenRank: held.viewer_top_ten_rank,
      review: held.viewer_review,
    },
    look: "entry",
    picks: held?.viewer_picks,
    surface: own
      ? undefined
      : held?.recommended
        ? "friend_recommendation"
        : "friend_entry",
    available,
    busy,
    refresh,
    activity,
    watchStatus,
    finishedDate,
    menuButton,
    entryFocus,
    // Removing the review can take the reader's own review entry out of the
    // feed; nothing the reader does to a review removes a friend's entry.
    reviewFocus: own ? entryFocus : undefined,
  });
  if (
    available &&
    item !== lastItem &&
    (confirming ||
      confirmingComment ||
      reporting ||
      reportingComment ||
      titleActions.holding)
  )
    setLastItem(item);

  // Deleted standalone comments and posts and removed reviews show no
  // reactions.
  const erased =
    (deletable || held?.item_type === "review") && !!held && !held.active;
  const canDelete =
    deletable && !!held?.active && held.owner_id === user.user_id;
  // A confirmation closes for good once its action no longer applies, such
  // as after the entry is deleted elsewhere, so it never reopens unasked.
  const confirmable = confirming && canDelete;
  if (confirming && !confirmable) setConfirming(false);
  // The same holds for a comment's confirmation once the comment is gone.
  const thread = held && !hiddenSpoiler ? held : null;
  const commentConfirmable =
    !!confirmingComment &&
    !!thread &&
    thread.comments.some(
      (comment) =>
        comment.id === confirmingComment &&
        live(comment) &&
        removable(comment, thread, user),
    );
  if (confirmingComment && !commentConfirmable) setConfirmingComment(null);
  // A comment's report form closes for good once the comment leaves.
  if (
    reportingComment &&
    !thread?.comments.some(
      (comment) =>
        comment.id === reportingComment && reportableComment(comment, user),
    )
  )
    setReportingComment(null);
  // Another member's post, standalone comment, or review can be reported; a
  // card's report names the review in it.
  const reportable = (() => {
    if (!held || held.owner_id === user.user_id || !held.active) return null;
    const content = reviewOf(held);
    return content.item_type === "post" ||
      content.item_type === "comment" ||
      content.item_type === "review"
      ? { id: content.id, kind: content.item_type }
      : null;
  })();
  if (reporting && !reportable) setReporting(false);
  // A sent report closes its form and offers to block the author. The reader
  // no longer sees what they reported, so the offer stands alone.
  const reported = (author: ReportedAuthor) => {
    setReporting(false);
    setReportingComment(null);
    setFollowUp(author);
    void refresh();
  };
  const finishFollowUp = () => {
    removal.start(entry.current?.querySelector(".confirmation") ?? null, [
      ...entryFocus(),
    ]);
    setFollowUp(null);
    removal.done();
  };
  // Everything but the watch status, React, and Comment, at the end of the
  // author line. Compact title page entries leave the title actions to the
  // page header.
  const menu = (
    <MoreActions
      label="More actions"
      buttonRef={menuButton}
      disabled={!interactive}
      items={[
        ...titleActions.items,
        {
          id: "copy",
          label: "Copy link to discussion",
          unavailable: link.copying,
          onSelect: () => {
            if (item) void link.copy(entryPath(item));
          },
        },
        ...(canDelete
          ? [
              {
                id: "delete",
                label: "Delete",
                destructive: true,
                onSelect: () => setConfirming(true),
              },
            ]
          : []),
        ...(reportable
          ? [
              {
                id: "report",
                label: "Report",
                destructive: true,
                unavailable: reporting,
                onSelect: () => {
                  setReportingComment(null);
                  setReporting(true);
                },
              },
            ]
          : []),
      ]}
    />
  );
  // Comment opens the composer beneath the discussion, which a spoiler
  // cover hides with it.
  const commentButton = thread && (
    <button
      type="button"
      id={`comment-action-${thread.id}`}
      className="icon-button"
      aria-label="Comment"
      title="Comment"
      disabled={!interactive}
      aria-expanded={commenting}
      aria-controls={`reply-${thread.id}-direct-form`}
      onClick={() => {
        setCommenting(true);
        if (commenting)
          document.getElementById(`reply-${thread.id}-direct`)?.focus();
      }}
    >
      <Icon name="comment" />
    </button>
  );
  const byline = item && (
    <p className="activity-by" id={`by-${item.id}`}>
      <Avatar
        person={{
          user_id: item.owner_id,
          display_name: item.display_name,
          photo: item.photo,
        }}
      />
      <Link
        href={memberPath({ kind: "profile", username: item.username })}
        prefetch={false}
      >
        {item.display_name}
      </Link>{" "}
      <span className="muted">
        {item.combined.length
          ? cardPhrase(item)
          : item.item_type === "comment"
            ? compact
              ? "commented"
              : "commented on"
            : item.item_type === "post"
              ? "posted"
              : item.item_type === "earlier"
                ? "· Earlier discussion"
                : item.item_type === "review"
                  ? reviewPhrase(item)
                  : item.item_type === "progress"
                    ? progressPhrase(item.status!, item.active)
                    : item.item_type === "recommended"
                      ? item.active
                        ? "recommends"
                        : "removed their recommendation"
                      : item.item_type === "top_ten"
                        ? topTenPhrase(
                            item.top_ten_rank,
                            item.top_ten_added,
                            item.active,
                          )
                        : item.active
                          ? "wants to watch"
                          : "removed Want to watch"}
      </span>
      {/* Non-breaking spaces keep the time beside the action. */}
      <span className="muted">
        {"\u00a0·\u00a0"}
        <ActivityTime value={item.visible_activity} interactive={interactive} />
        {reviewOf(item).edited && "\u00a0·\u00a0Edited"}
      </span>
    </p>
  );

  return (
    <article
      ref={entry}
      // While a failed read hides the entry, an open confirmation or report
      // form still shows, and so does the offer to block after a report
      // hides it.
      hidden={
        !item &&
        !confirmable &&
        !titleActions.holding &&
        !commentConfirmable &&
        !reporting &&
        !reportingComment &&
        !followUp
      }
      className={`feed-entry${compact ? " compact" : ""}`}
      data-item-id={item?.id}
      id={item ? `item-${item.id}` : undefined}
      // The author line and title name an entry; compact entries and posts
      // without a title have no title heading. The friend line focuses an
      // entry after scrolling to it, and removals can move focus to it.
      aria-labelledby={
        item
          ? compact || !title
            ? `by-${item.id}`
            : `by-${item.id} title-${item.id}`
          : undefined
      }
      tabIndex={-1}
    >
      {held && (item || confirmable || titleActions.holding || reporting) && (
        <header className="activity-card" data-item-heading={held.id}>
          {item && (
            <>
              <div className="activity-summary">
                {!compact && title && (
                  <Link
                    className="poster-link"
                    href={titleURL}
                    prefetch={false}
                  >
                    <Poster path={item.poster_path} name={title.name} />
                  </Link>
                )}
                <div className="activity-content">
                  <div className="entry-byline">
                    {byline}
                    {menu}
                    <span className="copy-status small">{link.message}</span>
                  </div>
                  {!compact && title && (
                    <>
                      <h2 id={`title-${item.id}`}>
                        <Link href={titleURL} prefetch={false}>
                          {title.name}
                        </Link>
                      </h2>
                      <p className="small muted">{titleDetails(title)}</p>
                    </>
                  )}
                  {/* The label stays outside the spoiler cover. */}
                  {item.season !== null && (
                    <p className="discussion-label">
                      {discussionLabel(item.season, item.episode)}
                    </p>
                  )}
                  {deletable && !item.active && (
                    <p
                      className="muted"
                      id={`removed-${item.id}`}
                      tabIndex={-1}
                    >
                      {item.item_type === "post"
                        ? "Post removed"
                        : "Comment removed"}
                    </p>
                  )}
                  {/* A spoiler flag covers the text, not the rating. A card
                      shows its review's, whichever entry holds the card. */}
                  {reviewOf(item).rating != null && (
                    <ReviewStars rating={reviewOf(item).rating!} />
                  )}
                  {hiddenSpoiler ? (
                    <button
                      className="spoiler"
                      disabled={!interactive}
                      onClick={() => setRevealed(true)}
                    >
                      Contains spoilers · Reveal discussion
                    </button>
                  ) : (
                    reviewOf(item).body && (
                      <p className="comment-body">
                        <MentionText
                          body={reviewOf(item).body!}
                          mentions={reviewOf(item).mentions}
                        />
                      </p>
                    )
                  )}
                </div>
              </div>
              {!hiddenSpoiler && !erased ? (
                <Reactions
                  item={item.id}
                  summary={item.reactions}
                  refresh={refresh}
                  after={commentButton}
                >
                  {titleActions.status}
                </Reactions>
              ) : (
                (titleActions.status || commentButton) && (
                  <div className="item-actions">
                    {titleActions.status}
                    {commentButton}
                  </div>
                )
              )}
              {titleActions.failure.alert}
            </>
          )}
          {titleActions.prompts}
          {reporting && reportable && (
            <ReportForm
              kind={reportable.kind}
              target={{ item: reportable.id }}
              onCancel={() => {
                setReporting(false);
                menuButton.current?.focus();
              }}
              onReported={() =>
                reported({
                  user_id: held.owner_id,
                  display_name: held.display_name,
                })
              }
            />
          )}
          {confirmable && (
            <ConfirmAction
              message={`Delete this ${held.item_type === "post" ? "post" : "comment"}? Its text will be erased.`}
              action="Delete"
              unavailable={!available}
              run={async () => {
                // An entry with replies keeps its placeholder; otherwise it
                // leaves the feed. Its menu can stay without Delete, so
                // focus moves on once this confirmation, the last in the
                // card, closes.
                removal.start(
                  entry.current?.querySelector(
                    ".activity-card > .confirmation:last-child",
                  ) ?? null,
                  [`removed-${held.id}`, ...entryFocus()],
                );
                await api("remove-comment", { id: held.id });
                await refresh();
              }}
              onDone={() => {
                setConfirming(false);
                removal.done();
              }}
              onCancel={() => {
                setConfirming(false);
                menuButton.current?.focus();
              }}
            />
          )}
        </header>
      )}
      <ThreadView
        snapshot={thread && { conversation: thread, comments: thread.comments }}
        available={available}
        confirming={confirmingComment}
        setConfirming={setConfirmingComment}
        reporting={reportingComment}
        setReporting={(comment) => {
          if (comment) setReporting(false);
          setReportingComment(comment);
        }}
        onReported={reported}
        user={user}
        refresh={refresh}
        targetReply={target?.reply}
        entryFocus={entryFocus}
        commenting={commenting}
        setCommenting={setCommenting}
      />
      {followUp && (
        <ReportFollowUp
          author={followUp}
          block={async () => {
            await api("relationship", {
              target: followUp.user_id,
              action: "block",
            });
            await refresh();
          }}
          onBlocked={finishFollowUp}
          onCancel={finishFollowUp}
        />
      )}
    </article>
  );
}
