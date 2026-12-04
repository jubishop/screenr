"use client";
import type { ReactNode, Ref } from "react";
import { ActionButton } from "./action-button";

export type CommentDraft = { body: string; spoiler: boolean };

// Closes the composer `id` with `close`, for Cancel or a successful post.
// Focus returns to the action that opened it, `opener`, unless the reader has
// since moved focus elsewhere, such as into another form.
export function closeComposer(id: string, opener: string, close: () => void) {
  const form = document.getElementById(`${id}-form`);
  const active = document.activeElement;
  close();
  if (form && (!active || active === document.body || form.contains(active)))
    document.getElementById(opener)?.focus();
}

export function CommentComposer({
  id,
  inputRef,
  interactive,
  label,
  fieldLabel,
  submitLabel,
  draft,
  onChange,
  onSubmit,
  onCancel,
  busy,
  error,
  disabled = false,
  nested = false,
  children,
}: {
  id: string;
  inputRef: Ref<HTMLTextAreaElement>;
  interactive: boolean;
  label: string;
  fieldLabel: string;
  submitLabel: string;
  draft: CommentDraft;
  onChange: (change: Partial<CommentDraft>) => void;
  onSubmit: (event: React.SubmitEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  busy: boolean;
  error: string;
  disabled?: boolean;
  nested?: boolean;
  children?: ReactNode;
}) {
  return (
    <form
      id={`${id}-form`}
      className={`composer${nested ? " nested-composer" : ""}`}
      aria-label={label}
      data-composer-id={id}
      onSubmit={onSubmit}
    >
      {children}
      <label htmlFor={id}>{fieldLabel}</label>
      <textarea
        ref={inputRef}
        id={id}
        rows={3}
        required
        maxLength={2000}
        disabled={!interactive}
        value={draft.body}
        placeholder="What do you think?"
        onChange={(event) => onChange({ body: event.target.value })}
      />
      <div className="composer-footer">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={draft.spoiler}
            disabled={!interactive}
            onChange={(event) => onChange({ spoiler: event.target.checked })}
          />
          Contains spoilers
        </label>
        <div className="composer-actions">
          <button
            type="button"
            className="text-button"
            disabled={!interactive}
            onClick={onCancel}
          >
            Cancel
          </button>
          {/* Post stays focusable while posting and while the draft is
              empty. A successful post closes the form, and focus returns to
              the action that opened it. */}
          <ActionButton
            className="primary"
            disabled={!interactive}
            unavailable={busy || disabled || !draft.body.trim()}
          >
            {busy ? "Posting…" : submitLabel}
          </ActionButton>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
