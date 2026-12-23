"use client";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from "react";
import { useRouter } from "next/navigation";
import type { NotificationPage } from "../server/notifications";
import {
  anySignal,
  api,
  readChanged,
  refreshTimedOut,
  useInteractive,
} from "./client";
import { ActivityTime } from "./activity-time";
import { AgentAvatar, Avatar } from "./avatar";
import { Confirmation } from "./confirmation";
import { ActionButton } from "./action-button";
import { useActionError } from "./action-error";
import { useReportNavigation } from "./pending-navigation";

type Item = NotificationPage["items"][number];

export function Notifications({
  count,
  refreshScreen,
}: {
  count: number | null;
  refreshScreen: () => Promise<void>;
}) {
  const interactive = useInteractive();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  useReportNavigation(navigating);
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [cursor, setCursor] = useState<{
    before: string;
    through: string;
  } | null>(null);
  const [page, setPage] = useState<NotificationPage | null>(null);
  // The version of the shown page, or null when none is shown or the reply
  // had none. Polls send it, and an unchanged page answers 304, which keeps
  // the list, its paging, and its Mark all as read boundary without
  // rendering again.
  const version = useRef<string | null>(null);
  const clearPage = useCallback(() => {
    version.current = null;
    setPage(null);
  }, []);
  // A failed read replaces the list with its message and Try again.
  const [error, setError] = useState("");
  // A failed action keeps the list and shows its message beside the control
  // that started it: on its notification, or beneath Mark all as read for
  // "all". The panel's next action or view replaces it.
  const failure = useActionError();
  const [failedAt, setFailedAt] = useState<string | null>(null);
  const failureAt = (at: string) => failedAt === at && failure.alert;
  const [busy, setBusy] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  // Answered requests leave the server's list, so the panel keeps each one
  // with its result until the reader changes the view or closes the panel.
  const [answered, setAnswered] = useState(
    new Map<string, { item: Item; result: string }>(),
  );
  const [declining, setDeclining] = useState<string | null>(null);
  const focusTarget = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(10_000);
    pending.current = controller;
    try {
      const result = await readChanged(
        "notifications",
        {
          unread: String(unreadOnly),
          before: cursor?.before,
          through: cursor?.through,
        },
        version.current,
        anySignal([controller.signal, timeout]),
      );
      if (!controller.signal.aborted && result) {
        version.current = result.version;
        setPage(result.data);
        setError("");
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        clearPage();
        setError(
          timeout.aborted ? refreshTimedOut : (failure as Error).message,
        );
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [cursor, unreadOnly, clearPage]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !pending.current)
        void refresh();
    }, 3000);
    const visible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      pending.current?.abort();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [open, refresh]);

  // The page beneath can change the count while the panel is open, as when For
  // you marks its notification read, so the panel then reads its own page
  // again without waiting for a poll. Its own actions read both.
  const outdated =
    open && !busy && page !== null && count !== null && page.unread !== count;
  useEffect(() => {
    if (outdated) void refresh();
  }, [outdated, refresh]);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current!;
    const place = () => {
      const rect = bell.current!.getBoundingClientRect();
      setPosition({
        top: rect.bottom + 10,
        left: Math.max(16, Math.min(rect.left, window.innerWidth - 436)),
      });
    };
    place();
    element.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      document.body.style.overflow = overflow;
      element.close();
    };
  }, [open]);

  function changeView() {
    clearPage();
    setAnswered(new Map());
    setDeclining(null);
    failure.clear();
  }

  function show() {
    setCursor(null);
    setUnreadOnly(false);
    changeView();
    setError("");
    setOpen(true);
  }

  function visit(href: string) {
    setOpen(false);
    // Reopening the same destination must rerun its reply positioning, which
    // otherwise stays completed in the mounted feed during client navigation.
    if (window.location.pathname + window.location.search === href)
      window.location.assign(href);
    else startNavigation(() => router.push(href));
  }

  async function select(item: Item) {
    if (busy) return;
    // An answered request is already read and no longer listed by the server.
    if (answered.has(item.id)) return visit(item.href);
    pending.current?.abort();
    setBusy(true);
    setFailedAt(item.id);
    await failure.run(async () => {
      const result = await api("read-notification", {
        id: item.id,
      });
      void refreshScreen();
      visit(result.href);
    });
    setBusy(false);
  }

  async function respond(item: Item, action: "accept" | "decline") {
    if (busy) return;
    pending.current?.abort();
    setBusy(true);
    setFailedAt(item.id);
    await failure.run(async () => {
      await api("respond-friend-request", { id: item.id, action });
      focusTarget.current = `result-${item.id}`;
      setDeclining(null);
      setAnswered((current) =>
        new Map(current).set(item.id, {
          item: { ...item, read: true },
          result:
            action === "accept"
              ? "Friend request accepted."
              : "Friend request declined.",
        }),
      );
      await Promise.all([refresh(), refreshScreen()]);
    });
    setBusy(false);
  }

  // Focus follows the reader to the result or back to Decline after Cancel.
  function focusWhen(key: string) {
    return (element: HTMLElement | null) => {
      if (element && focusTarget.current === key) {
        focusTarget.current = null;
        element.focus();
      }
    };
  }

  // A pending friend request offers Accept and Decline; Decline confirms
  // first. Answering replaces both with the result.
  function requestControls(item: Item) {
    const answer = answered.get(item.id);
    if (answer)
      return (
        <p
          className="notification-result small"
          tabIndex={-1}
          ref={focusWhen(`result-${item.id}`)}
        >
          {answer.result}
        </p>
      );
    if (item.kind !== "friend_request") return null;
    if (declining === item.id)
      return (
        <Confirmation
          message={`Decline ${item.actor}’s friend request? The request will be removed.`}
          action="Decline"
          busy={busy}
          onConfirm={() => void respond(item, "decline")}
          onCancel={() => {
            focusTarget.current = `decline-${item.id}`;
            setDeclining(null);
            failure.clear();
          }}
        >
          {failureAt(item.id)}
        </Confirmation>
      );
    return (
      <div className="notification-actions">
        <ActionButton
          className="primary"
          unavailable={busy}
          onClick={() => void respond(item, "accept")}
        >
          Accept
        </ActionButton>
        <ActionButton
          className="secondary"
          unavailable={busy}
          ref={focusWhen(`decline-${item.id}`)}
          onClick={() => {
            failure.clear();
            setDeclining(item.id);
          }}
        >
          Decline
        </ActionButton>
      </div>
    );
  }

  async function markAll() {
    if (busy || !page?.through) return;
    const { through } = page;
    pending.current?.abort();
    setBusy(true);
    setFailedAt("all");
    await failure.run(async () => {
      await api("read-notifications", { through });
      await Promise.all([refresh(), refreshScreen()]);
    });
    setBusy(false);
  }

  const unread = open ? (page?.unread ?? count) : count;
  const items = page
    ? [
        ...page.items,
        ...[...answered.values()]
          .map(({ item }) => item)
          .filter((item) => !page.items.some(({ id }) => id === item.id)),
      ].sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1))
    : [];
  return (
    <>
      <button
        ref={bell}
        className="notification-bell"
        aria-label="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={!interactive}
        onClick={show}
      >
        <svg
          viewBox="0 0 24 24"
          width="23"
          height="23"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path
            d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"
            strokeLinejoin="round"
          />
          <path d="M9 20a3 3 0 0 0 6 0" strokeLinecap="round" />
        </svg>
        {!!unread && (
          <span className="notification-badge">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      <dialog
        ref={dialog}
        className="notification-panel"
        aria-labelledby={heading}
        style={
          {
            "--panel-top": `${position.top}px`,
            "--panel-left": `${position.left}px`,
          } as CSSProperties
        }
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target !== dialog.current) return;
          const rect = dialog.current.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            setOpen(false);
        }}
      >
        <header className="notification-heading">
          <h2 id={heading}>Notifications</h2>
          <button
            className="text-button"
            onClick={() => setOpen(false)}
            aria-label="Close notifications"
          >
            Close
          </button>
        </header>
        <div className="notification-controls">
          <div className="notification-filters">
            {([false, true] as const).map((onlyUnread) => (
              <ActionButton
                key={String(onlyUnread)}
                aria-pressed={unreadOnly === onlyUnread}
                unavailable={busy}
                onClick={() => {
                  if (unreadOnly === onlyUnread && cursor === null) return;
                  changeView();
                  setCursor(null);
                  setUnreadOnly(onlyUnread);
                }}
              >
                {onlyUnread ? "Unread" : "All"}
              </ActionButton>
            ))}
          </div>
          <ActionButton
            className="text-button"
            unavailable={busy || !page?.unread}
            onClick={() => void markAll()}
          >
            Mark all as read
          </ActionButton>
          {failureAt("all")}
        </div>
        <div className="notification-content">
          {error ? (
            <div className="error">
              {error}
              <button className="text-button" onClick={() => void refresh()}>
                Try again
              </button>
            </div>
          ) : !page ? (
            <p className="muted">Loading notifications…</p>
          ) : (
            <>
              {items.length ? (
                <ul className="notification-list">
                  {items.map((item) => (
                    <li
                      key={item.id}
                      className={`notification-item${item.read ? "" : " unread"}`}
                    >
                      <ActionButton
                        className="notification-select"
                        unavailable={busy}
                        onClick={() => void select(item)}
                      >
                        {item.kind === "recommendation" ? (
                          <AgentAvatar />
                        ) : (
                          <Avatar
                            person={{
                              user_id: item.actorId,
                              display_name: item.actor,
                              photo: item.actorPhoto,
                            }}
                          />
                        )}
                        <span className="notification-copy">
                          <span>{item.message}</span>
                          <ActivityTime
                            value={item.createdAt}
                            interactive={interactive}
                          />
                        </span>
                        {!item.read && (
                          <span
                            className="notification-dot"
                            role="img"
                            aria-label="Unread"
                          />
                        )}
                      </ActionButton>
                      {requestControls(item)}
                      {declining !== item.id && failureAt(item.id)}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="notification-empty">
                  <h3>
                    {unreadOnly
                      ? "You're all caught up."
                      : cursor
                        ? "No earlier notifications."
                        : "No notifications yet."}
                  </h3>
                  <p>
                    {unreadOnly
                      ? "New notifications will appear here."
                      : "Friend requests, new friendships, comments, replies, mentions, titles friends save to watch with you, activity from friends you choose, and recommendations from your agent will appear here."}
                  </p>
                </div>
              )}
              <div className="notification-pagination">
                {cursor && (
                  <ActionButton
                    className="secondary"
                    unavailable={busy}
                    onClick={() => {
                      changeView();
                      setCursor(null);
                    }}
                  >
                    Latest notifications
                  </ActionButton>
                )}
                {page.next && (
                  <ActionButton
                    className="secondary"
                    unavailable={busy}
                    onClick={() => {
                      if (!page.next || !page.through) return;
                      changeView();
                      setCursor({ before: page.next, through: page.through });
                    }}
                  >
                    Earlier notifications
                  </ActionButton>
                )}
              </div>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
