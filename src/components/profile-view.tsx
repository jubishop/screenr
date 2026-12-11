"use client";
import { Link } from "./pending-navigation";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { ScreenData } from "../server/screens";
import type { Person } from "../shared";
import { memberPath } from "../member-routes";
import { useInteractive } from "./client";
import { DisplayNameEditor } from "./display-name-editor";
import { Avatar } from "./avatar";
import { Icon } from "./icons";
import { ConfirmAction } from "./confirmation";
import { useActionError } from "./action-error";
import { ActionButton } from "./action-button";
import { TopTenSection, type ChangeTopTen } from "./top-ten";
import { ReportFollowUp, ReportForm } from "./report";

type Profile = Extract<ScreenData, { kind: "profile" }>["profile"];
// Turns notifications about a friend's activity on or off.
type ChangeActivityNotifications = (
  target: string,
  enabled: boolean,
) => Promise<void>;
// More actions' choices, and the offer to block after a sent report.
type Guarded = "remove" | "block" | "report" | "reported";
// A profile's title lists, in the order its links stack.
const profileLists = [
  ["want-to-watch", "Want to watch"],
  ["watching", "Watching"],
  ["recommends", "Recommends"],
] as const;

export function ProfileView({
  data,
  user,
  ownProfile,
  busy,
  relationship,
  activityNotifications,
  block,
  saveDisplayName,
  topTen,
}: {
  data: Extract<ScreenData, { kind: "profile" }> | null;
  user: Person;
  ownProfile: boolean;
  busy: boolean;
  relationship: (target: string, action: string) => Promise<void>;
  activityNotifications: ChangeActivityNotifications;
  block: (person: Person) => Promise<void>;
  saveDisplayName: (name: string) => Promise<void>;
  topTen: ChangeTopTen;
}) {
  // A failed read clears `data` and hides the profile. Another member's
  // actions keep the last profile and show only an open Unfriend or Block
  // confirmation, whose action waits for the next read.
  const [profile, setProfile] = useState(data?.profile ?? null);
  if (data && data.profile !== profile) setProfile(data.profile);
  return (
    <>
      {ownProfile && (
        <div className="page-heading profile-heading">
          <Avatar person={user} />
          <div className="profile-identity">
            <DisplayNameEditor name={user.display_name} save={saveDisplayName}>
              <p className="profile-username">@{user.username}</p>
            </DisplayNameEditor>
          </div>
        </div>
      )}
      {profile && !ownProfile && (
        <div className="page-heading">
          {data && (
            <div className="profile-heading">
              <Avatar person={data.profile} />
              <div className="profile-identity">
                <h1>{data.profile.display_name}</h1>
                <p className="profile-username">@{data.profile.username}</p>
              </div>
            </div>
          )}
          {profile.user_id !== user.user_id && (
            <ProfileActions
              profile={profile}
              user={user}
              available={!!data}
              busy={busy}
              relationship={relationship}
              activityNotifications={activityNotifications}
              block={block}
            />
          )}
        </div>
      )}
      {data?.kind === "profile" && (
        <>
          <TopTenSection
            entries={data.topTen}
            own={data.profile.user_id === user.user_id}
            busy={busy}
            change={topTen}
          />
          {/* The viewer's own profile and friends' profiles open their title
              lists, one row each. */}
          {data.profile.can_read &&
            profileLists.map(([kind, name]) => (
              <Link
                key={kind}
                className="profile-link"
                href={memberPath({ kind, username: data.profile.username })}
                prefetch={false}
              >
                {name}
                <Icon name="chevron" />
              </Link>
            ))}
          <details className="profile-friends">
            <summary>Friends ({data.profile.friends.length})</summary>
            <section aria-label="Friends">
              {data.profile.friends.map((person) => (
                <div className="person-row link-row" key={person.user_id}>
                  <Link
                    className="person"
                    href={memberPath({
                      kind: "profile",
                      username: person.username,
                    })}
                    prefetch={false}
                  >
                    <Avatar person={person} />
                    <span className="person-name">
                      <strong>{person.display_name}</strong>
                      <span className="muted"> @{person.username}</span>
                    </span>
                  </Link>
                </div>
              ))}
              {!data.profile.friends.length && (
                <p className="empty">No friends to show yet.</p>
              )}
            </section>
          </details>
          {!data.profile.can_read && (
            <p className="empty">
              You’ll see their activity after you become friends.
            </p>
          )}
        </>
      )}
    </>
  );
}

// Watch together and friend-request actions stay visible, and a friend's
// Activity notifications bell sits beside Watch together. Unfriend, Block,
// and Report sit in More actions. Unfriend and Block each need an in-page
// confirmation, and Report opens its form, then offers to block. A confirmed
// Block opens the Friends page. While the profile is not `available`, only an
// open confirmation or report form shows.
function ProfileActions({
  profile,
  user,
  available,
  busy,
  relationship,
  activityNotifications,
  block,
}: {
  profile: Profile;
  user: Person;
  available: boolean;
  busy: boolean;
  relationship: (target: string, action: string) => Promise<void>;
  activityNotifications: ChangeActivityNotifications;
  block: (person: Person) => Promise<void>;
}) {
  const interactive = useInteractive();
  const row = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [choice, setChoice] = useState<Guarded | null>(null);
  // A friendship that ended elsewhere no longer offers Unfriend, and a new
  // one doesn't reopen its confirmation.
  const confirming =
    choice === "remove" && !profile.accepted_at ? null : choice;
  if (choice && !confirming) setChoice(null);
  const name = profile.display_name;
  // The visible actions share one message beneath their row. The open
  // confirmation keeps its own until it closes.
  const failure = useActionError();
  // The bell's confirmation, until the row's next action or the friendship
  // ends (docs/notifications.md#friend-activity-notifications--2026-11-09).
  const [notice, setNotice] = useState("");
  if (notice && !profile.accepted_at) setNotice("");
  // The bell shows the choice being saved, and the saved one once the
  // profile reads again or the save fails.
  const [saving, setSaving] = useState<boolean | null>(null);
  const following = saving ?? profile.activity_notifications;
  // Pending actions keep focus. Once a focused action finishes, focus moves
  // to the control that replaced it, such as Watch together after Accept.
  // It returns to More actions when a confirmation closes.
  const restoreFocus = useRef<"row" | "more" | null>(null);
  useEffect(() => {
    if (!restoreFocus.current || busy) return;
    const target = restoreFocus.current;
    restoreFocus.current = null;
    if (target === "more") more.current?.focus();
    else if (document.activeElement === document.body)
      (row.current?.firstElementChild as HTMLElement | null)?.focus();
  });
  const act = (action: string) => ({
    disabled: !interactive,
    unavailable: busy,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (event.currentTarget === document.activeElement)
        restoreFocus.current = "row";
      setNotice("");
      void failure.run(() => relationship(profile.user_id, action));
    },
  });
  async function follow(enabled: boolean) {
    setNotice("");
    setSaving(enabled);
    const saved = await failure.run(() =>
      activityNotifications(profile.user_id, enabled),
    );
    setSaving(null);
    if (saved)
      setNotice(
        enabled
          ? `You’ll be notified about ${name}’s activity.`
          : `You won’t be notified about ${name}’s activity.`,
      );
  }
  function close() {
    restoreFocus.current = "more";
    setChoice(null);
  }
  const blockEffect = profile.accepted_at
    ? "This ends your friendship. "
    : profile.requested_by
      ? "This removes the pending friend request. "
      : "";
  return (
    <>
      {available && (
        <div className="inline-actions profile-actions" ref={row}>
          {profile.accepted_at ? (
            <>
              <Link
                className="primary button"
                href={memberPath({
                  kind: "watch-together",
                  with: [profile.username],
                })}
                prefetch={false}
              >
                Watch together
              </Link>
              <ActionButton
                type="button"
                className="icon-button activity-toggle"
                aria-label="Activity notifications"
                aria-pressed={following}
                title="Activity notifications"
                disabled={!interactive}
                unavailable={busy || saving !== null}
                onClick={() => void follow(!following)}
              >
                <Icon name="bell" filled={following} />
              </ActionButton>
            </>
          ) : profile.requested_by === user.user_id ? (
            <ActionButton className="secondary" {...act("remove")}>
              Cancel friend request
            </ActionButton>
          ) : profile.requested_by ? (
            <ActionButton className="primary" {...act("accept")}>
              Accept friend request
            </ActionButton>
          ) : (
            <ActionButton className="primary" {...act("request")}>
              Send friend request
            </ActionButton>
          )}
          <MoreActions
            label={`More actions for ${name}`}
            buttonRef={more}
            disabled={!interactive}
            unavailable={busy}
            items={[
              ...(profile.accepted_at
                ? [{ label: "Unfriend", value: "remove" as const }]
                : []),
              { label: "Block", value: "block" as const },
              { label: "Report", value: "report" as const },
            ]}
            onSelect={setChoice}
          />
        </div>
      )}
      {available && failure.alert}
      {available && notice && <p className="activity-notice">{notice}</p>}
      {confirming === "remove" && (
        <ConfirmAction
          key="remove"
          message={`Unfriend ${name}? You’ll both lose access to each other’s posts and discussions.`}
          action="Unfriend"
          busy={busy}
          unavailable={!available}
          run={() => relationship(profile.user_id, "remove")}
          onDone={close}
          onCancel={close}
        />
      )}
      {confirming === "report" && (
        <ReportForm
          kind="profile"
          name={name}
          target={{ person: profile.user_id }}
          onCancel={close}
          onReported={() => setChoice("reported")}
        />
      )}
      {/* Block from the offer, like Block, stays open until the Friends page
          replaces the profile. */}
      {confirming === "reported" && (
        <ReportFollowUp
          author={profile}
          unavailable={!available}
          block={() => block(profile)}
          onBlocked={() => {}}
          onCancel={close}
        />
      )}
      {/* Block stays open, busy, until the Friends page replaces it. */}
      {confirming === "block" && (
        <ConfirmAction
          key="block"
          message={`Block ${name}? ${blockEffect}You won’t see each other’s profiles, posts, or comments, and neither of you can send a friend request until you unblock them.`}
          action="Block"
          busy={busy}
          unavailable={!available}
          run={() => block(profile)}
          onDone={() => {}}
          onCancel={close}
        />
      )}
    </>
  );
}

// A menu button: Enter, Space, or the arrow keys open it and focus an item.
// Arrow keys, Home, and End move between items. Escape returns to the button;
// moving focus elsewhere or pressing outside closes it.
function MoreActions<T extends string>({
  label,
  items,
  disabled,
  unavailable,
  buttonRef,
  onSelect,
}: {
  label: string;
  items: { label: string; value: T }[];
  disabled: boolean;
  unavailable: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onSelect: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const start = useRef(0);
  const container = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const buttonId = useId();
  const menuId = useId();
  const entries = () =>
    Array.from(
      menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ??
        [],
    );
  useEffect(() => {
    if (!open) return;
    const list = entries();
    list.at(start.current)?.focus();
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  if (open && (disabled || unavailable)) setOpen(false);
  function show(index: number) {
    start.current = index;
    setOpen(true);
  }
  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }
  return (
    <div
      className="more-actions"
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
        ref={buttonRef}
        id={buttonId}
        type="button"
        className="icon-button more-button"
        aria-label={label}
        title="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        unavailable={unavailable}
        onClick={() => (open ? setOpen(false) : show(0))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          if (!unavailable) show(event.key === "ArrowDown" ? 0 : -1);
        }}
      >
        <Icon name="more" />
      </ActionButton>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-labelledby={buttonId}
          className="action-menu"
          onKeyDown={(event) => {
            const list = entries();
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
          {items.map((item) => (
            <button
              key={item.value}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                setOpen(false);
                onSelect(item.value);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
