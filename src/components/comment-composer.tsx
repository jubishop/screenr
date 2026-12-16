"use client";
import type { ReactNode, Ref } from "react";
import { writingLimit, type Mention } from "../shared";
import { ActionButton } from "./action-button";
import { MentionField } from "./mentions";

export type CommentDraft = {
  body: string;
  spoiler: boolean;
  mentions: Mention[];
};
export const emptyCommentDraft: CommentDraft = {
  body: "",
  spoiler: false,
  mentions: [],
};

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

// `conversation` is the entry a reply goes to, or null for the writer's own
// title comment or post, which settles who @ can mention.
export function CommentComposer({
  id,
  conversation,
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
  conversation: string | null;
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
      <MentionField
        id={id}
        inputRef={inputRef}
        conversation={conversation}
        rows={3}
        required
        maxLength={writingLimit}
        disabled={!interactive}
        value={draft}
        placeholder="What do you think?"
        onChange={onChange}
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
