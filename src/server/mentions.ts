import type { PoolClient } from "pg";
import { AppError, db, isUuid, text } from "./db";
import { feedEntries } from "./feed";
import { trackBadges } from "./push";
import type { Person } from "../shared";
import { mentionMatches, mentionQueryLimit } from "../mention-drafts";

// Friend mentions with @ (docs/product-brief.md#mentions--2026-11-12,
// docs/title-feed.md#mentions): the composers' suggestions, and saving,
// notifying, and erasing the mentions in replies, title comments, posts, and
// reviews. mention-text.ts shows them in reads.

type Queryable = Pick<PoolClient, "query">;

// The column of a mention row, and of the table that holds the item, that
// names its reply or entry.
export type MentionColumn =
  "comment_id" | "title_comment_id" | "discussion_post_id" | "review_id";
const tables: Record<MentionColumn, string> = {
  comment_id: "comment",
  title_comment_id: "title_comment",
  discussion_post_id: "discussion_post",
  review_id: "review",
};
// A mention to store: the friend, and the place of their name in the saved
// body, in UTF-16 code units.
export type PlacedMention = { start: number; length: number; userId: string };

// The suggestions list shows at most this many friends.
export const suggestionLimit = 8;
// A body names at most this many mentions.
const mentionLimit = 50;

// The friends who can be mentioned in a conversation `owner` owns: `writer`'s
// friends who can read it. On the writer's own content that is every friend;
// in a friend's conversation, only that friend's friends too. A block on
// either side leaves a person out.
const mentionable = (only = "") =>
  `SELECT p.user_id,p.username,p.display_name FROM screenr_friends($1) f
  JOIN profile p ON p.user_id=f.user_id WHERE screenr_can_read(f.user_id,$2) ${only}`;

// Up to eight of the viewer's friends who can read the conversation and
// match `query`, by display name. `conversation` is the entry a reply goes
// to; without one, the viewer writes their own title comment, post, or
// review.
export async function mentionSuggestions(
  viewer: string,
  conversation: string | null,
  query: string,
): Promise<{ suggestions: Person[] }> {
  let owner = viewer;
  if (conversation) {
    const entry = isUuid(conversation)
      ? (
          await db.query<{ owner_id: string }>(
            `SELECT c.owner_id FROM ${feedEntries} c
            WHERE c.id=$2::uuid AND screenr_can_read($1,c.owner_id)`,
            [viewer, conversation],
          )
        ).rows[0]
      : undefined;
    if (!entry) throw new AppError("Conversation not found.", 404);
    owner = entry.owner_id;
  }
  if (query.length > mentionQueryLimit) return { suggestions: [] };
  const { rows } = await db.query<Person>(
    `SELECT m.user_id,m.username,m.display_name,screenr_photo(m.user_id) AS photo
    FROM (${mentionable()}) m`,
    [viewer, owner],
  );
  const suggestions = rows
    .filter((person) => mentionMatches(person, query))
    .sort(
      (a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, {
          sensitivity: "base",
        }) || a.username.localeCompare(b.username),
    )
    .slice(0, suggestionLimit);
  return { suggestions };
}

const invalid = () => new AppError("Invalid mentions.");

// The mentions a write sends with `body`: each
// `{ "type": "member", "start", "length", "userId" }`, placed in `body` by
// UTF-16 code units, without overlaps.
function mentionList(value: unknown, body: string): PlacedMention[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > mentionLimit) throw invalid();
  const list = value
    .map((mention) => {
      const { type, start, length, userId } = (mention ?? {}) as Record<
        string,
        unknown
      >;
      if (
        type !== "member" ||
        typeof start !== "number" ||
        typeof length !== "number" ||
        typeof userId !== "string" ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(length) ||
        start < 0 ||
        length < 1 ||
        start + length > body.length ||
        userId.length > 255
      )
        throw invalid();
      return { start, length, userId };
    })
    .sort((a, b) => a.start - b.start);
  if (
    list.some(
      (mention, index) =>
        index > 0 &&
        mention.start < list[index - 1].start + list[index - 1].length,
    )
  )
    throw invalid();
  return list;
}

// `body` and its `mentions` as `writer` saves them in a conversation that
// `owner` owns. A mention of anyone but the friends who can be mentioned
// there stays plain text, such as when a friendship ended while the composer
// was open. Each kept mention holds the friend's current display name. The
// text is then checked as `label`, as other text is.
export async function mentionedText(
  client: Queryable,
  writer: string,
  owner: string,
  body: unknown,
  mentions: unknown,
  label: string,
): Promise<{ body: string; mentions: PlacedMention[] }> {
  if (typeof body !== "string")
    return { body: text(body, label), mentions: [] };
  const wanted = mentionList(mentions, body);
  const names = new Map(
    wanted.length
      ? (
          await client.query<{ user_id: string; display_name: string }>(
            mentionable("AND f.user_id=ANY($3)"),
            [writer, owner, wanted.map((mention) => mention.userId)],
          )
        ).rows.map((row) => [row.user_id, row.display_name])
      : [],
  );
  let saved = "";
  let at = 0;
  const placed: PlacedMention[] = [];
  for (const mention of wanted) {
    const name = names.get(mention.userId);
    if (name === undefined) continue;
    saved += body.slice(at, mention.start);
    placed.push({
      start: saved.length,
      length: name.length,
      userId: mention.userId,
    });
    saved += name;
    at = mention.start + mention.length;
  }
  saved += body.slice(at);
  // Saving trims the text, which moves each mention by the space it cut.
  const lead = saved.length - saved.trimStart().length;
  return {
    body: text(saved, label),
    mentions: placed.map((mention) => ({
      ...mention,
      start: mention.start - lead,
    })),
  };
}

// Replaces the mentions stored for an item, the reply or entry with ID `id`
// in `column`'s table.
export async function saveMentions(
  client: Queryable,
  column: MentionColumn,
  id: string,
  mentions: PlacedMention[],
) {
  await client.query(`DELETE FROM mention WHERE ${column}=$1`, [id]);
  if (!mentions.length) return;
  await client.query(
    `INSERT INTO mention(${column},member_id,start,length)
    SELECT $1,* FROM unnest($2::text[],$3::int[],$4::int[])`,
    [
      id,
      mentions.map((mention) => mention.userId),
      mentions.map((mention) => mention.start),
      mentions.map((mention) => mention.length),
    ],
  );
}

// Notifies each friend that an item's new `mentions` name, other than its
// writer, with a mention notification. A reply's shares its comment and reply
// notifications' key, so a member one of those already notifies gets nothing
// more; an entry notifies each member once, so a review edit notifies only
// the friends it newly mentions. Call it in the save's transaction, after
// saveMentions.
export async function notifyMentions(
  client: Queryable,
  writer: string,
  column: MentionColumn,
  id: string,
  mentions: PlacedMention[],
) {
  const members = [
    ...new Set(mentions.map((mention) => mention.userId)),
  ].filter((member) => member !== writer);
  if (!members.length) return;
  // A reply's comment or reply notification already covers its recipient,
  // and an entry's earlier mention notification is kept.
  const target = column === "comment_id" ? "comment_id" : "entry_id";
  await client.query(
    `INSERT INTO notification(recipient_id,actor_id,kind,${target},email_pending)
    SELECT p.user_id,$1,'mention',$2,p.activity_email FROM profile p
    WHERE p.user_id=ANY($3) AND NOT EXISTS (
      SELECT 1 FROM notification n WHERE n.recipient_id=p.user_id AND n.${target}=$2
        AND (n.kind='mention' OR n.comment_id IS NOT NULL)
    )`,
    [writer, id, members],
  );
}

// `trackBadges` for a change that can hide entry `id`'s mention
// notifications: removing or withdrawing it, or an edit that drops a
// mention (docs/notifications.md#badge-only-updates).
export async function trackMentionBadges(client: Queryable, id: string) {
  const { rows } = await client.query<{ recipient_id: string }>(
    `SELECT recipient_id FROM notification
    WHERE kind='mention' AND entry_id=$1::uuid AND read_at IS NULL`,
    [id],
  );
  return trackBadges(
    client,
    rows.map((row) => row.recipient_id),
  );
}

// `body` without the mentions of `erased`, each name gone with a space it
// would leave doubled, and trimmed as saving trims it. Reports' copies of
// text lose names this way too (eraseReportMentions).
export function withoutNames(
  body: string,
  mentions: { member_id: string; start: number; length: number }[],
  erased: Set<string>,
) {
  let text = "";
  let at = 0;
  const kept: PlacedMention[] = [];
  for (const { member_id, start, length } of mentions) {
    const end = start + length;
    if (start < at || end > body.length) continue;
    text += body.slice(at, start);
    at = end;
    if (erased.has(member_id)) {
      if ((!text || /\s$/.test(text)) && /\s/.test(body[at] ?? "")) at++;
      continue;
    }
    kept.push({ start: text.length, length, userId: member_id });
    text += body.slice(start, end);
  }
  text += body.slice(at);
  const lead = text.length - text.trimStart().length;
  return {
    body: text.trim(),
    mentions: kept.map((mention) => ({
      ...mention,
      start: mention.start - lead,
    })),
  };
}

// Takes the names of the members in `ids`, whose accounts erasure removes,
// out of every body that mentions them, so their mentions show no name and
// no text keeps it (docs/data-and-access.md#account-deletion). Changing a
// body drops its stored mentions (db/049-mentions.sql), so the others are
// stored again at their new places. A body that held nothing else keeps one
// space, or none for a review with a rating.
export async function eraseMentions(client: Queryable, ids: string[]) {
  const erased = new Set(ids);
  const { rows } = await client.query<Record<MentionColumn, string | null>>(
    `SELECT DISTINCT comment_id::text,title_comment_id::text,discussion_post_id::text,review_id::text
    FROM mention WHERE member_id=ANY($1)`,
    [ids],
  );
  for (const row of rows) {
    const column = (Object.keys(tables) as MentionColumn[]).find(
      (name) => row[name] !== null,
    )!;
    const id = row[column]!;
    const table = tables[column];
    const item = (
      await client.query<{ body: string | null; rating: number | null }>(
        `SELECT body,${table === "review" ? "rating" : "NULL::smallint AS rating"} FROM ${table} WHERE id=$1`,
        [id],
      )
    ).rows[0];
    if (item?.body == null) continue;
    const stored = (
      await client.query<{ member_id: string; start: number; length: number }>(
        `SELECT member_id,start,length FROM mention WHERE ${column}=$1 ORDER BY start`,
        [id],
      )
    ).rows;
    const result = withoutNames(item.body, stored, erased);
    const blank = !result.body.trim();
    await client.query(`UPDATE ${table} SET body=$2 WHERE id=$1`, [
      id,
      blank ? (item.rating !== null ? null : " ") : result.body,
    ]);
    await saveMentions(client, column, id, blank ? [] : result.mentions);
  }
}
