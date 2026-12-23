"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { WatchStatus } from "../shared";
import { Icon } from "./icons";
import { ActionButton } from "./action-button";
import { usePanelPosition } from "./panel-position";
import {
  firstView,
  pickAnotherLabel,
  PickLabel,
  PickPanel,
  usePick,
  type PickTarget,
  type PickView,
} from "./watch-pick";

export const statusLabels: Record<WatchStatus, string> = {
  want_to_watch: "Want to watch",
  watching: "Watching",
  caught_up: "Caught up",
  finished: "Finished",
  stopped: "Stopped watching",
  not_interested: "Not interested",
};

// Today in the reader's time zone, as YYYY-MM-DD.
export function localToday() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

// A status button with an icon names its action and the reader's current
// status, such as "Watch status: Watching", whether or not its label shows.
export const statusName = (status: WatchStatus | null) =>
  status ? `Watch status: ${statusLabels[status]}` : "Watch status";

// Shows a feed entry's status label only where the entry's whole action line,
// with it, fits on one line: at any width, text size, and number of reaction
// counts. `data-tight` on the line hides the label (feeds.css). The line
// itself isn't observed, since hiding the label can change its height; the
// entry's summary above it is as wide and grows with its text.
function useLabelFit(
  container: RefObject<HTMLElement | null>,
  label: string | null,
) {
  useLayoutEffect(() => {
    const first = container.current;
    const line = first?.parentElement;
    if (label === null || !first || !line) return;
    const fit = () => {
      delete line.dataset.tight;
      const last = line.lastElementChild as HTMLElement;
      if (
        line.scrollWidth > line.clientWidth ||
        last.offsetTop >= first.offsetTop + first.offsetHeight
      )
        line.dataset.tight = "";
    };
    fit();
    const sizes = new ResizeObserver(fit);
    for (const element of [
      line.previousElementSibling,
      ...[...line.children].slice(1),
    ])
      if (element) sizes.observe(element);
    return () => sizes.disconnect();
  }, [container, label]);
}

// The status button. On the title page it shows the current status, or
// "Watch", after the status's icon; a feed `entry` shows the same without an
// outline, and its words only where they fit. A For you card, `words`, shows
// the status alone, or "+ Want to watch". It opens a menu of statuses with
// Clear status. Enter, Space, or the arrow keys open it and focus a choice;
// arrow keys, Home, and End move between choices. Escape returns to the
// button; moving focus elsewhere or pressing outside closes it. The
// last-finished date sits beneath the choices while a progress status exists;
// Want to watch and Not interested have no progress entry to date. A feed
// entry's menu leads with the title's pick, `pick`, whose friends take the
// choices' place (watch-pick.tsx).
export function WatchStatusMenu({
  kind,
  status,
  finishedOn,
  disabled,
  unavailable,
  look,
  buttonRef,
  pick: pickTarget = null,
  onStatus,
  onDate,
}: {
  kind: "movie" | "tv";
  status: WatchStatus | null;
  finishedOn: string | null;
  // `disabled` before hydration; `unavailable` while a request is pending,
  // when the button keeps focus but does not open.
  disabled: boolean;
  unavailable: boolean;
  look: "title" | "entry" | "words";
  // Lets the page return focus to the button, such as after a confirmation.
  buttonRef?: RefObject<HTMLButtonElement | null>;
  pick?: PickTarget | null;
  onStatus: (status: WatchStatus | null) => void;
  onDate: (date: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const pick = usePick(pickTarget);
  // The pick's friends, while they show in place of the choices.
  const [picking, setPicking] = useState<PickView | null>(null);
  const picked = picking && pick;
  // Which choice opening the menu focuses: the current status, or without
  // one the first, or the menu's first or last choice.
  const start = useRef<"status" | "first" | "last">("status");
  const ownButton = useRef<HTMLButtonElement>(null);
  const button = buttonRef ?? ownButton;
  const container = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const buttonId = useId();
  const menuId = useId();
  const dateId = useId();
  const options: WatchStatus[] = [
    "want_to_watch",
    "watching",
    ...(kind === "tv" ? (["caught_up"] as const) : []),
    "finished",
    "stopped",
    "not_interested",
  ];
  const showDate =
    status !== null &&
    status !== "want_to_watch" &&
    status !== "not_interested";
  const items = () =>
    Array.from(
      menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ??
        [],
    );
  useEffect(() => {
    if (!open) return;
    const list = items();
    const statuses = list.filter(
      (item) => item.getAttribute("role") === "menuitemradio",
    );
    (start.current === "first"
      ? list[0]
      : start.current === "last"
        ? list.at(-1)
        : (statuses.find(
            (item) => item.getAttribute("aria-checked") === "true",
          ) ?? statuses[0])
    )?.focus();
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  usePanelPosition(panel, container, open && (picked ? picking : "statuses"));
  const entry = look === "entry";
  const label = status ? statusLabels[status] : "Watch";
  useLabelFit(container, entry ? label : null);
  if (open && (disabled || unavailable)) setOpen(false);
  function show(from: typeof start.current) {
    start.current = from;
    setDraft(finishedOn ?? "");
    setPicking(null);
    setOpen(true);
  }
  function close() {
    setOpen(false);
    button.current?.focus();
  }
  function choose(value: WatchStatus | null) {
    close();
    if (value !== status) onStatus(value);
  }
  function saveDate(value: string | null) {
    close();
    onDate(value);
  }
  return (
    <div
      className="status-menu"
      ref={container}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !container.current?.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          close();
        }
      }}
    >
      <ActionButton
        ref={button}
        id={buttonId}
        type="button"
        className={`${entry ? "icon-button status-icon" : "secondary status-button"}${
          look !== "words" && status ? " chosen" : ""
        }`}
        aria-label={look === "words" ? undefined : statusName(status)}
        title={entry ? statusName(status) : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open && !picked ? menuId : undefined}
        disabled={disabled}
        unavailable={unavailable}
        onClick={() => (open ? setOpen(false) : show("status"))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          if (!unavailable) show(event.key === "ArrowDown" ? "first" : "last");
        }}
      >
        {look !== "words" ? (
          <>
            <Icon
              name={status ?? "no-status"}
              filled={status === "want_to_watch"}
            />
            <span className={entry ? "status-label" : undefined}>{label}</span>
          </>
        ) : status ? (
          `✓ ${label}`
        ) : (
          "+ Want to watch"
        )}
        <Icon name="expand" />
      </ActionButton>
      {open && picked && (
        <div ref={panel} className="status-panel pick-panel">
          <PickPanel
            pick={picked}
            view={picking}
            show={setPicking}
            done={close}
          />
        </div>
      )}
      {open && !picked && (
        <div ref={panel} className="status-panel">
          <div
            ref={menu}
            id={menuId}
            role="menu"
            aria-label="Watch status"
            onKeyDown={(event) => {
              const list = items();
              const index = list.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              const target =
                event.key === "ArrowDown"
                  ? (index + 1) % list.length
                  : event.key === "ArrowUp"
                    ? (index - 1 + list.length) % list.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? list.length - 1
                        : null;
              if (target === null) return;
              event.preventDefault();
              list[target].focus();
            }}
          >
            {pick && (
              <div
                role="group"
                aria-label="Watch together"
                className="status-pick"
              >
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-haspopup={pick.offered ? undefined : "dialog"}
                  onClick={() => {
                    if (!pick.offered) return setPicking(firstView(pick));
                    close();
                    pick.change(pick.offered, "save");
                  }}
                >
                  <PickLabel pick={pick} />
                  {!pick.offered && <Icon name="expand" />}
                </button>
                {pick.offered && (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className="pick-arrow"
                    aria-label={pickAnotherLabel}
                    title={pickAnotherLabel}
                    aria-haspopup="dialog"
                    onClick={() => setPicking("choose")}
                  >
                    <Icon name="expand" />
                  </button>
                )}
              </div>
            )}
            {options.map((value) => (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={value === status}
                tabIndex={-1}
                onClick={() => choose(value)}
              >
                <span className="menu-check" aria-hidden="true">
                  {value === status ? "✓" : ""}
                </span>
                {statusLabels[value]}
              </button>
            ))}
            {status && (
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="clear-status"
                onClick={() => choose(null)}
              >
                <span className="menu-check" />
                Clear status
              </button>
            )}
          </div>
          {showDate && (
            <form
              className="finished-date"
              onSubmit={(event) => {
                event.preventDefault();
                if (draft && draft !== finishedOn) saveDate(draft);
              }}
            >
              <label htmlFor={dateId}>Last finished</label>
              <input
                id={dateId}
                type="date"
                value={draft}
                min="1900-01-01"
                max={localToday()}
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className="finished-date-actions">
                <button
                  type="submit"
                  className="text-button"
                  disabled={!draft || draft === finishedOn}
                >
                  Save date
                </button>
                {finishedOn && (
                  <button
                    type="button"
                    className="text-button muted"
                    onClick={() => saveDate(null)}
                  >
                    Clear date
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
