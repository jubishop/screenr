"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import type { Mention, MentionTitle, Person } from "../shared";
import { memberPath } from "../member-routes";
import {
  editMentions,
  mentionMatches,
  mentionQuery,
  pickMention,
  titleMentionMatches,
  type MentionDraft,
  type MentionTrigger,
} from "../mention-drafts";
import { read } from "./client";
import { Avatar } from "./avatar";
import { Link } from "./pending-navigation";
import { titleDetails } from "./title-card";

// Mentions on the web (docs/title-feed.md#mentions): text that links each
// mention to the friend's profile or the title's page, and the composer
// field whose @ suggests friends and # titles to mention.

// The suggestions list asks the server once the typing pauses this long.
const pause = 150;
// The server's most suggestions; a shorter list holds every match, so a
// longer query narrows it here.
const suggestionLimit = 8;

// `body` with each mention's name linked to the friend's profile or the
// title's page.
export function MentionText({
  body,
  mentions = [],
}: {
  body: string;
  // Older payloads have none.
  mentions?: Mention[];
}) {
  if (!mentions.length) return body;
  const parts = [];
  let at = 0;
  for (const mention of [...mentions].sort((a, b) => a.start - b.start)) {
    if (mention.start < at) continue;
    parts.push(body.slice(at, mention.start));
    at = mention.start + mention.length;
    parts.push(
      <Link
        key={mention.start}
        className="mention"
        href={memberPath(
          mention.type === "member"
            ? { kind: "profile", username: mention.username }
            : { kind: "title", id: mention.titleId },
        )}
        prefetch={false}
      >
        {body.slice(mention.start, at)}
      </Link>,
    );
  }
  parts.push(body.slice(at));
  return <>{parts}</>;
}

// A friend for an @ query, or a title for a # query.
type Suggestion = Person | MentionTitle;
const isPerson = (item: Suggestion): item is Person => "user_id" in item;
const suggestionMatches = (item: Suggestion, query: string) =>
  isPerson(item)
    ? mentionMatches(item, query)
    : titleMentionMatches(item, query);

type Found = {
  conversation: string | null;
  trigger: MentionTrigger;
  start: number;
  query: string;
  items: Suggestion[];
};

// The server's suggestions for a query.
async function suggest(
  trigger: MentionTrigger,
  conversation: string | null,
  q: string,
  signal: AbortSignal,
): Promise<Suggestion[]> {
  if (trigger === "#")
    return (await read("title-mention-suggestions", { q }, signal)).suggestions;
  return (
    await read(
      "mention-suggestions",
      conversation ? { conversation, q } : { q },
      signal,
    )
  ).suggestions;
}

// A composer's text field. Typing @ lists the friends who can be mentioned,
// those whose name or username starts with what follows it, and typing #
// the titles the writer has interacted with whose name does, most recent
// first; arrows move through them, Enter, Tab, or a click picks one, and
// Escape closes the list. `conversation` is the entry a reply goes to, or
// null for the writer's own title comment, post, or review.
export function MentionField({
  id,
  inputRef,
  conversation,
  value,
  onChange,
  rows,
  required = false,
  maxLength,
  disabled = false,
  readOnly = false,
  placeholder,
}: {
  id: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  conversation: string | null;
  value: MentionDraft;
  onChange: (draft: MentionDraft) => void;
  rows: number;
  required?: boolean;
  maxLength: number;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder: string;
}) {
  const listId = `${useId()}-mentions`;
  const field = useRef<HTMLTextAreaElement | null>(null);
  // Where the caret is while nothing is selected in the focused field.
  const [caret, setCaret] = useState<number | null>(null);
  // Where the caret goes after a change the field didn't make itself.
  const nextCaret = useRef<number | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  // The @ whose list Escape closed.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [highlight, setHighlight] = useState({ key: "", index: 0 });
  useLayoutEffect(() => {
    if (nextCaret.current === null || !field.current) return;
    field.current.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  });

  const place =
    caret === null || disabled || readOnly ? null : mentionQuery(value, caret);
  const start = place?.start ?? null;
  const query = place?.query ?? "";
  const trigger = place?.trigger ?? "@";
  // The last answer for this @ or #, narrowed to what is typed now.
  const known =
    found &&
    found.start === start &&
    found.trigger === trigger &&
    found.conversation === conversation
      ? found
      : null;
  const shown = known
    ? known.items.filter((item) => suggestionMatches(item, query))
    : [];
  const settled =
    !!known &&
    (known.query === query ||
      (query.startsWith(known.query) && known.items.length < suggestionLimit));
  useEffect(() => {
    if (start === null || settled) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      suggest(trigger, conversation, query, controller.signal)
        .then((items) =>
          setFound({ conversation, trigger, start, query, items }),
        )
        // A failed list leaves the field as it is.
        .catch(() => {});
    }, pause);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [conversation, trigger, start, query, settled]);

  // Escape's choice lasts until the caret leaves that @.
  if (dismissed !== null && dismissed !== start) setDismissed(null);
  const open = start !== null && dismissed !== start && shown.length > 0;
  const key = `${trigger}${start}\n${query}`;
  const active = Math.min(
    highlight.key === key ? highlight.index : 0,
    shown.length - 1,
  );
  function pick(item: Suggestion) {
    if (!place) return;
    const picked = pickMention(value, place, item);
    nextCaret.current = picked.caret;
    setCaret(picked.caret);
    onChange({ body: picked.body, mentions: picked.mentions });
  }
  function follow(target: HTMLTextAreaElement) {
    setCaret(
      target.selectionStart === target.selectionEnd
        ? target.selectionEnd
        : null,
    );
  }
  const assign = (node: HTMLTextAreaElement | null) => {
    field.current = node;
    if (typeof inputRef === "function") inputRef(node);
    else if (inputRef) inputRef.current = node;
  };

  return (
    <div className="mention-field">
      <textarea
        ref={assign}
        id={id}
        rows={rows}
        required={required}
        maxLength={maxLength}
        disabled={disabled}
        readOnly={readOnly}
        value={value.body}
        placeholder={placeholder}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onChange={(event) => {
          const target = event.target;
          // Typing, pasting, or dropping text over a selection is no
          // deletion, though it can look like one.
          const typed = (event.nativeEvent as InputEvent).inputType?.startsWith(
            "insert",
          );
          const edited = editMentions(
            value,
            target.value,
            target.selectionEnd,
            typed,
          );
          nextCaret.current = edited.caret ?? null;
          setCaret(edited.caret ?? target.selectionEnd);
          onChange({ body: edited.body, mentions: edited.mentions });
        }}
        onSelect={(event) => follow(event.currentTarget)}
        onFocus={(event) => follow(event.currentTarget)}
        onBlur={() => setCaret(null)}
        onKeyDown={(event) => {
          if (!open || event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setHighlight({
              key,
              index: (active + step + shown.length) % shown.length,
            });
          } else if (
            (event.key === "Enter" || event.key === "Tab") &&
            !event.shiftKey
          ) {
            event.preventDefault();
            pick(shown[active]);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDismissed(start);
          }
        }}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={
            trigger === "#" ? "Titles to mention" : "Friends to mention"
          }
          className="mention-suggestions"
        >
          {shown.map((item, index) => (
            <li
              key={isPerson(item) ? item.user_id : item.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // The field keeps focus, so typing goes on after a pick.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(item)}
            >
              {isPerson(item) ? (
                <>
                  <Avatar person={item} />
                  <span className="mention-suggestion-name">
                    {item.display_name}
                  </span>
                  <span className="muted">@{item.username}</span>
                </>
              ) : (
                <>
                  <span className="mention-suggestion-name">{item.name}</span>
                  <span className="muted">{titleDetails(item)}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mention-status" role="status">
        {open
          ? `${shown.length} ${
              trigger === "#"
                ? shown.length === 1
                  ? "title"
                  : "titles"
                : shown.length === 1
                  ? "friend"
                  : "friends"
            } to mention`
          : ""}
      </p>
    </div>
  );
}
