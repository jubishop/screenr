import { AppError, db, isBigintId, isUuid, settleAll } from "./db";
import {
  access,
  belongsTo,
  entryOf,
  erasableEntry,
  feedEntries,
  reactionSummary,
  takesPart,
  viewerStatus,
} from "./feed";
import { mentionRefs } from "./mention-text";
import {
  activityEmail,
  notificationColumns,
  presentAll,
  type NotificationRow,
} from "./notifications";
import { pageOf, pageSql, pagedItems, type Page } from "./api-v1-pages";
import {
  comment,
  entry,
  mention,
  person,
  personJson,
  reaction,
  recommendation,
  title,
  titleJson,
  type CommentRow,
  type EntryRow,
  type MentionRow,
  type PersonRow,
  type ReactionRow,
  type RecommendationRow,
  type TitleAnswer,
  type TitleRow,
} from "./api-v1-items";
import { getTitle } from "./catalog";
import { invitationList } from "./invitations";
import { mentionCards } from "./mention-cards";
import { viewablePhoto } from "./photos";
import { pushSettings } from "./push";
import type { Outcome } from "./recommendations";
import { serviceSettings, streamingServices } from "./streaming-services";
import { watchStatus } from "./title-actions";

// The member API's reads of members' data (docs/data-and-access.md#member-api-reads),
// and of what a write changed, in the same shapes
// (docs/data-and-access.md#member-api-writes).
// Each applies the app's access rules for the key's member, $1, when it runs,
// through the feed's `access` (src/server/feed.ts): an entry shows while its
// author is the member or their friend and the member hasn't reported it; a
// reply, while it isn't removed, its author takes part in the entry's
// discussion, and the member hasn't reported it. So blocking, unfriending,
// suspension, reports, and removal take effect at once. Lists read a page's
// keys first and build only the items they send.

// Whole milliseconds, which every item's times and the lists' windows use.
export const ms = (column: string) => `date_trunc('milliseconds',${column})`;
// The mentions the member ($1) sees in the item whose mention rows meet
// `where`, with those of people hidden from them marked.
const shownMentions = (where: string) =>
  mentionRefs(where, "mn.member_id=ANY(h.users)");
// Whether reply `cm` on entry c, with its author's audience a and the
// member's hidden people h, is one the member can read.
export const readableReply = (cm: string) =>
  `${cm}.removed_at IS NULL AND ${takesPart(`${cm}.author_id`)} AND NOT ${cm}.id=ANY(h.replies)`;
// Whether entry c is one the member can open: live, or withdrawn or removed
// with replies they can read, as the app keeps it for its discussion.
const openable = `(c.active OR EXISTS (SELECT 1 FROM comment cm
  WHERE ${entryOf("cm")}=c.id AND ${readableReply("cm")}))`;
// The entry, by ID, that reply or reaction `row` belongs to.
const entryFor = (id: string) =>
  `(SELECT e.* FROM ${feedEntries} e WHERE e.id=${id} LIMIT 1)`;

// The live entries c that the member can read, as a FROM list and the start of
// its WHERE, with each one's author's audience a and the member's hidden
// people h.
export const liveEntries = `${feedEntries} c
  JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
  WHERE c.active AND NOT c.id=ANY(h.entries)`;
// An entry's time: its last edit, or its creation when it can't be edited.
export const entryTime = ms("coalesce(c.updated_at,c.created_at)");
// The item of entry c, with its author's audience a, the member's hidden
// people h, its author's profile p, and its title t.
export const entryItem = `${personJson("p")} AS author,${titleJson("t")} AS title,
  c.id::text AS id,c.item_type AS type,c.active,c.status,c.finished_on,c.rating,
  CASE WHEN c.active THEN c.body END AS body,c.spoiler,c.season,c.episode,c.top_ten_rank,
  CASE WHEN c.active AND ${erasableEntry("c")} THEN ${shownMentions("mn.entry_id=c.id")} ELSE '[]' END AS mentions,
  (SELECT count(*)::int FROM comment cm WHERE ${entryOf("cm")}=c.id AND ${readableReply("cm")}) AS comment_count,
  ${reactionSummary(false)} AS reactions,
  ${ms("c.created_at")} AS created_at,${ms("c.updated_at")} AS updated_at`;
export const entryJoins = `JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
  JOIN profile p ON p.user_id=c.owner_id LEFT JOIN title t ON t.id=c.title_id`;

type Paged<Row> = Row & { at: Date; key: string };
// The entry kinds each person-scoped list holds.
export type EntryScope = {
  owner?: string;
  title?: string;
  types?: string[];
};

// The live entries the member can read that `scope` names: one author's,
// one title's, or the friends feed's, of the given kinds.
export async function entries(viewer: string, scope: EntryScope, page: Page) {
  const window = pageSql(page, entryTime, "c.id::text", 5);
  const { rows } = await db.query<Paged<EntryRow>>(
    `WITH ${access}, page AS MATERIALIZED (
      SELECT c.*,${entryTime} AS at FROM ${liveEntries}
        AND ($2::text IS NULL OR c.owner_id=$2) AND ($3::text IS NULL OR c.title_id=$3)
        AND ($4::text[] IS NULL OR c.item_type=ANY($4::text[]))
        AND ${window.where}
      ORDER BY ${window.order} ${window.limit}
    )
    SELECT c.at,c.id::text AS key,${entryItem} FROM page c ${entryJoins}
    ORDER BY c.at DESC,c.id::text COLLATE "C" DESC`,
    [
      viewer,
      scope.owner ?? null,
      scope.title ?? null,
      scope.types ?? null,
      ...window.params,
    ],
  );
  return pageOf(page, rows, entry);
}

const entryMissing = () => new AppError("Entry not found.", 404);

// One entry the member can open.
export async function oneEntry(viewer: string, id: string) {
  if (!isUuid(id)) throw entryMissing();
  const row = (
    await db.query<EntryRow>(
      `WITH ${access} SELECT ${entryItem} FROM ${feedEntries} c ${entryJoins}
      WHERE c.id=$2::uuid AND NOT c.id=ANY(h.entries) AND ${openable}`,
      [viewer, id],
    )
  ).rows[0];
  if (!row) throw entryMissing();
  return entry(row);
}

// The items of the replies that `replies`, a CTE or a subquery, holds, each a
// comment's row with its `entry_id`, its entry's author `entry_owner`, and its
// `at`.
export const commentItems = (
  replies: string,
) => `SELECT cm.at,cm.id::text AS key,cm.id::text AS id,
    cm.entry_id::text AS entry_id,cm.root_id::text AS root_id,
    ${personJson("author")} AS author,
    CASE WHEN ${takesPart("cm.addressed_id")} THEN ${personJson("addressed")} END AS addressed,
    cm.body,cm.spoiler,${shownMentions("mn.comment_id=cm.id")} AS mentions,
    ${reactionSummary(true)} AS reactions,${ms("cm.created_at")} AS created_at
  FROM (SELECT reply.*,true AS accessible FROM ${replies} reply) cm
  JOIN audience a ON a.owner_id=cm.entry_owner CROSS JOIN hidden h
  JOIN profile author ON author.user_id=cm.author_id
  LEFT JOIN profile addressed ON addressed.user_id=cm.addressed_id`;
export const commentTime = ms("cm.created_at");

// The replies the member can read on an entry they can open.
export async function entryComments(viewer: string, id: string, page: Page) {
  if (!isUuid(id)) throw entryMissing();
  const window = pageSql(page, commentTime, "cm.id::text", 3);
  const { rows } = await db.query<
    { found: string } & Partial<Paged<CommentRow>>
  >(
    `WITH ${access}, entry AS MATERIALIZED (
      SELECT c.id,c.owner_id FROM ${feedEntries} c
      JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
      WHERE c.id=$2::uuid AND NOT c.id=ANY(h.entries) AND ${openable}
    ), page AS MATERIALIZED (
      SELECT cm.*,c.id AS entry_id,c.owner_id AS entry_owner,${commentTime} AS at
      FROM entry c JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
      JOIN comment cm ON ${entryOf("cm")}=c.id
      WHERE ${readableReply("cm")} AND ${window.where}
      ORDER BY ${window.order} ${window.limit}
    )
    SELECT e.id AS found,x.* FROM entry e LEFT JOIN (${commentItems("page")}) x ON true
    ORDER BY x.at DESC,x.key COLLATE "C" DESC`,
    [viewer, id, ...window.params],
  );
  if (!rows[0]) throw entryMissing();
  return pageOf(
    page,
    rows.filter((row) => row.id) as Paged<CommentRow>[],
    comment,
  );
}

// The member's own live replies, on entries they can still read.
export async function ownComments(viewer: string, page: Page) {
  const window = pageSql(page, commentTime, "cm.id::text", 2);
  const { rows } = await db.query<Paged<CommentRow>>(
    `WITH ${access}, page AS MATERIALIZED (
      SELECT cm.*,c.id AS entry_id,c.owner_id AS entry_owner,${commentTime} AS at
      FROM comment cm CROSS JOIN LATERAL ${entryFor(entryOf("cm"))} c
      JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
      WHERE cm.author_id=$1 AND cm.removed_at IS NULL AND NOT c.id=ANY(h.entries)
        AND ${window.where}
      ORDER BY ${window.order} ${window.limit}
    )
    ${commentItems("page")} ORDER BY cm.at DESC,cm.id::text COLLATE "C" DESC`,
    [viewer, ...window.params],
  );
  return pageOf(page, rows, comment);
}

// One reply the member can read, on an entry they can still read.
export async function oneComment(viewer: string, id: string) {
  const { rows } = await db.query<Paged<CommentRow>>(
    `WITH ${access}, page AS MATERIALIZED (
      SELECT cm.*,c.id AS entry_id,c.owner_id AS entry_owner,${commentTime} AS at
      FROM comment cm CROSS JOIN LATERAL ${entryFor(entryOf("cm"))} c
      JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
      WHERE cm.id=$2::bigint AND NOT c.id=ANY(h.entries) AND ${readableReply("cm")}
    )
    ${commentItems("page")}`,
    [viewer, id],
  );
  if (!rows[0]) throw new AppError("Comment not found.", 404);
  return comment(rows[0]);
}

// Whether `comment` names a reply to entry `entry`.
export async function isReplyTo(entry: string, comment: string) {
  return (
    isUuid(entry) &&
    isBigintId(comment) &&
    !!(
      await db.query(
        `SELECT 1 FROM comment cm WHERE cm.id=$2::bigint AND ${entryOf("cm")}=$1::uuid`,
        [entry, comment],
      )
    ).rowCount
  );
}

// The member's reactions r to entries c they can still open and replies cm
// they can still read, as a FROM list and the start of its WHERE. An entry
// shows reactions while live, or while withdrawn with replies unless removal
// erased it, as the app's counts do.
export const ownReactionRows = `reaction r LEFT JOIN comment cm ON cm.id=r.comment_id
  CROSS JOIN LATERAL ${entryFor(`coalesce(${entryOf("r")},${entryOf("cm")})`)} c
  JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
  WHERE r.user_id=$1 AND NOT c.id=ANY(h.entries)
    AND CASE WHEN r.comment_id IS NULL
      THEN (NOT ${erasableEntry("c")} OR c.active) AND ${openable}
      ELSE ${readableReply("cm")} END`;
// What names a member's reaction among theirs: the reply or else the entry it
// is to, since they have at most one to each.
export const reactionKey = "coalesce(r.comment_id::text,c.id::text)";
export const reactionTime = ms("r.updated_at");
const reactionTimes = `${ms("r.created_at")} AS created_at,${ms("r.updated_at")} AS updated_at`;
// The item of reaction r to entry c or a reply to it.
export const reactionItem = `c.id::text AS entry_id,r.comment_id::text AS comment_id,r.kind,${reactionTimes}`;

// The member's own reactions.
export async function ownReactions(viewer: string, page: Page) {
  const window = pageSql(page, reactionTime, reactionKey, 2);
  const { rows } = await db.query<Paged<ReactionRow>>(
    `WITH ${access}
    SELECT ${reactionTime} AS at,${reactionKey} AS key,${reactionItem}
    FROM ${ownReactionRows} AND ${window.where}
    ORDER BY ${window.order} ${window.limit}`,
    [viewer, ...window.params],
  );
  return pageOf(page, rows, reaction);
}

// The member's reaction to entry `entry`, or with `reply`, to that reply.
export async function oneReaction(
  viewer: string,
  entry: string,
  reply: string | null,
) {
  const row = (
    await db.query<ReactionRow>(
      `SELECT coalesce(${entryOf("r")},${entryOf("cm")})::text AS entry_id,
        r.comment_id::text AS comment_id,r.kind,${reactionTimes}
      FROM reaction r LEFT JOIN comment cm ON cm.id=r.comment_id
      WHERE r.user_id=$1 AND ${reply ? "r.comment_id=$2::bigint" : `r.comment_id IS NULL AND ${belongsTo("r", "$2::uuid")}`}`,
      [viewer, reply ?? entry],
    )
  ).rows[0];
  if (!row) throw new AppError("Reaction not found.", 404);
  return reaction(row);
}

// The live entries and replies the member can read that mention them, each
// once, by when its text was last saved with the mention: saveMentions
// stores a member's mentions anew at each save, so a review's edit moves it.
export async function ownMentions(viewer: string, page: Page) {
  const at = ms("x.mentioned_at");
  const key = "coalesce(x.comment_id::text,c.id::text)";
  const window = pageSql(page, at, key, 2);
  const { rows } = await db.query<Paged<MentionRow>>(
    `WITH ${access}, mentioned AS (
      SELECT entry_id,comment_id,min(mentioned_at) AS mentioned_at FROM mention
      WHERE member_id=$1 GROUP BY entry_id,comment_id
    ), page AS MATERIALIZED (
      SELECT ${at} AS at,${key} AS key,x.comment_id,c.id AS entry_id,
        c.owner_id AS entry_owner,c.title_id,x.mentioned_at,
        CASE WHEN x.comment_id IS NULL THEN c.owner_id ELSE cm.author_id END AS author_id,
        CASE WHEN x.comment_id IS NULL THEN c.body ELSE cm.body END AS body,
        CASE WHEN x.comment_id IS NULL THEN c.spoiler ELSE cm.spoiler END AS spoiler
      FROM mentioned x LEFT JOIN comment cm ON cm.id=x.comment_id
      CROSS JOIN LATERAL ${entryFor(`coalesce(x.entry_id,${entryOf("cm")})`)} c
      JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
      WHERE NOT c.id=ANY(h.entries)
        AND CASE WHEN x.comment_id IS NULL THEN c.active ELSE ${readableReply("cm")} END
        AND ${window.where}
      ORDER BY ${window.order} ${window.limit}
    )
    SELECT g.at,g.key,g.entry_id::text AS entry_id,g.comment_id::text AS comment_id,
      ${personJson("p")} AS author,${titleJson("t")} AS title,g.body,g.spoiler,
      CASE WHEN g.comment_id IS NULL THEN ${shownMentions("mn.entry_id=g.entry_id")}
        ELSE ${shownMentions("mn.comment_id=g.comment_id")} END AS mentions,
      ${ms("g.mentioned_at")} AS created_at
    FROM page g JOIN audience a ON a.owner_id=g.entry_owner CROSS JOIN hidden h
    JOIN profile p ON p.user_id=g.author_id LEFT JOIN title t ON t.id=g.title_id
    ORDER BY g.at DESC,g.key COLLATE "C" DESC`,
    [viewer, ...window.params],
  );
  return pageOf(page, rows, mention);
}

// The member's notifications that they can still see, as the bell shows
// them. Candidates are ordered first, so the visibility check, one per
// notification, stops once the page is full (docs/notifications.md#bounded-reads).
export async function ownNotifications(viewer: string, page: Page) {
  const at = ms("n.created_at");
  const window = pageSql(page, at, "n.id::text", 2);
  const { rows } = await db.query<Paged<NotificationItem>>(
    `SELECT n.at,n.id::text AS key,v.*,${titleJson("t")} AS title FROM (
      SELECT n.id,${at} AS at FROM notification n
      WHERE n.recipient_id=$1 AND ${window.where}
      ORDER BY ${window.order} OFFSET 0
    ) n CROSS JOIN LATERAL (
      SELECT ${notificationColumns} FROM bell_notification
      WHERE bell_notification.id=n.id LIMIT 1
    ) v LEFT JOIN title t ON t.id=v.title_id
    ORDER BY n.at DESC,n.id::text COLLATE "C" DESC ${window.limit}`,
    [viewer, ...window.params],
  );
  const shown = rows.slice(0, page.limit);
  const presented = await presentAll(shown);
  return pageOf(page, rows, (row) =>
    notificationItem(row, presented[shown.indexOf(row)].message),
  );
}

type NotificationItem = NotificationRow & { title: TitleRow | null; at: Date };
const notificationItem = (row: NotificationItem, message: string) => ({
  id: row.id,
  kind: row.kind,
  // Always a member, which version 1 promises: for new recommendations, the
  // one whose agent made them.
  actor: person({
    user_id: row.actor_id,
    username: row.username,
    display_name: row.display_name,
  }),
  message,
  title: row.title && title(row.title),
  entryId: row.item_id,
  commentId: row.comment_id,
  read: row.read_at !== null,
  createdAt: row.at.toISOString(),
});

// One notification the member can still see.
export async function oneNotification(viewer: string, id: string) {
  const row = (
    await db.query<NotificationItem>(
      `SELECT v.*,${ms("v.created_at")} AS at,${titleJson("t")} AS title FROM (
        SELECT ${notificationColumns} FROM bell_notification
        WHERE recipient_id=$1 AND id=$2::bigint
      ) v LEFT JOIN title t ON t.id=v.title_id`,
      [viewer, id],
    )
  ).rows[0];
  if (!row) throw new AppError("Notification is no longer available.", 404);
  const [{ message }] = await presentAll([row]);
  return notificationItem(row, message);
}

// A member the key's member can see: anyone but the people hidden from
// them, as blocking, the demo circle, and suspension hide people.
async function visiblePerson(viewer: string, username: string) {
  const row = (
    await db.query<{ user_id: string; can_read: boolean }>(
      `SELECT user_id,screenr_can_read($1,user_id) AS can_read FROM profile
      WHERE username=$2 AND NOT screenr_blocked($1,user_id)`,
      [viewer, username.toLowerCase()],
    )
  ).rows[0];
  if (!row) throw new AppError("Person not found.", 404);
  return row;
}
// The member whose list a person-scoped read names, and whether the key's
// member can read their entries, as they and their friends can: the key's
// member, or another the member can see, whose entries need a friendship
// when `friendsOnly`.
export async function listOwner(
  viewer: string,
  username: string | undefined,
  friendsOnly: boolean,
) {
  if (username === undefined) return { userId: viewer, canRead: true };
  const owner = await visiblePerson(viewer, username);
  if (friendsOnly && !owner.can_read)
    throw new AppError("Only their friends can see this.", 403);
  return { userId: owner.user_id, canRead: owner.can_read };
}

// The user ID of a member the key's member can see.
export async function personId(viewer: string, username: string) {
  return (await visiblePerson(viewer, username)).user_id;
}

// The user ID of a member the key's member blocked, as /me/blocks lists
// them, leaving out suspended members; with `orVisible`, also of anyone
// they can see, whom they can block.
export async function blockTarget(
  viewer: string,
  username: unknown,
  orVisible: boolean,
) {
  const row =
    typeof username === "string"
      ? (
          await db.query<{ user_id: string }>(
            `SELECT p.user_id FROM profile p WHERE p.username=$2
            AND (EXISTS (SELECT 1 FROM block b WHERE b.blocker_id=$1 AND b.blocked_id=p.user_id)
                AND NOT EXISTS (SELECT 1 FROM member_suspension s WHERE s.user_id=p.user_id)
              OR $3 AND NOT screenr_blocked($1,p.user_id))`,
            [viewer, username.toLowerCase(), orVisible],
          )
        ).rows[0]
      : undefined;
  if (!row) throw new AppError("Person not found.", 404);
  return row.user_id;
}

// A list that someone who isn't the owner's friend reads whole, without
// times, as the app shows it: it takes a valid `limit` but neither a cursor
// nor `since` or `until`.
function wholeList(page: Page) {
  if (page.after || page.since || page.until)
    throw new AppError(
      "Only the person's friends can page this list or read it by time.",
      400,
    );
}

// A member's profile photo, which every member who can see them can read.
export async function photo(viewer: string, username: string) {
  const { user_id } = await visiblePerson(viewer, username);
  const { version } = (
    await db.query<{ version: string | null }>(
      "SELECT screenr_photo($1) AS version",
      [user_id],
    )
  ).rows[0];
  const found = version ? await viewablePhoto(viewer, user_id, version) : null;
  if (!found?.image) throw new AppError("They have no photo.", 404);
  return new Response(new Uint8Array(found.image), {
    headers: { "Content-Type": found.content_type },
  });
}

// A member's profile as the member sees it.
export async function profile(viewer: string, username: string) {
  const row = (
    await db.query<
      PersonRow & {
        can_read: boolean;
        requested_by: string | null;
        accepted_at: Date | null;
        activity_notifications: boolean;
      }
    >(
      `SELECT p.user_id,p.username,p.display_name,screenr_can_read($1,p.user_id) AS can_read,
        f.requested_by,f.accepted_at,
        EXISTS (SELECT 1 FROM friend_activity_follow a
          WHERE a.member_id=$1 AND a.friend_id=p.user_id) AS activity_notifications
      FROM profile p LEFT JOIN friendship f
        ON f.low_id=least($1,p.user_id) AND f.high_id=greatest($1,p.user_id)
      WHERE p.username=$2 AND NOT screenr_blocked($1,p.user_id)`,
      [viewer, username.toLowerCase()],
    )
  ).rows[0];
  if (!row) throw new AppError("Person not found.", 404);
  return {
    ...person(row),
    friendship:
      row.user_id === viewer
        ? "self"
        : row.accepted_at
          ? "friends"
          : row.requested_by === viewer
            ? "request_sent"
            : row.requested_by
              ? "request_received"
              : "none",
    canRead: row.can_read,
    activityNotifications: row.activity_notifications,
  };
}

export type PersonItem = { person: PersonRow };
export const personItem = (row: PersonItem & { at: Date }) => ({
  person: person(row.person),
  createdAt: row.at.toISOString(),
});

// The friends p of the member that the parameter `owner` names whom the key's
// member can see, with each friendship f, as a FROM list and the start of its
// WHERE.
export const friendRows = (owner: string) => `friendship f JOIN profile p
    ON p.user_id=CASE WHEN f.low_id=${owner} THEN f.high_id ELSE f.low_id END
  WHERE ${owner} IN (f.low_id,f.high_id) AND f.accepted_at IS NOT NULL
    AND NOT screenr_blocked(f.low_id,f.high_id)
    AND (p.user_id=$1 OR NOT screenr_blocked($1,p.user_id))`;
export const friendTime = ms("f.accepted_at");

// A member's friends whom the key's member can see: by when each friendship
// began for the member and their friends, and to anyone else whole, by
// username, as profiles list them, since the app shows no one else when two
// members became friends.
export async function friends(
  viewer: string,
  owner: string,
  page: Page,
  dated: boolean,
) {
  if (!dated) {
    wholeList(page);
    const { rows } = await db.query<PersonItem>(
      `SELECT ${personJson("p")} AS person
      FROM screenr_friends($2) accepted JOIN profile p ON p.user_id=accepted.user_id
      WHERE p.user_id=$1 OR NOT screenr_blocked($1,p.user_id)
      ORDER BY p.username`,
      [viewer, owner],
    );
    return {
      items: rows.map((row) => ({ person: person(row.person) })),
      nextCursor: null,
    };
  }
  const window = pageSql(page, friendTime, "p.user_id", 3);
  const { rows } = await db.query<Paged<PersonItem>>(
    `SELECT ${friendTime} AS at,p.user_id AS key,${personJson("p")} AS person
    FROM ${friendRows("$2")} AND ${window.where}
    ORDER BY ${window.order} ${window.limit}`,
    [viewer, owner, ...window.params],
  );
  return pageOf(page, rows, personItem);
}

// The member's pending friend requests, sent and received.
export async function friendRequests(viewer: string, page: Page) {
  const at = ms("f.created_at");
  const window = pageSql(page, at, "p.user_id", 2);
  const { rows } = await db.query<Paged<PersonItem & { outgoing: boolean }>>(
    `SELECT ${at} AS at,p.user_id AS key,${personJson("p")} AS person,
      f.requested_by=$1 AS outgoing
    FROM friendship f JOIN profile p
      ON p.user_id=CASE WHEN f.low_id=$1 THEN f.high_id ELSE f.low_id END
    WHERE $1 IN (f.low_id,f.high_id) AND f.accepted_at IS NULL
      AND NOT screenr_blocked($1,p.user_id) AND ${window.where}
    ORDER BY ${window.order} ${window.limit}`,
    [viewer, ...window.params],
  );
  return pageOf(page, rows, (row) => ({
    ...personItem(row),
    direction: row.outgoing ? "outgoing" : "incoming",
  }));
}

// The people the member blocked, apart from suspended members, whom the
// app hides until the suspension is lifted.
export async function blocks(viewer: string, page: Page) {
  const at = ms("b.created_at");
  const window = pageSql(page, at, "p.user_id", 2);
  const { rows } = await db.query<Paged<PersonItem>>(
    `SELECT ${at} AS at,p.user_id AS key,${personJson("p")} AS person
    FROM block b JOIN profile p ON p.user_id=b.blocked_id
    WHERE b.blocker_id=$1
      AND NOT EXISTS (SELECT 1 FROM member_suspension s WHERE s.user_id=p.user_id)
      AND ${window.where}
    ORDER BY ${window.order} ${window.limit}`,
    [viewer, ...window.params],
  );
  return pageOf(page, rows, personItem);
}

// The member's block of `blocked`.
export async function oneBlock(viewer: string, blocked: string) {
  const row = (
    await db.query<PersonItem & { at: Date }>(
      `SELECT ${ms("b.created_at")} AS at,${personJson("p")} AS person
      FROM block b JOIN profile p ON p.user_id=b.blocked_id
      WHERE b.blocker_id=$1 AND b.blocked_id=$2`,
      [viewer, blocked],
    )
  ).rows[0];
  if (!row) throw new AppError("Person not found.", 404);
  return personItem(row);
}

// The titles the member marked Not interested, which only they can read.
export async function notInterested(viewer: string, page: Page) {
  const at = ms("n.created_at");
  const window = pageSql(page, at, "n.title_id", 2);
  const { rows } = await db.query<Paged<{ title: TitleRow }>>(
    `SELECT ${at} AS at,n.title_id AS key,${titleJson("t")} AS title
    FROM not_interested n JOIN title t ON t.id=n.title_id
    WHERE n.user_id=$1 AND ${window.where}
    ORDER BY ${window.order} ${window.limit}`,
    [viewer, ...window.params],
  );
  return pageOf(page, rows, notInterestedItem);
}
export const notInterestedItem = (row: { title: TitleRow; at: Date }) => ({
  title: title(row.title),
  createdAt: row.at.toISOString(),
});

// The member's own status, Recommend, and rating for the title `id`.
const titleAnswerJson = (id: string) =>
  `jsonb_build_object('status',${viewerStatus(id)},
    'recommended',EXISTS (SELECT 1 FROM feed_item own WHERE own.owner_id=$1 AND own.title_id=${id}
      AND own.item_type='recommended' AND own.active),
    'rating',(SELECT own.rating FROM review own WHERE own.owner_id=$1 AND own.title_id=${id} AND own.active))`;
// The item of recommendation r with its title t. Only the member's own ever
// reach it.
export const recommendationItem = `r.id::text AS id,${titleJson("t")} AS title,r.source,r.reason,r.state,r.note,
  ${titleAnswerJson("r.title_id")} AS viewer,${ms("r.created_at")} AS created_at,
  ${ms("r.updated_at")} AS updated_at,${ms("r.ended_at")} AS ended_at`;

// The member's recommendations, waiting and past.
export async function recommendations(viewer: string, page: Page) {
  const at = ms("r.updated_at");
  const window = pageSql(page, at, "r.id::text", 2);
  const { rows } = await db.query<Paged<RecommendationRow>>(
    `WITH page AS MATERIALIZED (
      SELECT r.* FROM recommendation r WHERE r.user_id=$1 AND ${window.where}
      ORDER BY ${window.order} ${window.limit}
    )
    SELECT ${at} AS at,r.id::text AS key,${recommendationItem}
    FROM page r JOIN title t ON t.id=r.title_id ORDER BY ${window.order}`,
    [viewer, ...window.params],
  );
  return pageOf(page, rows, recommendation);
}

// One of the member's recommendations.
export async function oneRecommendation(viewer: string, id: string) {
  const { rows } = await db.query<RecommendationRow>(
    `SELECT ${recommendationItem} FROM recommendation r JOIN title t ON t.id=r.title_id
    WHERE r.user_id=$1 AND r.id=$2::bigint`,
    [viewer, id],
  );
  if (!rows[0]) throw new AppError("Recommendation not found.", 404);
  return recommendation(rows[0]);
}

// The most past recommendations of a title that adding it answers with.
export const earlierLimit = 10;
// What came of each title a request asked to add, with its waiting
// recommendation, the member's own status for it, and its past ones.
export async function recommendationResults(
  viewer: string,
  outcomes: Outcome[],
) {
  const ids = outcomes.map((outcome) => outcome.titleId);
  const [answers, listed] = await settleAll([
    db.query<{ id: string; viewer: TitleAnswer }>(
      `SELECT asked.id,${titleAnswerJson("asked.id")} AS viewer
      FROM unnest($2::text[]) asked(id)`,
      [viewer, ids],
    ),
    db.query<RecommendationRow>(
      `SELECT ${recommendationItem} FROM (
        SELECT *,row_number() OVER (PARTITION BY title_id,state='waiting' ORDER BY id DESC) AS place
        FROM recommendation WHERE user_id=$1 AND title_id=ANY($2::text[])
      ) r JOIN title t ON t.id=r.title_id WHERE r.place<=$3 ORDER BY r.id DESC`,
      [viewer, ids, earlierLimit],
    ),
  ]);
  const viewers = new Map(answers.rows.map((row) => [row.id, row.viewer]));
  return outcomes.map(({ titleId, result, refusal }) => {
    const all = listed.rows.filter((row) => row.title.id === titleId);
    const waiting = all.find((row) => row.state === "waiting");
    return {
      titleId,
      result,
      ...refusal,
      recommendation: waiting ? recommendation(waiting) : null,
      viewer: viewers.get(titleId),
      earlier: all.filter((row) => row !== waiting).map(recommendation),
    };
  });
}

// A member's top 10, which every member who can see their profile can
// read: by each place's last change for the member and their friends, and
// to anyone else whole, in rank order, as profiles show it, since only
// friends see top 10 activity.
export async function topTen(owner: string, page: Page, dated: boolean) {
  if (!dated) {
    wholeList(page);
    const { rows } = await db.query<{ title: TitleRow; rank: number }>(
      `SELECT ${titleJson("t")} AS title,e.rank FROM top_ten e
      JOIN title t ON t.id=e.title_id WHERE e.owner_id=$1 ORDER BY e.rank`,
      [owner],
    );
    return {
      items: rows.map((row) => ({ title: title(row.title), rank: row.rank })),
      nextCursor: null,
    };
  }
  const at = ms("e.updated_at");
  const window = pageSql(page, at, "e.title_id", 2);
  const { rows } = await db.query<Paged<PlaceRow>>(
    `SELECT ${at} AS at,e.title_id AS key,${titleJson("t")} AS title,e.rank,
      ${ms("e.created_at")} AS created_at
    FROM top_ten e JOIN title t ON t.id=e.title_id
    WHERE e.owner_id=$1 AND ${window.where}
    ORDER BY ${window.order} ${window.limit}`,
    [owner, ...window.params],
  );
  return pageOf(page, rows, place);
}

type PlaceRow = { title: TitleRow; rank: number; created_at: Date; at: Date };
const place = (row: PlaceRow) => ({
  title: title(row.title),
  rank: row.rank,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.at.toISOString(),
});

// The member's place for a title in their own top 10.
export async function topTenPlace(owner: string, id: string) {
  const row = (
    await db.query<PlaceRow>(
      `SELECT ${titleJson("t")} AS title,e.rank,${ms("e.created_at")} AS created_at,
        ${ms("e.updated_at")} AS at
      FROM top_ten e JOIN title t ON t.id=e.title_id
      WHERE e.owner_id=$1 AND e.title_id=$2`,
      [owner, id],
    )
  ).rows[0];
  if (!row) throw new AppError("That title is not in your top 10.", 404);
  return place(row);
}

// The member's usable invitations, with their links.
type Invitation = {
  id: string;
  max_uses: number;
  uses: number;
  expires_at: Date;
  created_at: Date;
  joined: PersonRow[];
  url: string;
};
export async function invitations(viewer: string, page: Page) {
  const listed: Invitation[] = await invitationList(viewer);
  const rows = listed.map((invitation) => ({
    ...invitation,
    at: invitation.created_at,
    key: invitation.id,
  }));
  return pageOf(page, pagedItems(page, rows), invitationItem);
}

const invitationItem = (row: Invitation & { at: Date }) => ({
  id: row.id,
  url: row.url,
  maxUses: row.max_uses,
  uses: row.uses,
  expiresAt: row.expires_at.toISOString(),
  joined: row.joined.map(person),
  createdAt: row.at.toISOString(),
});

// One usable invitation of the member's.
export async function oneInvitation(viewer: string, id: string) {
  const listed: Invitation[] = await invitationList(viewer);
  const found = listed.find((invitation) => invitation.id === id);
  if (!found) throw new AppError("Invitation not found.", 404);
  return invitationItem({ ...found, at: found.created_at });
}

const titleFormat = /^(movie|tv):[1-9][0-9]*$/;
// A title ID that names a movie or show, which may never have been stored.
export function titleId(id: string) {
  if (!titleFormat.test(id)) throw new AppError("Title not found.", 404);
  return id;
}

// The member's own Recommend and top 10 place for a title, beside their
// status, as its page shows them.
async function titleState(viewer: string, id: string) {
  return (
    await db.query<{ recommended: boolean; rank: number | null }>(
      `SELECT EXISTS (SELECT 1 FROM feed_item WHERE owner_id=$1 AND title_id=$2
          AND item_type='recommended' AND active) AS recommended,
        (SELECT rank FROM top_ten WHERE owner_id=$1 AND title_id=$2) AS rank`,
      [viewer, id],
    )
  ).rows[0];
}

// A title with the member's own status, Recommend, and top 10 place.
export async function titleWithViewer(viewer: string, id: string) {
  const [stored, status, state] = await settleAll([
    getTitle(id),
    watchStatus(viewer, id),
    titleState(viewer, id),
  ]);
  return {
    ...title(stored),
    viewer: {
      status: status.status,
      finishedOn: status.finished_on,
      recommended: state.recommended,
      topTenRank: state.rank,
    },
  };
}

// The member's email address and notification and streaming service
// settings, as the app's Settings shows them.
export async function memberSettings(viewer: string) {
  const [email, activity, push, services] = await settleAll([
    db.query<{ email: string }>('SELECT email FROM "user" WHERE id=$1', [
      viewer,
    ]),
    activityEmail(viewer),
    pushSettings(viewer),
    serviceSettings(viewer),
  ]);
  return {
    email: email.rows[0].email,
    activityEmail: activity,
    pushNotifications: push,
    streamingServices: streamingServices.filter((service) =>
      services.serviceIds.includes(service.id),
    ),
    countFreeServices: services.countFreeServices,
  };
}

// Stored titles by ID.
async function titlesById(ids: string[]) {
  const { rows } = await db.query<TitleRow>(
    "SELECT id,name,kind,release_date FROM title WHERE id=ANY($1::text[])",
    [ids],
  );
  return new Map(rows.map((row) => [row.id, title(row)]));
}

// The mentioned-in cards on a title's page: the text elsewhere that
// mentions it with # and that the member can read.
export async function titleMentions(viewer: string, id: string, page: Page) {
  const cards = await mentionCards(viewer, titleId(id));
  const titles = await titlesById(cards.flatMap((card) => card.titleId ?? []));
  const rows = cards.map((card) => ({
    ...card,
    at: new Date(card.mentionedAt),
    key: card.id,
  }));
  return pageOf(page, pagedItems(page, rows), (card) => ({
    id: card.id,
    type: card.itemType,
    entryId: card.entryId,
    author: person({
      user_id: card.authorId,
      username: card.username,
      display_name: card.displayName,
    }),
    title: card.titleId ? (titles.get(card.titleId) ?? null) : null,
    excerpt: card.excerpt,
    spoiler: card.spoiler,
    createdAt: card.mentionedAt,
  }));
}
