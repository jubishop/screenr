"use client";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Link } from "./pending-navigation";
import type { ActionInput, WriteAction } from "../server/actions";
import type { ScreenData } from "../server/screens";
import {
  recommendationNoteLimit,
  type AccessTitle,
  type PastRecommendation,
  type WaitingRecommendation,
  type WatchStatus,
} from "../shared";
import { memberPath } from "../member-routes";
import { ActionButton } from "./action-button";
import { useActionError } from "./action-error";
import { api, dateLabel, useInteractive, useVisible } from "./client";
import { ConfirmAction } from "./confirmation";
import type {
  ChangeFinishedDate,
  ChangeWatchStatus,
} from "./entry-title-actions";
import { Icon } from "./icons";
import { around, useRemovalFocus } from "./removal-focus";
import { TitleCard } from "./title-card";
import {
  ofKind,
  TitleKindButtons,
  type TitleKindFilter,
} from "./title-kind-filter";
import { leavingTopTen, type LeavingTopTen } from "./top-ten";
import { localToday, statusLabels, WatchStatusMenu } from "./watch-status";

export type Mutate = <Name extends WriteAction>(
  action: Name,
  body: ActionInput<Name>,
) => Promise<unknown>;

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

type Removal = { start: (control: Element | null) => void; done: () => void };

// The member's note on a recommendation, which their agent reads. The form
// starts from the saved note, and saving blank text removes it, as Remove
// note does once confirmed. With `dismissal`, it dismisses the recommendation
// instead, saving a changed note first, and tells `dismissal` around the
// write that takes the card away.
function NoteForm({
  id,
  name,
  note,
  dismissal,
  busy,
  mutate,
  onClose,
}: {
  id: string;
  // The title's name.
  name: string;
  note: string | null;
  dismissal?: Removal;
  busy: boolean;
  mutate: Mutate;
  onClose: () => void;
}) {
  const field = useId();
  const failure = useActionError();
  const [text, setText] = useState(note ?? "");
  const [removing, setRemoving] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => input.current?.focus(), []);
  const changed = text.trim() !== (note ?? "");
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    dismissal?.start(submitButton.current);
    const saved = await failure.run(async () => {
      if (changed) await mutate("recommendation-note", { id, note: text });
      if (dismissal) await mutate("dismiss-recommendation", { id });
    });
    if (!saved) return;
    if (dismissal) dismissal.done();
    else onClose();
  }
  return (
    <form
      className="note-form"
      aria-label={dismissal ? `Dismiss ${name}` : `Your note on ${name}`}
      onSubmit={(event) => void submit(event)}
    >
      <label htmlFor={field}>
        {dismissal ? "Add a note for your agent (optional)" : "Your note"}
      </label>
      <textarea
        ref={input}
        id={field}
        rows={3}
        maxLength={recommendationNoteLimit}
        readOnly={busy}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <p className="small muted">
        {dismissal
          ? "Dismissing moves it to Past recommendations."
          : "Only you and your agent see it."}
      </p>
      <div className="note-actions">
        <ActionButton
          ref={submitButton}
          className="primary"
          unavailable={busy || !(dismissal || changed)}
        >
          {dismissal ? "Dismiss" : "Save note"}
        </ActionButton>
        <ActionButton
          type="button"
          className="secondary"
          unavailable={busy}
          onClick={onClose}
        >
          Cancel
        </ActionButton>
        {note && !dismissal && (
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

// One waiting recommendation. Its status menu follows the title page's rules,
// so switching a top 10 title to Want to watch or Not interested asks first.
// One form or question is open at a time, and closing it returns focus to the
// button that opened it.
function WaitingCard({
  item,
  isNew,
  busy,
  watchStatus,
  finishedDate,
  mutate,
  dismissal,
}: {
  item: WaitingRecommendation;
  isNew: boolean;
  busy: boolean;
  watchStatus: ChangeWatchStatus;
  finishedDate: ChangeFinishedDate;
  mutate: Mutate;
  dismissal: Removal;
}) {
  const interactive = useInteractive();
  const failure = useActionError();
  const statusButton = useRef<HTMLButtonElement>(null);
  const noteButton = useRef<HTMLButtonElement>(null);
  const dismissButton = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<
    "note" | "dismiss" | Exclude<LeavingTopTen, "withdraw"> | null
  >(null);
  const { title } = item;
  // Only a Recommend keeps a title in the top 10. The question closes for
  // good once the title leaves it elsewhere, so it never reopens unasked.
  const rank = item.viewerRecommended ? item.viewerTopTenRank : null;
  const form = panel === "note" || panel === "dismiss" ? panel : null;
  const leaving = panel === "note" || panel === "dismiss" ? null : panel;
  if (leaving && !rank) setPanel(null);
  const setStatus = (status: WatchStatus | null) =>
    watchStatus(
      title.id,
      status,
      status === "finished" ? localToday() : undefined,
      status === "want_to_watch" ? surface : undefined,
    );
  function open(next: typeof panel) {
    failure.clear();
    setPanel(next);
  }
  function close(control: RefObject<HTMLButtonElement | null>) {
    setPanel(null);
    control.current?.focus();
  }
  return (
    <TitleCard
      title={title}
      heading="h2"
      from={surface}
      mark={isNew ? "New" : undefined}
    >
      <Reason text={item.reason} />
      <p className="small muted">
        Added <Day value={item.createdAt} />
      </p>
      {!form && <Note text={item.note} />}
      <div className="for-you-actions" role="group" aria-label={title.name}>
        <WatchStatusMenu
          kind={title.kind}
          status={item.viewerStatus}
          finishedOn={item.viewerFinishedOn}
          disabled={!interactive}
          unavailable={busy}
          buttonRef={statusButton}
          onStatus={(status) => {
            if (
              rank &&
              (status === "want_to_watch" || status === "not_interested")
            )
              open(status);
            else void failure.run(() => setStatus(status));
          }}
          onDate={(date) =>
            void failure.run(() => finishedDate(title.id, date))
          }
        />
        {item.viewerRecommended && (
          <Link
            className="text-button"
            href={memberPath({ kind: "title", id: title.id, from: surface })}
            prefetch={false}
          >
            ✓ Recommended
          </Link>
        )}
        {/* On a phone these two wrap together. */}
        <div className="for-you-answers">
          <button
            ref={noteButton}
            type="button"
            className="text-button"
            aria-expanded={panel === "note"}
            disabled={!interactive}
            onClick={() => open(panel === "note" ? null : "note")}
          >
            {item.note ? "Edit note" : "Add a note"}
          </button>
          <button
            ref={dismissButton}
            type="button"
            className="text-button"
            aria-expanded={panel === "dismiss"}
            disabled={!interactive}
            onClick={() => open(panel === "dismiss" ? null : "dismiss")}
          >
            Dismiss
          </button>
        </div>
      </div>
      {failure.alert}
      {form && (
        <NoteForm
          key={form}
          id={item.id}
          name={title.name}
          note={item.note}
          dismissal={form === "dismiss" ? dismissal : undefined}
          busy={busy}
          mutate={mutate}
          onClose={() => close(form === "note" ? noteButton : dismissButton)}
        />
      )}
      {leaving && rank && (
        <ConfirmAction
          key={leaving}
          {...leavingTopTen(leaving, title.name, rank)}
          busy={busy}
          run={() => setStatus(leaving)}
          onDone={() => close(statusButton)}
          onCancel={() => close(statusButton)}
        />
      )}
    </TitleCard>
  );
}

// One past recommendation, whose note the member can still change.
function PastCard({
  item,
  busy,
  mutate,
}: {
  item: PastRecommendation;
  busy: boolean;
  mutate: Mutate;
}) {
  const interactive = useInteractive();
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <TitleCard
      title={item.title}
      heading="h3"
      from={surface}
      mark={
        item.viewerStatus ? `✓ ${statusLabels[item.viewerStatus]}` : undefined
      }
    >
      <Reason text={item.reason} />
      <p className="small muted">
        {item.state === "dismissed" ? "Dismissed" : "Withdrawn by your agent"}{" "}
        <Day value={item.endedAt} />
      </p>
      {!editing && <Note text={item.note} />}
      <button
        ref={button}
        type="button"
        className="text-button"
        aria-label={`${item.note ? "Edit" : "Add a"} note on ${item.title.name}`}
        aria-expanded={editing}
        disabled={!interactive}
        onClick={() => setEditing(!editing)}
      >
        {item.note ? "Edit note" : "Add a note"}
      </button>
      {editing && (
        <NoteForm
          id={item.id}
          name={item.title.name}
          note={item.note}
          busy={busy}
          mutate={mutate}
          onClose={() => {
            setEditing(false);
            button.current?.focus();
          }}
        />
      )}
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
  busy,
  mutate,
}: {
  count: number;
  items: PastRecommendation[];
  asked?: number;
  setAsked: (asked?: number) => void;
  busy: boolean;
  mutate: Mutate;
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
            <PastCard key={item.id} item={item} busy={busy} mutate={mutate} />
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
  watchStatus,
  finishedDate,
  mutate,
  refresh,
  busy,
}: {
  data: Extract<ScreenData, { kind: "search" }>["forYou"] | null;
  kind: TitleKindFilter;
  setKind: (kind: TitleKindFilter) => void;
  included: (title: AccessTitle) => boolean;
  myServices: boolean;
  past?: number;
  setPast: (past?: number) => void;
  watchStatus: ChangeWatchStatus;
  finishedDate: ChangeFinishedDate;
  mutate: Mutate;
  refresh: () => Promise<void>;
  busy: boolean;
}) {
  const removal = useRemovalFocus();
  // A failed read hides the tab but keeps the last snapshot mounted, so an
  // open note keeps its text.
  const [last, setLast] = useState(data);
  if (data && data !== last) setLast(data);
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
  // Dismissing moves focus to the nearest card left, then to Past
  // recommendations, which has the dismissed one.
  const dismissal: Removal = {
    start(control) {
      const card = control?.closest(".title-card");
      removal.start(control, [
        ...around(card, card?.parentElement, ".title-card").map((other) =>
          other.querySelector("a"),
        ),
        pastHeading,
      ]);
    },
    done: removal.done,
  };
  return (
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
                busy={busy}
                watchStatus={watchStatus}
                finishedDate={finishedDate}
                mutate={mutate}
                dismissal={dismissal}
              />
            ))}
          </section>
        </>
      ) : last.pastCount > 0 ? (
        <div className="empty-card">
          <h2>Nothing waiting.</h2>
          <p>
            Every recommendation has been dismissed or withdrawn. New ones from
            your agent will appear here.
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
          busy={busy}
          mutate={mutate}
        />
      )}
    </div>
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
