import type { Mention, MentionTitle, Person } from "./shared";

// Mentions in a composer's text (docs/title-feed.md#mentions): which friends
// an @ query and which titles a # query match, and how picking one and
// editing the text move the mentions. Places count UTF-16 code units, as the
// API does.

// A composer's text and the mentions placed in it.
export type MentionDraft = { body: string; mentions: Mention[] };

// Whether `query` starts a word of `text`, ignoring case. A word starts with
// a letter or digit that follows anything else.
function startsWord(text: string, query: string) {
  const name = text.toLocaleLowerCase();
  const wordy = /[\p{L}\p{N}]/u;
  for (let at = 0; at < name.length; at++)
    if (
      wordy.test(name[at]) &&
      (at === 0 || !wordy.test(name[at - 1])) &&
      name.startsWith(query, at)
    )
      return true;
  return false;
}

// Whether `query` starts a word of the person's display name, or their
// username, ignoring case.
export function mentionMatches(
  person: Pick<Person, "username" | "display_name">,
  query: string,
) {
  const wanted = query.toLocaleLowerCase();
  if (!wanted) return true;
  if (person.username.toLocaleLowerCase().startsWith(wanted)) return true;
  return startsWord(person.display_name, wanted);
}

// Whether `query` starts a word of the title's name, ignoring case.
export function titleMentionMatches(
  title: Pick<MentionTitle, "name">,
  query: string,
) {
  const wanted = query.toLocaleLowerCase();
  return !wanted || startsWord(title.name, wanted);
}

// The longest query the suggestions answer.
export const mentionQueryLimit = 60;

// A query for mentions: @ for a friend, # for a title.
export type MentionTrigger = "@" | "#";
export type MentionPlace = {
  trigger: MentionTrigger;
  start: number;
  query: string;
};

// The query that ends at `caret`: the text after the last @ or # that starts
// a word, on one line and outside every mention, or null without one.
export function mentionQuery(
  { body, mentions }: MentionDraft,
  caret: number,
): MentionPlace | null {
  const before = body.slice(0, caret);
  const found = (["@", "#"] as const)
    .map((trigger) => ({ trigger, start: before.lastIndexOf(trigger) }))
    .filter(({ start }) => start >= 0)
    .map(({ trigger, start }) => ({
      trigger,
      start,
      query: before.slice(start + 1),
    }))
    .filter(
      ({ start, query }) =>
        query.length <= mentionQueryLimit &&
        !/^\s|\n/.test(query) &&
        !(start > 0 && /[\p{L}\p{N}_]/u.test(before[start - 1])) &&
        !mentions.some(
          (mention) =>
            mention.start + mention.length > start && mention.start < caret,
        ),
    )
    .sort((a, b) => b.start - a.start);
  return found[0] ?? null;
}

// The draft with `picked`, a friend for an @ query or a title for a #
// query, picked for the query at `place`: the friend's current display name
// or the title's name replaces the symbol and the query, followed by a
// space, where the caret goes.
export function pickMention(
  draft: MentionDraft,
  place: Pick<MentionPlace, "start" | "query">,
  picked:
    | Pick<Person, "user_id" | "username" | "display_name">
    | Pick<MentionTitle, "id" | "name">,
): MentionDraft & { caret: number } {
  const end = place.start + 1 + place.query.length;
  const after = draft.body.slice(end);
  const name = "user_id" in picked ? picked.display_name : picked.name;
  const inserted = name + (/^\s/.test(after) ? "" : " ");
  const shift = inserted.length - (end - place.start);
  const mention: Mention =
    "user_id" in picked
      ? {
          type: "member",
          start: place.start,
          length: name.length,
          userId: picked.user_id,
          username: picked.username,
        }
      : {
          type: "title",
          start: place.start,
          length: name.length,
          titleId: picked.id,
        };
  return {
    body: draft.body.slice(0, place.start) + inserted + after,
    mentions: [
      ...draft.mentions.filter(
        (mention) => mention.start + mention.length <= place.start,
      ),
      mention,
      ...draft.mentions
        .filter((mention) => mention.start >= end)
        .map((mention) => ({ ...mention, start: mention.start + shift })),
    ],
    caret: place.start + inserted.length,
  };
}

// The draft after its text becomes `body`, as by typing, pasting, or
// deleting. `caret`, where the caret is after the change if known, settles
// which of repeated letters changed. `typed` says the change put text in,
// such as typing or pasting over a selection that began with the same
// letters, so it never counts as a deletion. Mentions outside the change keep
// their names. A picked mention edits as one unit: deleting into it removes
// all of it, and any other change inside it turns it back into plain text.
// `caret` in the result says where the caret goes when removing a whole
// mention took more text than the field changed.
export function editMentions(
  draft: MentionDraft,
  body: string,
  caret?: number,
  typed = false,
): MentionDraft & { caret?: number } {
  const old = draft.body;
  if (!draft.mentions.length || old === body) return { ...draft, body };
  // The changed range: the text after the caret was there before, so the
  // change ends at the caret, which settles repeated letters.
  const shortest = Math.min(old.length, body.length);
  const kept = caret === undefined ? shortest : body.length - caret;
  let tail = 0;
  while (
    tail < Math.min(shortest, kept) &&
    old[old.length - 1 - tail] === body[body.length - 1 - tail]
  )
    tail++;
  let from = 0;
  while (from < shortest - tail && old[from] === body[from]) from++;
  const to = old.length - tail;
  const inserted = body.slice(from, body.length - tail);
  if (!inserted && !typed) {
    // A deletion takes every mention it reaches whole.
    let start = from;
    let end = to;
    for (const mention of draft.mentions)
      if (mention.start < to && mention.start + mention.length > from) {
        start = Math.min(start, mention.start);
        end = Math.max(end, mention.start + mention.length);
      }
    return {
      body: old.slice(0, start) + old.slice(end),
      mentions: draft.mentions
        .filter(
          (mention) =>
            mention.start + mention.length <= start || mention.start >= end,
        )
        .map((mention) =>
          mention.start >= end
            ? { ...mention, start: mention.start - (end - start) }
            : mention,
        ),
      ...(start !== from || end !== to ? { caret: start } : {}),
    };
  }
  const shift = inserted.length - (to - from);
  return {
    body,
    mentions: draft.mentions.flatMap((mention) =>
      mention.start + mention.length <= from
        ? [mention]
        : mention.start >= to
          ? [{ ...mention, start: mention.start + shift }]
          : [],
    ),
  };
}

// The mentions a write sends with its text.
export const sentMentions = (mentions: Mention[]) =>
  mentions.map((mention) =>
    mention.type === "member"
      ? {
          type: "member" as const,
          start: mention.start,
          length: mention.length,
          userId: mention.userId,
        }
      : {
          type: "title" as const,
          start: mention.start,
          length: mention.length,
          titleId: mention.titleId,
        },
  );
