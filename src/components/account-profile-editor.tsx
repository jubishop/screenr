"use client";
import { Link } from "./pending-navigation";
import { useRef, useState } from "react";
import {
  displayNameLimit,
  usernameLimit,
  usernamePattern,
  type Person,
} from "../shared";
import { memberPath } from "../member-routes";
import { useInteractive } from "./client";
import { ActionButton } from "./action-button";

export function AccountProfileEditor({
  user,
  save,
}: {
  user: Person;
  save: (name: string, username: string) => Promise<void>;
}) {
  const interactive = useInteractive();
  const [draft, setDraft] = useState<{ name: string; username: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const restoreFocus = useRef(false);
  function close() {
    restoreFocus.current = true;
    setDraft(null);
    setError("");
  }
  const valid =
    draft &&
    draft.name.trim().length > 0 &&
    draft.name.trim().length <= displayNameLimit &&
    new RegExp(`^${usernamePattern}$`).test(draft.username.trim());
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !draft || !valid) return;
    setBusy(true);
    setError("");
    try {
      await save(draft.name, draft.username);
      close();
      setSaved(true);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="settings-card account-profile"
      aria-labelledby="account-profile-heading"
    >
      <h2 id="account-profile-heading">Your profile</h2>
      {draft ? (
        <form className="display-name-editor" onSubmit={submit}>
          <label>
            Display name
            <input
              autoFocus
              required
              maxLength={displayNameLimit}
              autoComplete="name"
              value={draft.name}
              readOnly={busy}
              onChange={(event) =>
                setDraft({ ...draft, name: event.target.value })
              }
            />
          </label>
          <label>
            Username
            <input
              required
              maxLength={usernameLimit}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={draft.username}
              readOnly={busy}
              onChange={(event) =>
                setDraft({ ...draft, username: event.target.value })
              }
            />
          </label>
          <p className="small muted">
            Use 3–24 letters, numbers, or underscores. Usernames are saved in
            lowercase. Changing your username changes your profile link. Old
            links will no longer lead to your profile. Someone else can use your
            old username.
          </p>
          <div className="inline-actions">
            <ActionButton className="primary" unavailable={busy || !valid}>
              {busy ? "Saving…" : "Save"}
            </ActionButton>
            <ActionButton
              className="secondary"
              type="button"
              unavailable={busy}
              onClick={close}
            >
              Cancel
            </ActionButton>
          </div>
          {error && <p className="error">{error}</p>}
        </form>
      ) : (
        <>
          <p>
            <strong>{user.display_name}</strong>
            <br />
            <span className="muted">@{user.username}</span>
          </p>
          <div className="inline-actions">
            <button
              ref={(button) => {
                if (button && restoreFocus.current) {
                  restoreFocus.current = false;
                  button.focus();
                }
              }}
              className="secondary"
              disabled={!interactive}
              onClick={() => {
                setDraft({ name: user.display_name, username: user.username });
                setError("");
                setSaved(false);
              }}
            >
              Edit profile
            </button>
            <Link
              className="secondary button"
              href={memberPath({ kind: "profile", username: user.username })}
              prefetch={false}
            >
              View your profile
            </Link>
          </div>
        </>
      )}
      <p className="small action-status">{saved ? "Profile saved." : ""}</p>
    </section>
  );
}
