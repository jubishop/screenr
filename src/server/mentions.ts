import type { PoolClient } from "pg";
import { AppError, db, isUuid, text } from "./db";
import { feedEntries } from "./feed";
import { personColumns } from "./profiles";
import { trackBadges } from "./push";
import type { MentionTitle, Person } from "../shared";

// Friend mentions with @ and title mentions with #
// (docs/product-brief.md#mentions--2026-11-12, docs/title-feed.md#mentions):
// the composers' suggestions, and saving, notifying, and erasing the
// mentions in replies, title comments, posts, and reviews. mention-text.ts
// shows them in reads, and mention-cards.ts the cards on mentioned titles'
// pages.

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
// A mention to store: the friend or title, and the place of its name in the
// saved body, in UTF-16 code units.
export type PlacedMention =
  | { start: number; length: number; userId: string }
  | { start: number; length: number; titleId: string };

// The suggestions list shows at most this many friends or titles.
const suggestionLimit = 8;
// A body names at most this many mentions.
const mentionLimit = 50;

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
function mentionMatches(
  person: Pick<Person, "username" | "display_name">,
  query: string,
) {
  const wanted = query.toLocaleLowerCase();
  if (!wanted) return true;
  if (person.username.toLocaleLowerCase().startsWith(wanted)) return true;
  return startsWord(person.display_name, wanted);
}

// Whether `query` starts a word of the title's name, ignoring case.
function titleMentionMatches(title: Pick<MentionTitle, "name">, query: string) {
  const wanted = query.toLocaleLowerCase();
  return !wanted || startsWord(title.name, wanted);
}

// The longest query the suggestions answer.
const mentionQueryLimit = 60;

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
    `SELECT ${personColumns("m")} FROM (${mentionable()}) m`,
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

// The titles `$1` has interacted with, each with its latest time: a current
// watch status, Not interested included, rating or review, Recommend, or top
// 10 place, or a title comment or reply about the title that isn't removed
// (docs/title-feed.md#mentions). A top 10 place without an entry, from a list
// older than top 10 entries, sorts last, though its Recommend has a time.
const interacted = `SELECT title_id,max(at) AS at FROM (
    SELECT title_id,activity_at AS at FROM watch_progress WHERE owner_id=$1 AND active
    UNION ALL SELECT title_id,activity_at FROM feed_item
      WHERE owner_id=$1 AND active AND item_type IN ('want_to_watch','recommended')
    UNION ALL SELECT title_id,created_at FROM not_interested WHERE user_id=$1
    UNION ALL SELECT title_id,activity_at FROM review WHERE owner_id=$1 AND active
    UNION ALL SELECT t.title_id,coalesce(e.activity_at,'-infinity') FROM top_ten t
      LEFT JOIN top_ten_entry e ON e.owner_id=t.owner_id AND e.title_id=t.title_id AND e.active
      WHERE t.owner_id=$1
    UNION ALL SELECT title_id,created_at FROM title_comment WHERE owner_id=$1 AND removed_at IS NULL
    UNION ALL SELECT c.title_id,cm.created_at FROM comment cm JOIN conversation c ON c.id=cm.conversation_id
      WHERE cm.author_id=$1 AND cm.removed_at IS NULL
  ) i GROUP BY title_id`;

// Up to eight of the titles the viewer has interacted with whose name has a
// word starting with `query`, most recent interaction first. It reads only
// stored titles, never the catalog.
export async function titleMentionSuggestions(
  viewer: string,
  query: string,
): Promise<{ suggestions: MentionTitle[] }> {
  if (query.length > mentionQueryLimit) return { suggestions: [] };
  const { rows } = await db.query<MentionTitle>(
    `SELECT t.id,t.kind,t.name,t.poster_path,t.release_date
    FROM (${interacted}) i JOIN title t ON t.id=i.title_id
    ORDER BY i.at DESC,t.name,t.id`,
    [viewer],
  );
  return {
    suggestions: rows
      .filter((title) => titleMentionMatches(title, query))
      .slice(0, suggestionLimit),
  };
}

const invalid = () => new AppError("Invalid mentions.");

// The mentions a write sends with `body`: each
// `{ "type": "member", "start", "length", "userId" }` or
// `{ "type": "title", "start", "length", "titleId" }`, placed in `body` by
// UTF-16 code units, without overlaps.
function mentionList(value: unknown, body: string): PlacedMention[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > mentionLimit) throw invalid();
  const list = value
    .map((mention): PlacedMention => {
      const { type, start, length, userId, titleId } = (mention ??
        {}) as Record<string, unknown>;
      const target = type === "member" ? userId : titleId;
      if (
        (type !== "member" && type !== "title") ||
        typeof start !== "number" ||
        typeof length !== "number" ||
        typeof target !== "string" ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(length) ||
        start < 0 ||
        length < 1 ||
        start + length > body.length ||
        target.length > 255
      )
        throw invalid();
      return type === "member"
        ? { start, length, userId: target }
        : { start, length, titleId: target };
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
// was open, as does a mention of a title the writer hasn't interacted with.
// Each kept mention holds the friend's current display name or the title's
// name. The text is then checked as `label`, as other text is.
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
  const members = wanted.flatMap((mention) =>
    "userId" in mention ? [mention.userId] : [],
  );
  const titles = wanted.flatMap((mention) =>
    "titleId" in mention ? [mention.titleId] : [],
  );
  const memberNames = new Map(
    members.length
      ? (
          await client.query<{ user_id: string; display_name: string }>(
            mentionable("AND f.user_id=ANY($3)"),
            [writer, owner, members],
          )
        ).rows.map((row) => [row.user_id, row.display_name])
      : [],
  );
  const titleNames = new Map(
    titles.length
      ? (
          await client.query<{ id: string; name: string }>(
            `SELECT t.id,t.name FROM (${interacted}) i JOIN title t ON t.id=i.title_id
            WHERE t.id=ANY($2)`,
            [writer, titles],
          )
        ).rows.map((row) => [row.id, row.name])
      : [],
  );
  let saved = "";
  let at = 0;
  const placed: PlacedMention[] = [];
  for (const mention of wanted) {
    const name =
      "userId" in mention
        ? memberNames.get(mention.userId)
        : titleNames.get(mention.titleId);
    if (!name) continue;
    saved += body.slice(at, mention.start);
    placed.push(
      "userId" in mention
        ? { start: saved.length, length: name.length, userId: mention.userId }
        : {
            start: saved.length,
            length: name.length,
            titleId: mention.titleId,
          },
    );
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

// When the item with ID `id` in `column`'s table first mentioned each title
// it mentions now. Read it before a change to the item's text, which drops
// its mentions, to keep those times for the titles it still mentions.
export async function titleMentionTimes(
  client: Queryable,
  column: MentionColumn,
  id: string,
): Promise<Map<string, Date>> {
  const { rows } = await client.query<{ title_id: string; at: Date }>(
    `SELECT title_id,min(mentioned_at) AS at FROM mention
    WHERE ${column}=$1 AND title_id IS NOT NULL GROUP BY title_id`,
    [id],
  );
  return new Map(rows.map((row) => [row.title_id, row.at]));
}

// Replaces the mentions stored for an item, the reply or entry with ID `id`
// in `column`'s table. A title it mentioned before keeps its time from
// `since`, from titleMentionTimes, so its card keeps its place; everything
// else is mentioned now.
export async function saveMentions(
  client: Queryable,
  column: MentionColumn,
  id: string,
  mentions: PlacedMention[],
  since: Map<string, Date> = new Map(),
) {
  await client.query(`DELETE FROM mention WHERE ${column}=$1`, [id]);
  if (!mentions.length) return;
  await client.query(
    `INSERT INTO mention(${column},member_id,title_id,start,length,mentioned_at)
    SELECT $1,m,t,s,l,coalesce(a,now())
    FROM unnest($2::text[],$3::text[],$4::int[],$5::int[],$6::timestamptz[]) AS u(m,t,s,l,a)`,
    [
      id,
      mentions.map((mention) => ("userId" in mention ? mention.userId : null)),
      mentions.map((mention) =>
        "titleId" in mention ? mention.titleId : null,
      ),
      mentions.map((mention) => mention.start),
      mentions.map((mention) => mention.length),
      mentions.map((mention) =>
        "titleId" in mention ? (since.get(mention.titleId) ?? null) : null,
      ),
    ],
  );
}

// Notifies each friend that an item's new `mentions` name, other than its
// writer, with a mention notification. A reply's shares its comment and reply
// notifications' key, so a member one of those already notifies gets nothing
// more; an entry notifies each member once, so a review edit notifies only
// the friends it newly mentions or whose earlier mention notification
// pruneNotifications deleted. Call it in the save's transaction, after
// saveMentions.
export async function notifyMentions(
  client: Queryable,
  writer: string,
  column: MentionColumn,
  id: string,
  mentions: PlacedMention[],
) {
  const members = [
    ...new Set(
      mentions.flatMap((mention) =>
        "userId" in mention ? [mention.userId] : [],
      ),
    ),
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
  mentions: {
    member_id: string | null;
    title_id?: string | null;
    start: number;
    length: number;
  }[],
  erased: Set<string>,
) {
  let text = "";
  let at = 0;
  const kept: PlacedMention[] = [];
  for (const { member_id, title_id, start, length } of mentions) {
    const end = start + length;
    if (start < at || end > body.length) continue;
    text += body.slice(at, start);
    at = end;
    if (member_id !== null && erased.has(member_id)) {
      if ((!text || /\s$/.test(text)) && /\s/.test(body[at] ?? "")) at++;
      continue;
    }
    kept.push(
      member_id !== null
        ? { start: text.length, length, userId: member_id }
        : { start: text.length, length, titleId: title_id! },
    );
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
// stored again at their new places, titles at their first times. A body
// that held nothing else keeps one space, or none for a review with a
// rating.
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
    const since = await titleMentionTimes(client, column, id);
    const stored = (
      await client.query<{
        member_id: string | null;
        title_id: string | null;
        start: number;
        length: number;
      }>(
        `SELECT member_id,title_id,start,length FROM mention WHERE ${column}=$1 ORDER BY start`,
        [id],
      )
    ).rows;
    const result = withoutNames(item.body, stored, erased);
    const blank = !result.body.trim();
    await client.query(`UPDATE ${table} SET body=$2 WHERE id=$1`, [
      id,
      blank ? (item.rating !== null ? null : " ") : result.body,
    ]);
    await saveMentions(client, column, id, blank ? [] : result.mentions, since);
  }
}
