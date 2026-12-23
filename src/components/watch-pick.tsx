"use client";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Person, PickChange, PickFriends, Title } from "../shared";
import { memberPath } from "../member-routes";
import { mentionMatches } from "../mention-drafts";
import { ActionButton } from "./action-button";
import { Avatar } from "./avatar";
import { Icon } from "./icons";
import { usePanelPosition } from "./panel-position";
import { Link } from "./pending-navigation";

// Our picks on a title page and in a feed entry's watch status menu
// (docs/watch-together.md#our-picks--2026-12-23): a button that saves the
// title to watch with one friend, and the panel it opens, which picks the
// friend or lists the friends the title is saved with.

// The friends the reader can save a title with, and the change that a
// screen's pick controls make. Null while the screen hasn't loaded, or on a
// screen without them.
export const PickContext = createContext<
  | (PickFriends & {
      change: (
        title: string,
        friend: string,
        change: PickChange,
      ) => Promise<unknown>;
    })
  | null
>(null);

// The title a pick control saves, the user IDs of the friends its picks
// save it with, newest first, and how the caller runs a change, showing its
// error.
export type PickTarget = {
  title: Pick<Title, "id" | "kind">;
  saved: string[];
  run: (change: () => Promise<unknown>) => void;
};

// A friend's @username, after a space, when another of `among` has the same
// display name, so the reader can tell whose pick a control changes. Otherwise
// empty, which keeps the words short for larger text.
const usernameIfShared = (friend: Person, among: Person[]) =>
  among.some(
    (other) => other !== friend && other.display_name === friend.display_name,
  )
    ? ` @${friend.username}`
    : "";

// What a target's button and panel show, or null without a target or for a
// reader with no friends, who gets no button.
export function usePick(target: PickTarget | null) {
  const picking = useContext(PickContext);
  if (!target || !picking?.friends.length) return null;
  const { friends, lastId, change } = picking;
  const { title, run } = target;
  const saved = target.saved.flatMap(
    (id) => friends.find((friend) => friend.user_id === id) ?? [],
  );
  // The friend the button saves it with in one tap: the last one picked,
  // until the title is saved with anyone.
  const offered = saved.length
    ? null
    : (friends.find((friend) => friend.user_id === lastId) ?? null);
  // The button shows one friend alone, so their name counts as shared with any
  // of the reader's friends, saved or not.
  const named = (friend: Person) =>
    friend.display_name + usernameIfShared(friend, friends);
  return {
    kind: title.kind,
    saved,
    unsaved: friends.filter((friend) => !saved.includes(friend)),
    offered,
    label: offered
      ? `Watch with ${named(offered)}`
      : !saved.length
        ? "Watch together"
        : saved.length === 1
          ? `✓ With ${named(saved[0])}`
          : `✓ With ${saved.length} friends`,
    change: (friend: Person, what: PickChange) =>
      run(() => change(title.id, friend.user_id, what)),
  };
}
type Pickable = NonNullable<ReturnType<typeof usePick>>;

// What the panel shows: the friends the title is saved with, or the friends
// to pick from.
export type PickView = "saved" | "choose";
export const firstView = (pick: Pickable): PickView =>
  pick.saved.length ? "saved" : "choose";

// The button's photos and words. Larger text drops the photos and wraps the
// words (titles.css), so neither is cut off.
export function PickLabel({ pick }: { pick: Pickable }) {
  const shown = pick.offered ? [pick.offered] : pick.saved.slice(0, 3);
  return (
    <>
      {shown.length > 0 && (
        <span className="pick-photos">
          {shown.map((friend) => (
            <Avatar key={friend.user_id} person={friend} />
          ))}
        </span>
      )}
      <span className="pick-words">{pick.label}</span>
    </>
  );
}
export const pickAnotherLabel = "Pick another friend to watch with";

// The title page's button. With a friend to offer, it saves the title in one
// tap, and its arrow opens the friends to pick from; otherwise it opens the
// panel. Escape returns to whichever opened it; moving focus elsewhere or
// pressing outside closes the panel.
export function PickButton({
  target,
  disabled,
  unavailable,
}: {
  target: PickTarget;
  // `disabled` before hydration; `unavailable` while a request is pending.
  disabled: boolean;
  unavailable: boolean;
}) {
  const pick = usePick(target);
  const [view, setView] = useState<PickView | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  usePanelPosition(panel, container, view);
  useEffect(() => {
    if (!view) return;
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setView(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [view]);
  if (view && (disabled || unavailable || !pick)) setView(null);
  if (!pick) return null;
  const opener = (opens: PickView) => ({
    "aria-haspopup": "dialog" as const,
    "aria-expanded": !!view,
    "aria-controls": view ? panelId : undefined,
    onClick: () => setView(view ? null : opens),
  });
  const { offered } = pick;
  return (
    <div
      className="pick-menu"
      ref={container}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !container.current?.contains(event.relatedTarget)
        )
          setView(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !view) return;
        event.preventDefault();
        setView(null);
        // Beside an arrow, the button saves the title instead of opening.
        (arrow.current ?? button.current)?.focus();
      }}
    >
      <div className={`pick-button${offered ? " split" : ""}`}>
        <ActionButton
          ref={button}
          type="button"
          className="secondary"
          disabled={disabled}
          unavailable={unavailable}
          {...(offered
            ? { onClick: () => pick.change(offered, "save") }
            : opener(firstView(pick)))}
        >
          <PickLabel pick={pick} />
          {!offered && <Icon name="expand" />}
        </ActionButton>
        {offered && (
          <ActionButton
            ref={arrow}
            type="button"
            className="secondary pick-arrow"
            aria-label={pickAnotherLabel}
            title={pickAnotherLabel}
            disabled={disabled}
            unavailable={unavailable}
            {...opener("choose")}
          >
            <Icon name="expand" />
          </ActionButton>
        )}
      </div>
      {view && (
        <div ref={panel} id={panelId} className="status-panel pick-panel">
          <PickPanel
            pick={pick}
            view={view}
            show={setView}
            done={() => {
              setView(null);
              button.current?.focus();
            }}
          />
        </div>
      )}
    </div>
  );
}

// The panel's contents: the friends the title is saved with, each with
// their list and what the reader can do with the pick, or a search for the
// friend to save it with. Each change closes the panel through `done`, which
// returns focus to the button.
export function PickPanel({
  pick,
  view,
  show,
  done,
}: {
  pick: Pickable;
  view: PickView;
  show: (view: PickView) => void;
  done: () => void;
}) {
  const [query, setQuery] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  // Focus starts at the panel, not its search, so a phone's keyboard opens
  // only once the reader wants it.
  useEffect(() => dialog.current?.focus(), [view]);
  const act = (friend: Person, change: PickChange) => {
    done();
    pick.change(friend, change);
  };
  const matches = pick.unsaved.filter((friend) =>
    mentionMatches(friend, query.trim()),
  );
  const frame = (note: string, contents: ReactNode) => (
    <div
      ref={dialog}
      role="dialog"
      aria-label="Watch together"
      tabIndex={-1}
      className="pick-dialog"
    >
      <p className="pick-heading">Watch together</p>
      <p className="small muted">{note}</p>
      {contents}
    </div>
  );
  if (view === "saved")
    return frame(
      "Each friend sees only the list they share with you.",
      <>
        <ul className="pick-saved">
          {pick.saved.map((friend) => (
            <li key={friend.user_id}>
              <span className="pick-friend">
                <Avatar person={friend} />
                <span>
                  <strong>{friend.display_name}</strong>
                  <span className="muted">
                    {usernameIfShared(friend, pick.saved)}
                  </span>
                </span>
              </span>
              <div
                className="pick-actions"
                role="group"
                aria-label={
                  friend.display_name + usernameIfShared(friend, pick.saved)
                }
              >
                <Link
                  className="text-button"
                  href={memberPath({
                    kind: "watch-together",
                    with: [friend.username],
                  })}
                  prefetch={false}
                >
                  See our list
                </Link>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => act(friend, "watched")}
                >
                  Watched together
                </button>
                <button
                  type="button"
                  className="text-button pick-remove"
                  onClick={() => act(friend, "remove")}
                >
                  Remove from our list
                </button>
              </div>
            </li>
          ))}
        </ul>
        {pick.unsaved.length > 0 && (
          <button
            type="button"
            className="secondary wide"
            onClick={() => show("choose")}
          >
            Save with another friend
          </button>
        )}
      </>,
    );
  return frame(
    `Pick a friend to save this ${pick.kind === "movie" ? "movie" : "show"} for the two of you. Only you and that friend can see the pick.`,
    <>
      <input
        type="search"
        aria-label="Search friends"
        placeholder="Search friends"
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul className="pick-choices">
        {matches.map((friend) => (
          <li key={friend.user_id}>
            <button type="button" onClick={() => act(friend, "save")}>
              <Avatar person={friend} />
              <span>
                <strong>{friend.display_name}</strong>
                <span className="muted"> @{friend.username}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!matches.length && (
        <p className="small muted" role="status">
          No friend matches.
        </p>
      )}
    </>,
  );
}
