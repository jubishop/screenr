"use client";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Link } from "./pending-navigation";
import type { ActionInput, WriteAction } from "../server/actions";
import type { ScreenData } from "../server/screens";
import {
  recommendationNoteLimit,
  type AccessTitle,
  type PastRecommendation,
  type Trailer,
  type WaitingRecommendation,
} from "../shared";
import { memberPath } from "../member-routes";
import { ActionButton } from "./action-button";
import { useActionError } from "./action-error";
import { api, dateLabel, useInteractive, useVisible } from "./client";
import { ConfirmAction } from "./confirmation";
import { useCopyLink } from "./copy-link";
import {
  useEntryTitleActions,
  type ChangeFinishedDate,
  type ChangeWatchStatus,
  type TitleActivity,
} from "./entry-title-actions";
import { Icon } from "./icons";
import { MoreActions } from "./more-actions";
import { around, useRemovalFocus, type FocusTarget } from "./removal-focus";
import { TitleCard } from "./title-card";
import {
  ofKind,
  TitleKindButtons,
  type TitleKindFilter,
} from "./title-kind-filter";
import { CardTrailerPoster, TrailerDialog } from "./title-trailer";
import { statusLabels } from "./watch-status";

export type Mutate = <Name extends WriteAction>(
  action: Name,
  body: ActionInput<Name>,
) => Promise<unknown>;

// What the cards change through, and whether one of those writes is running.
export type CardChanges = {
  busy: boolean;
  refresh: () => Promise<void>;
  activity: TitleActivity;
  watchStatus: ChangeWatchStatus;
  finishedDate: ChangeFinishedDate;
  mutate: Mutate;
};

// Saves made here, and on title pages opened from here, report this surface.
const surface = "for_you";
// How many more past recommendations each Show more reads.
const pastPage = 20;
const pastHeading = "past-recommendations";
// The waiting ones that this document's earlier visits to the tab showed.
// Back can restore a read from before one of those visits, which still calls
// them new or lacks them.
const visited = new Set<string>();

// A day, such as "Dec 21, 2026".
function Day({ value }: { value: string }) {
  const interactive = useInteractive();
  return (
    <time dateTime={value}>
      {dateLabel(value, interactive, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })}
    </time>
  );
}

// The agent's reason, as the plain text it sent.
const Reason = ({ text }: { text: string | null }) =>
  text && <p className="agent-reason">{text}</p>;

const Note = ({ text }: { text: string | null }) =>
  text && (
    <p className="agent-note">
      <strong>Your note:</strong> {text}
    </p>
  );

// The member's note on a recommendation, which their agent reads. The form
// starts from the saved note, and saving blank text removes it, as Remove
// note does once confirmed.
function NoteForm({
  id,
  name,
  note,
  input,
  busy,
  mutate,
  onClose,
}: {
  id: string;
  // The title's name.
  name: string;
  note: string | null;
  // The text field, which takes focus as the form opens.
  input: RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  mutate: Mutate;
  onClose: () => void;
}) {
  const field = useId();
  const failure = useActionError();
  const [text, setText] = useState(note ?? "");
  const [removing, setRemoving] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => input.current?.focus(), [input]);
  const changed = text.trim() !== (note ?? "");
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await failure.run(() =>
      mutate("recommendation-note", { id, note: text }),
    );
    if (saved) onClose();
  }
  return (
    <form
      className="note-form"
      aria-label={`Your note on ${name}`}
      onSubmit={(event) => void submit(event)}
    >
      <label htmlFor={field}>Your note</label>
      <textarea
        ref={input}
        id={field}
        rows={3}
        maxLength={recommendationNoteLimit}
        readOnly={busy}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <p className="small muted">Only you and your agent see it.</p>
      <div className="note-actions">
        <ActionButton className="primary" unavailable={busy || !changed}>
          Save note
        </ActionButton>
        <ActionButton
          type="button"
          className="secondary"
          unavailable={busy}
          onClick={onClose}
        >
          Cancel
        </ActionButton>
        {note && (
          <ActionButton
            ref={removeButton}
            type="button"
            className="text-button muted"
            unavailable={busy}
            onClick={() => setRemoving(true)}
          >
            Remove note
          </ActionButton>
        )}
      </div>
      {failure.alert}
      {removing && note && (
        <ConfirmAction
          message="Remove your note? Its text will be erased."
          action="Remove"
          busy={busy}
          run={() => mutate("recommendation-note", { id, note: null })}
          onDone={onClose}
          onCancel={() => {
            setRemoving(false);
            removeButton.current?.focus();
          }}
        />
      )}
    </form>
  );
}

// A card's More actions menu and what its choices open
// (docs/for-you.md#a-menu-on-each-card--2026-12-25): Recommend and Rate or
// review as on a feed entry, the member's note, and Copy link, which leaves
// out where the card is, since only the member may know that their agent
// recommended the title. `status` is the title's status menu, for a card that
// shows one. `panels` go beneath the card's text and actions: the actions' one
// failure message, then the note and review forms and the top 10 question.
// Closing any of the menu's returns focus to its button, whose name has the
// title's, since nothing else about a card names it.
function useCard(
  item: WaitingRecommendation | PastRecommendation,
  { mutate, ...changes }: CardChanges,
) {
  const { id, title, note } = item;
  const interactive = useInteractive();
  const menuButton = useRef<HTMLButtonElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState(false);
  const link = useCopyLink();
  const { status, items, failure, prompts } = useEntryTitleActions({
    ...changes,
    title,
    choices: {
      status: item.viewerStatus,
      finishedOn: "viewerFinishedOn" in item ? item.viewerFinishedOn : null,
      recommended: item.viewerRecommended,
      topTenRank: item.viewerTopTenRank,
      review: item.viewerReview,
    },
    look: "words",
    surface,
    // A failed read hides the whole tab, with whatever is open in it.
    available: true,
    menuButton,
  });
  return {
    status,
    failure,
    menu: (
      <MoreActions
        label={`More actions for ${title.name}`}
        buttonRef={menuButton}
        disabled={!interactive}
        items={[
          ...items,
          {
            id: "note",
            label: note ? "Edit note" : "Add a note",
            onSelect: () => {
              failure.clear();
              setEditing(true);
              // An open form keeps its text.
              noteField.current?.focus();
            },
          },
          {
            id: "copy",
            label: "Copy link",
            unavailable: link.copying,
            onSelect: () =>
              void link.copy(memberPath({ kind: "title", id: title.id })),
          },
        ]}
      />
    ),
    copied: <p className="copy-status small">{link.message}</p>,
    note: !editing && <Note text={note} />,
    panels: (
      <>
        {failure.alert}
        {editing && (
          <NoteForm
            id={id}
            name={title.name}
            note={note}
            input={noteField}
            busy={changes.busy}
            mutate={mutate}
            onClose={() => {
              setEditing(false);
              menuButton.current?.focus();
            }}
          />
        )}
        {prompts}
      </>
    ),
  };
}

// One waiting recommendation. Its status menu follows the title page's rules,
// so switching a top 10 title to Want to watch or Not interested asks first.
// Dismiss acts at once, and tells `dismissal` around the write that takes the
// card away. It comes right after the status, so a phone fits both on one row
// whether or not the title is recommended. With a trailer, the poster calls
// `onPlay` with itself.
function WaitingCard({
  item,
  isNew,
  changes,
  dismissal,
  onPlay,
}: {
  item: WaitingRecommendation;
  isNew: boolean;
  changes: CardChanges;
  dismissal: { start: (control: Element | null) => void; done: () => void };
  onPlay: (poster: Element, name: string, trailer: Trailer) => void;
}) {
  const interactive = useInteractive();
  const card = useCard(item, changes);
  const dismissButton = useRef<HTMLButtonElement>(null);
  const { title, trailer } = item;
  async function dismiss() {
    dismissal.start(dismissButton.current);
    const dismissed = await card.failure.run(() =>
      changes.mutate("dismiss-recommendation", { id: item.id }),
    );
    if (dismissed) dismissal.done();
  }
  return (
    <TitleCard
      title={title}
      heading="h2"
      from={surface}
      mark={isNew ? "New" : undefined}
      menu={card.menu}
      poster={
        trailer && (
          <CardTrailerPoster
            path={title.poster_path}
            name={title.name}
            onPlay={(poster) => onPlay(poster, title.name, trailer)}
          />
        )
      }
    >
      {card.copied}
      <Reason text={item.reason} />
      <p className="small muted">
        Added <Day value={item.createdAt} />
      </p>
      {card.note}
      <div className="for-you-actions" role="group" aria-label={title.name}>
        {card.status}
        <ActionButton
          ref={dismissButton}
          type="button"
          className="text-button"
          disabled={!interactive}
          unavailable={changes.busy}
          onClick={() => void dismiss()}
        >
          Dismiss
        </ActionButton>
        {item.viewerRecommended && (
          <Link
            className="text-button"
            href={memberPath({ kind: "title", id: title.id, from: surface })}
            prefetch={false}
          >
            ✓ Recommended
          </Link>
        )}
      </div>
      {card.panels}
    </TitleCard>
  );
}

// One past recommendation, whose title and note the member can still answer
// from its menu.
function PastCard({
  item,
  changes,
}: {
  item: PastRecommendation;
  changes: CardChanges;
}) {
  const card = useCard(item, changes);
  return (
    <TitleCard
      title={item.title}
      heading="h3"
      from={surface}
      mark={
        item.viewerStatus ? `✓ ${statusLabels[item.viewerStatus]}` : undefined
      }
      menu={card.menu}
    >
      {card.copied}
      <Reason text={item.reason} />
      <p className="small muted">
        {item.state === "dismissed" ? "Dismissed" : "Withdrawn by your agent"}{" "}
        <Day value={item.endedAt} />
      </p>
      {card.note}
      {card.panels}
    </TitleCard>
  );
}

// The dismissed and withdrawn ones, last ended first, closed until the member
// opens it. `asked` is how many the screen's reads ask for, none while it's
// closed, and each Show more asks for another page.
function Past({
  count,
  items,
  asked = 0,
  setAsked,
  changes,
}: {
  count: number;
  items: PastRecommendation[];
  asked?: number;
  setAsked: (asked?: number) => void;
  changes: CardChanges;
}) {
  const interactive = useInteractive();
  const list = useRef<HTMLDivElement>(null);
  const loading = items.length < Math.min(asked, count);
  const more = items.length > 0 && items.length < count;
  // Show more keeps focus while more remain. When it leaves with the last of
  // them, focus moves to the first card it added.
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (shown === null || loading) return;
    setShown(null);
    if (more || document.activeElement !== document.body) return;
    list.current
      ?.querySelectorAll<HTMLElement>("a.search-result")
      [shown]?.focus();
  }, [shown, loading, more]);
  return (
    <section className="past-recommendations" aria-labelledby={pastHeading}>
      <h2>
        <button
          type="button"
          id={pastHeading}
          aria-expanded={asked > 0}
          disabled={!interactive}
          onClick={() => setAsked(asked ? undefined : pastPage)}
        >
          Past recommendations ({count})
          <Icon name="expand" />
        </button>
      </h2>
      {asked > 0 && (
        <div ref={list}>
          {items.map((item) => (
            <PastCard key={item.id} item={item} changes={changes} />
          ))}
          {items.length === 0 && <p className="muted">Loading…</p>}
          {more && (
            <ActionButton
              type="button"
              className="secondary past-more"
              unavailable={loading}
              onClick={() => {
                setShown(items.length);
                setAsked(asked + pastPage);
              }}
            >
              Show more
            </ActionButton>
          )}
        </div>
      )}
    </section>
  );
}

// What the tab says until the first recommendation: what it's for, and the
// prompt that sets the member's agent up.
function Setup({ prompt }: { prompt: string }) {
  const interactive = useInteractive();
  const text = useRef<HTMLElement>(null);
  const [message, setMessage] = useState("");
  async function copy() {
    setMessage("");
    try {
      await navigator.clipboard.writeText(prompt);
      setMessage("Prompt copied.");
    } catch {
      if (text.current) window.getSelection()?.selectAllChildren(text.current);
      setMessage(
        "Could not copy automatically. Select the prompt and copy it manually.",
      );
    }
  }
  return (
    <div className="empty-card for-you-setup">
      <h2>Recommendations from your AI agent</h2>
      <p>
        Your own AI agent can recommend movies and shows to you here, each with
        its reason. It learns what you like from you and from what you and your
        friends share in Screenr, and only you see what it recommends.
      </p>
      <p>
        To start, generate an{" "}
        <Link href="/account#api-key-heading" prefetch={false}>
          API key
        </Link>{" "}
        and give your agent this prompt:
      </p>
      <pre>
        <code ref={text}>{prompt}</code>
      </pre>
      <div className="for-you-setup-actions">
        <button
          type="button"
          className="primary"
          disabled={!interactive}
          onClick={() => void copy()}
        >
          Copy prompt
        </button>
        <Link href="/docs/recommendations" prefetch={false}>
          Read the guide
        </Link>
      </div>
      <p className="small action-status">{message}</p>
    </div>
  );
}

// The For you tab on Find a title: what the member's own AI agent recommends
// to them (docs/for-you.md), oldest first, then the past ones. The page-wide
// My services filter arrives as `included`. Every waiting one arrives, so
// both filters apply here, and the tab says how many they hide. `past` is how
// many past ones the screen's reads ask for.
export function ForYou({
  data,
  kind,
  setKind,
  included,
  myServices,
  past,
  setPast,
  changes,
}: {
  data: Extract<ScreenData, { kind: "search" }>["forYou"] | null;
  kind: TitleKindFilter;
  setKind: (kind: TitleKindFilter) => void;
  included: (title: AccessTitle) => boolean;
  myServices: boolean;
  past?: number;
  setPast: (past?: number) => void;
  changes: CardChanges;
}) {
  const { refresh } = changes;
  const removal = useRemovalFocus();
  // A failed read hides the tab but keeps the last snapshot mounted, so an
  // open note keeps its text.
  const [last, setLast] = useState(data);
  if (data && data !== last) setLast(data);
  // The trailer whose player is open, as it was when the member pressed the
  // poster, and where focus goes once it closes. The list's reads change
  // neither, so none closes or reloads the player, even one that fails.
  const [playing, setPlaying] = useState<{
    name: string;
    trailer: Trailer;
    returnTo: FocusTarget[];
  } | null>(null);
  // The ones the member had already seen when this visit to the tab began.
  // Reads after it opened call none of the rest new, but the rest, and any
  // that arrive meanwhile, stay marked New until the member leaves the tab.
  const [seen, setSeen] = useState<Set<string> | null>(null);
  if (data && !seen)
    setSeen(
      new Set([
        ...visited,
        ...data.waiting.filter((item) => !item.isNew).map((item) => item.id),
      ]),
    );
  useEffect(
    () => () => last?.waiting.forEach((item) => visited.add(item.id)),
    [last],
  );
  // Tells the server the newest one shown, once the member can see the page,
  // which clears the count and marks the bell's notification read. Any that
  // the read after it brings are reported too. A failure leaves both for the
  // next visit to clear.
  const onScreen = useVisible();
  const newest = data?.waiting.findLast((item) => item.isNew)?.id;
  useEffect(() => {
    if (onScreen && newest)
      api("open-recommendations", { through: newest }).then(refresh, () => {});
  }, [onScreen, newest, refresh]);
  if (!last) return null;
  const { waiting } = last;
  const visible = waiting.filter(
    ({ title }) => ofKind(kind)(title) && included(title),
  );
  const hidden = waiting.length - visible.length;
  // Where focus goes once `control`'s card is gone: to the nearest card left,
  // then to Past recommendations, which has the dismissed one.
  const nearest = (control: Element | null) => {
    const card = control?.closest(".title-card");
    return [
      ...around(card, card?.parentElement, ".title-card").map((other) =>
        other.querySelector("a"),
      ),
      pastHeading,
    ];
  };
  const dismissal = {
    start: (control: Element | null) =>
      removal.start(control, nearest(control)),
    done: removal.done,
  };
  return (
    <>
      <div hidden={!data}>
        {waiting.length > 0 ? (
          <>
            <div className="recommend-filters">
              <TitleKindButtons value={kind} onChange={setKind} />
            </div>
            {hidden > 0 && (
              <p className={visible.length ? "small muted" : "empty"}>
                {hiddenNote(hidden, waiting.length, myServices, kind)}
              </p>
            )}
            <section className="search-results" aria-label="For you">
              {visible.map((item) => (
                <WaitingCard
                  key={item.id}
                  item={item}
                  isNew={!seen?.has(item.id)}
                  changes={changes}
                  dismissal={dismissal}
                  onPlay={(poster, name, trailer) =>
                    setPlaying({
                      name,
                      trailer,
                      // The card stays, unless a read takes it or its trailer.
                      returnTo: [
                        poster,
                        poster.closest(".title-card")?.querySelector("a"),
                        ...nearest(poster),
                      ],
                    })
                  }
                />
              ))}
            </section>
          </>
        ) : last.pastCount > 0 ? (
          <div className="empty-card">
            <h2>Nothing waiting.</h2>
            <p>
              Every recommendation has been dismissed or withdrawn. New ones
              from your agent will appear here.
            </p>
          </div>
        ) : (
          <Setup prompt={last.setupPrompt} />
        )}
        {last.pastCount > 0 && (
          <Past
            count={last.pastCount}
            items={last.past}
            asked={past}
            setAsked={setPast}
            changes={changes}
          />
        )}
      </div>
      {playing && (
        <TrailerDialog
          name={playing.name}
          trailer={playing.trailer}
          onClosed={(dialog) => {
            removal.start(dialog, playing.returnTo);
            setPlaying(null);
            removal.done();
          }}
        />
      )}
    </>
  );
}

// Such as "Your filters hide 2 of 5 recommendations. Choose All to see them."
function hiddenNote(
  hidden: number,
  total: number,
  myServices: boolean,
  kind: TitleKindFilter,
) {
  const what =
    hidden < total
      ? `${hidden} of ${total} recommendations`
      : total === 1
        ? "your only recommendation"
        : `all ${total} recommendations`;
  const how = !myServices
    ? "Choose All"
    : kind === "all"
      ? "Turn off My services"
      : "Turn off My services and choose All";
  return `Your filters hide ${what}. ${how} to see ${hidden === 1 ? "it" : "them"}.`;
}
