"use client";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { writingLimit, type Mention, type ViewerReview } from "../shared";
import { sentMentions } from "../mention-drafts";
import { api, useInteractive } from "./client";
import { MentionField } from "./mentions";
import { ActionButton } from "./action-button";
import { ActionTile } from "./action-tiles";
import { ConfirmAction } from "./confirmation";
import { useRemovalFocus, type FocusTarget } from "./removal-focus";

export type ReviewDraft = {
  rating: number | null;
  body: string;
  spoiler: boolean;
  mentions: Mention[];
};
const emptyDraft: ReviewDraft = {
  rating: null,
  body: "",
  spoiler: false,
  mentions: [],
};
// The review editor's starting draft for a saved review.
export const reviewDraft = ({
  rating,
  body,
  spoiler,
  mentions,
}: ViewerReview): ReviewDraft => ({
  rating,
  body: body ?? "",
  spoiler,
  // Older payloads have none.
  mentions: mentions ?? [],
});
const stars = [1, 2, 3, 4, 5];
const starLabel = (rating: number) =>
  `${rating} star${rating === 1 ? "" : "s"}`;

// A review's rating as filled and empty stars.
export function ReviewStars({ rating }: { rating: number }) {
  return (
    <p className="review-stars">
      {"★".repeat(rating)}
      <span className="review-stars-empty">{"☆".repeat(5 - rating)}</span>
    </p>
  );
}

// The review editor of a title page or a full feed entry: its action, named
// "Rate or review", or "Edit your review" once a review exists, and the form
// that opens beneath the page's or the entry's actions. A title page shows the
// action as `tile`, whose narrower "Edit review" fits it; a feed entry's menu
// calls `show`, and closing the form returns focus to the menu's button,
// `opener`. The form starts from the saved review, Cancel discards changes,
// and the draft survives refresh failures because the view stays mounted.
// `saved` is the viewer's current review, if any. While the page is not
// `available`, such as while a failed read hides it, the form shows only an
// open Remove confirmation, whose action waits for the next read; `holding`
// says one is open. When removing the review can take the button out of the
// page, as with the reader's own review entry, `leaving` gives where focus
// goes instead.
export function useReviewEditor({
  titleId,
  saved,
  available,
  refresh,
  opener,
  leaving,
}: {
  titleId: string | null;
  saved: ReviewDraft | null;
  available: boolean;
  refresh: () => Promise<void>;
  opener?: RefObject<HTMLButtonElement | null>;
  leaving?: () => FocusTarget[];
}) {
  const interactive = useInteractive();
  const removal = useRemovalFocus();
  const id = useId();
  const ids = {
    form: `${id}-form`,
    body: `${id}-body`,
  };
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  // Remove's confirmation closes for good once the review is gone, such as
  // after a removal in another tab, so a new review doesn't reopen it.
  if (confirming && !saved) setConfirming(false);
  const ownButton = useRef<HTMLButtonElement>(null);
  const control = opener ?? ownButton;
  const form = useRef<HTMLFormElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  // Opening focuses the chosen star, or the first one.
  useEffect(() => {
    if (!open) return;
    const radios = [
      ...(form.current?.querySelectorAll<HTMLInputElement>(
        'input[type="radio"]',
      ) ?? []),
    ];
    (radios.find((radio) => radio.checked) ?? radios[0])?.focus();
  }, [open]);
  const empty = draft.rating === null && !draft.body.trim();
  // While the form is open, its action returns to it.
  function show() {
    if (open) {
      form.current?.querySelector<HTMLInputElement>("input")?.focus();
      return;
    }
    setDraft(saved ?? emptyDraft);
    setError("");
    setOpen(true);
  }
  function close() {
    setOpen(false);
    setConfirming(false);
    setError("");
    control.current?.focus();
  }
  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || empty) return;
    setBusy(true);
    setError("");
    try {
      await api("review", {
        title: titleId,
        rating: draft.rating,
        body: draft.body,
        spoiler: draft.spoiler,
        mentions: sentMentions(draft.mentions),
      });
      await refresh();
      close();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const change = (update: Partial<ReviewDraft>) =>
    setDraft((current) => ({ ...current, ...update }));
  const ignoreWhileSaving = (event: React.MouseEvent) => {
    if (busy) event.preventDefault();
  };
  const name = saved ? "Edit your review" : "Rate or review";
  const tile = (
    <ActionTile
      ref={ownButton}
      icon={saved ? "edit" : "review"}
      label={saved ? "Edit review" : name}
      disabled={!interactive}
      unavailable={false}
      aria-expanded={open}
      aria-controls={ids.form}
      onClick={show}
    />
  );
  const confirmingRemove = !!saved && confirming;
  const panel = open && titleId && (available || confirmingRemove) && (
    <form
      ref={form}
      id={ids.form}
      className="review-form"
      aria-label="Your review"
      onSubmit={save}
    >
      {/* While saving, the rating and spoiler flag keep focus but ignore
          changes, as the text is read-only, so the saved review is the one
          shown. */}
      {available && (
        <>
          <fieldset className="star-rating">
            <legend>Your rating</legend>
            <div className="star-choices">
              {stars.map((rating) => (
                <label key={rating} title={starLabel(rating)}>
                  <input
                    type="radio"
                    name="review-rating"
                    value={rating}
                    aria-label={starLabel(rating)}
                    checked={draft.rating === rating}
                    disabled={!interactive}
                    aria-disabled={busy}
                    onClick={ignoreWhileSaving}
                    onChange={() => busy || change({ rating })}
                  />
                  <span>
                    {draft.rating !== null && rating <= draft.rating
                      ? "★"
                      : "☆"}
                  </span>
                </label>
              ))}
              {draft.rating !== null && (
                <ActionButton
                  type="button"
                  className="text-button"
                  disabled={!interactive}
                  unavailable={busy}
                  onClick={() => change({ rating: null })}
                >
                  Clear rating
                </ActionButton>
              )}
            </div>
          </fieldset>
          <label htmlFor={ids.body}>
            Your review <span className="muted">(optional)</span>
          </label>
          <MentionField
            id={ids.body}
            conversation={null}
            rows={4}
            maxLength={writingLimit}
            readOnly={busy}
            disabled={!interactive}
            value={draft}
            placeholder="What did you think?"
            onChange={change}
          />
          <div className="composer-footer">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={draft.spoiler}
                disabled={!interactive}
                aria-disabled={busy}
                onClick={ignoreWhileSaving}
                onChange={(event) =>
                  busy || change({ spoiler: event.target.checked })
                }
              />
              Contains spoilers
            </label>
            <div className="composer-actions">
              {saved && (
                <button
                  type="button"
                  ref={removeButton}
                  className="text-button muted"
                  disabled={!interactive}
                  onClick={() => setConfirming(true)}
                >
                  Remove review
                </button>
              )}
              <button
                type="button"
                className="text-button"
                disabled={!interactive}
                onClick={close}
              >
                Cancel
              </button>
              <ActionButton
                className="primary"
                disabled={!interactive}
                unavailable={busy || empty}
              >
                {busy ? "Saving…" : "Save review"}
              </ActionButton>
            </div>
          </div>
          {error && <p className="error">{error}</p>}
        </>
      )}
      {confirmingRemove && (
        <ConfirmAction
          message="Remove your review? Its rating and text will be erased."
          action="Remove"
          busy={busy}
          unavailable={!available}
          run={async () => {
            if (leaving) removal.start(control.current, leaving());
            await api("remove-review", { title: titleId });
            await refresh();
          }}
          onDone={() => {
            close();
            removal.done();
          }}
          onCancel={() => {
            setConfirming(false);
            removeButton.current?.focus();
          }}
        />
      )}
    </form>
  );
  return { name, show, tile, panel, holding: confirmingRemove };
}
