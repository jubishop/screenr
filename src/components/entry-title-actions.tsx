"use client";
import { useRef, useState, type RefObject } from "react";
import type { SaveSurface, ViewerReview, WatchStatus } from "../shared";
import { useInteractive } from "./client";
import { useActionError } from "./action-error";
import { ConfirmAction } from "./confirmation";
import type { MenuAction } from "./more-actions";
import { useRemovalFocus, type FocusTarget } from "./removal-focus";
import { reviewDraft, useReviewEditor } from "./review";
import { leavingTopTen, type LeavingTopTen } from "./top-ten";
import { localToday, WatchStatusMenu } from "./watch-status";

export type TitleActivity = (
  title: string,
  field: string,
  value: boolean,
  surface?: SaveSurface,
) => Promise<unknown>;
export type ChangeWatchStatus = (
  title: string,
  status: WatchStatus | null,
  finishedOn?: string,
  surface?: SaveSurface,
) => Promise<unknown>;
export type ChangeFinishedDate = (
  title: string,
  date: string | null,
) => Promise<unknown>;

// The reader's own choices for a title, which its actions show and start from.
export type TitleChoices = {
  status: WatchStatus | null;
  // The stored last-finished date (YYYY-MM-DD).
  finishedOn: string | null;
  recommended: boolean;
  topTenRank: number | null;
  review: ViewerReview | null;
};

// The title actions of a full feed entry, including the reader's own
// (docs/interface-design.md#three-actions-under-each-post--2026-12-23), or of
// a For you card: the title page's watch status menu, `status`, for its action
// line, and Recommend and Rate or review, `items`, for its More actions menu,
// whose button is `menuButton`. Each shows the reader's own choice. They
// follow the title page's rules: withdrawing a top 10 title's Recommend, or
// switching it to Want to watch or Not interested, asks first. `failure`, with
// the actions' one message, and `prompts`, the review form and the top 10
// confirmation, go beneath the action line. While a failed read hides the
// entry, `choices` are as last read, and `holding` says an open confirmation
// keeps it shown.
export function useEntryTitleActions({
  title: offered,
  choices,
  look,
  picks,
  surface,
  available,
  busy,
  refresh,
  activity,
  watchStatus,
  finishedDate,
  menuButton,
  entryFocus = () => [],
  reviewFocus,
}: {
  // Null where the actions aren't offered: compact title page entries leave
  // them to the header.
  title: { id: string; name: string; kind: "movie" | "tv" } | null;
  choices: TitleChoices | null;
  // The status menu's look, and the friends that its pick saves the title
  // with, or undefined where it offers none.
  look: "entry" | "words";
  picks?: string[];
  // Where a Want to watch save reports that it was made, if anywhere.
  surface?: SaveSurface;
  available: boolean;
  busy: boolean;
  refresh: () => Promise<void>;
  activity: TitleActivity;
  watchStatus: ChangeWatchStatus;
  finishedDate: ChangeFinishedDate;
  menuButton: RefObject<HTMLButtonElement | null>;
  // Where focus goes when an action takes the entry out of its list, and when
  // removing the review can.
  entryFocus?: () => FocusTarget[];
  reviewFocus?: () => FocusTarget[];
}) {
  const interactive = useInteractive();
  // A long post separates its menu from the message beneath its action line.
  const failure = useActionError({ reveal: true });
  const removal = useRemovalFocus();
  const statusButton = useRef<HTMLButtonElement>(null);
  const review = useReviewEditor({
    titleId: offered?.id ?? null,
    saved: choices?.review ? reviewDraft(choices.review) : null,
    available,
    refresh,
    opener: menuButton,
    leaving: reviewFocus,
  });
  // The title's rank in the reader's top 10, which only a Recommend keeps.
  const rank = choices?.recommended ? choices.topTenRank : null;
  // A confirmation closes for good once its title leaves the top 10
  // elsewhere, so it never reopens unasked.
  const [prompt, setPrompt] = useState<LeavingTopTen | null>(null);
  const open = prompt && rank && offered ? prompt : null;
  if (prompt && !open) setPrompt(null);
  const control = (which: LeavingTopTen) =>
    which === "withdraw" ? menuButton : statusButton;

  // Saving can take the reader's own entry out of the feed, such as when
  // they withdraw its Recommend, and its controls with it. Focus then moves
  // to the nearest entry still shown.
  async function run(
    button: RefObject<HTMLButtonElement | null>,
    action: () => Promise<unknown>,
  ) {
    removal.start(button.current, entryFocus());
    await failure.run(action);
    removal.done();
  }
  function ask(next: LeavingTopTen) {
    failure.clear();
    setPrompt(next);
  }
  function close(which: LeavingTopTen) {
    setPrompt(null);
    control(which).current?.focus();
  }

  const recommended = !!choices?.recommended;
  const items: MenuAction[] = offered
    ? [
        {
          id: "recommend",
          label: recommended ? "Recommended" : "Recommend",
          checked: recommended,
          unavailable: busy,
          onSelect: () => {
            if (rank) ask("withdraw");
            else
              void run(menuButton, () =>
                activity(offered.id, "recommended", !recommended),
              );
          },
        },
        { id: "review", label: review.name, onSelect: review.show },
      ]
    : [];
  const status = offered && choices && (
    <WatchStatusMenu
      look={look}
      kind={offered.kind}
      status={choices.status}
      finishedOn={choices.finishedOn}
      disabled={!interactive}
      unavailable={busy}
      buttonRef={statusButton}
      pick={
        picks && {
          title: offered,
          saved: picks,
          run: (change) => void run(statusButton, change),
        }
      }
      onStatus={(status) => {
        if ((status === "want_to_watch" || status === "not_interested") && rank)
          ask(status);
        else
          void run(statusButton, () =>
            watchStatus(
              offered.id,
              status,
              status === "finished" ? localToday() : undefined,
              status === "want_to_watch" ? surface : undefined,
            ),
          );
      }}
      onDate={(date) =>
        void run(statusButton, () => finishedDate(offered.id, date))
      }
    />
  );
  const prompts = (
    <>
      {review.panel}
      {/* Either way, focus returns to the action. */}
      {open && rank && offered && (
        <ConfirmAction
          key={open}
          {...leavingTopTen(open, offered.name, rank)}
          busy={busy}
          unavailable={!available}
          run={async () => {
            removal.start(control(open).current, entryFocus());
            await (open === "withdraw"
              ? activity(offered.id, "recommended", false)
              : watchStatus(
                  offered.id,
                  open,
                  undefined,
                  open === "want_to_watch" ? surface : undefined,
                ));
          }}
          onDone={() => {
            close(open);
            removal.done();
          }}
          onCancel={() => close(open)}
        />
      )}
    </>
  );
  return {
    status,
    items,
    failure,
    prompts,
    holding: !!open || review.holding,
  };
}
