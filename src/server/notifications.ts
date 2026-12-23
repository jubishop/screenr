import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { AppError, db, isBigintId, transaction } from "./db";
import {
  cardCovers,
  cardEntries,
  entryOf,
  feedEntries,
  spoilerCovered,
  type CardEntry,
} from "./feed";
import { mentionRefs, renderMentions, type MentionRef } from "./mention-text";
import { queueBadgePush, trackRelationshipBadges, unreadCount } from "./push";
import { entryPath, memberPath } from "../member-routes";
import { actionsPhrase } from "../shared";

export type NotificationRow = {
  id: string;
  kind:
    | "friend_request"
    | "friend_accepted"
    | "comment"
    | "reply"
    | "friend_activity"
    | "mention"
    | "recommendation"
    | "pick";
  // Who it is from. New recommendations come from the member's own agent, so
  // theirs is the member.
  actor_id: string;
  display_name: string;
  username: string;
  photo: string | null;
  title_id: string | null;
  title_name: string | null;
  item_id: string | null;
  comment_id: string | null;
  // The kind of entry a mention without a comment is in.
  entry_type: string | null;
  // How many of its recommendations still wait, for new recommendations.
  recommended: number;
  created_at: string;
  read_at: string | null;
};

// The bell's columns of bell_notification, which present reads.
export const notificationColumns = `id::text,kind,actor_id,display_name,username,
  screenr_photo(actor_id) AS photo,title_id,title_name,
  item_id::text,comment_id::text,entry_type,recommended,created_at,read_at`;

// Where a friend mentioned the recipient, such as "mentioned you in a reply
// about Harbor Lights" or "mentioned you in a post"
// (docs/title-feed.md#mentions).
function mentionPlace(row: NotificationRow) {
  const about = row.title_name ? ` about ${row.title_name}` : "";
  if (row.comment_id) return `mentioned you in a reply${about}`;
  if (row.entry_type === "review")
    return `mentioned you in a review${row.title_name ? ` of ${row.title_name}` : ""}`;
  if (row.entry_type === "post") return "mentioned you in a post";
  return `mentioned you in a comment${about}`;
}

// What a friend did in a friend activity notification, from the current
// entries of its card (`card`), with the title they did it to, such as
// "finished and reviewed Harbor Lights", "commented on Harbor Lights", or
// "posted" (docs/notifications.md#friend-activity-notifications--2026-11-09).
function activity(card: CardEntry[], title: string | null) {
  const [entry] = card;
  const phrase = !entry
    ? "shared something new"
    : entry.item_type === "comment"
      ? "commented on"
      : entry.item_type === "post"
        ? "posted"
        : actionsPhrase(card, title);
  if (
    !title ||
    entry?.item_type === "post" ||
    card.some((item) => item.item_type === "top_ten")
  )
    return phrase;
  return `${phrase}${phrase.endsWith("is caught up") ? " on" : ""} ${title}`;
}

// What a friend did in a pick's notification, such as "saved Harbor Lights to
// watch with you" (docs/notifications.md#our-picks).
const picked = (row: NotificationRow) =>
  `saved ${row.title_name} to watch with you`;

// A notification as the bell shows it. A friend activity notification needs
// its card's entries (`card`) for its sentence.
function present(row: NotificationRow, card: CardEntry[] = []) {
  const action =
    row.kind === "friend_request"
      ? "sent you a friend request"
      : row.kind === "friend_accepted"
        ? "became your friend"
        : row.kind === "reply"
          ? "replied to your comment"
          : "commented on your post";
  // New recommendations name the member's agent in place of the member it
  // acts for. iPhone builds need the name and ID of every notification's
  // sender, and one without the kind shows its message
  // (docs/notifications.md#new-recommendations).
  const agent = row.kind === "recommendation";
  return {
    id: row.id,
    kind: row.kind,
    actor: agent ? "Your agent" : row.display_name,
    actorId: row.actor_id,
    actorPhoto: agent ? null : row.photo,
    message: agent
      ? `Your agent recommended ${row.recommended === 1 ? row.title_name : `${row.recommended} titles`}.`
      : row.kind === "friend_activity"
        ? `${row.display_name} ${activity(card, row.title_name)}.`
        : row.kind === "mention"
          ? `${row.display_name} ${mentionPlace(row)}.`
          : row.kind === "pick"
            ? `${row.display_name} ${picked(row)}.`
            : `${row.display_name} ${action}${row.title_name ? ` about ${row.title_name}` : ""}.`,
    // Comments and mentions open their reply or entry in the entry's feed,
    // and friend activity its entry or card; new recommendations open the
    // For you tab, a pick its title page, and friendships the person's
    // profile.
    href: agent
      ? memberPath({ kind: "search", tab: "for-you" })
      : row.kind === "pick"
        ? memberPath({ kind: "title", id: row.title_id! })
        : row.item_id
          ? entryPath(
              { id: row.item_id, title_id: row.title_id },
              row.comment_id ?? undefined,
            )
          : memberPath({ kind: "profile", username: row.username }),
    createdAt: row.created_at,
    read: row.read_at !== null,
  };
}

// The rows as the bell shows them, with the current card of each friend
// activity notification's entry.
export async function presentAll(
  rows: NotificationRow[],
  client: Pick<PoolClient, "query"> = db,
) {
  const entries = rows
    .filter((row) => row.kind === "friend_activity")
    .map((row) => row.item_id!);
  const cards = entries.length
    ? await cardEntries(entries, client)
    : new Map<string, CardEntry[]>();
  return rows.map((row) =>
    present(row, row.item_id ? cards.get(row.item_id) : undefined),
  );
}

function identifier(value: unknown): string {
  if (!isBigintId(value)) throw new AppError("Invalid notification.");
  return value;
}

// The visible notifications among the viewer's ($1), each row selecting
// `select` from bell_notification as v, after `filter` narrows the
// viewer's notifications, n, by their own columns. Each notification's
// visibility is checked on its own: the subquery's LIMIT keeps PostgreSQL
// from flattening the check into joins over the viewer's whole history, so
// a read that orders by n.id and stops early, after a page or the newest
// notification, reads only the rows it needs through notification_recipient
// (docs/notifications.md#bounded-reads, issue #375). The unread count,
// `unreadCount`, checks unread notifications the same way.
const visible = (select: string, filter = "") =>
  `notification n CROSS JOIN LATERAL (
    SELECT ${select} FROM bell_notification
    WHERE bell_notification.id=n.id LIMIT 1) v
  WHERE n.recipient_id=$1 ${filter}`;

export async function unreadNotifications(viewer: string) {
  return (
    await db.query<{ count: number }>(`SELECT ${unreadCount("$1")} AS count`, [
      viewer,
    ])
  ).rows[0].count;
}

export async function notifications(
  viewer: string,
  before?: string | null,
  unread = false,
  through?: string | null,
) {
  const cursor = before ? identifier(before) : null;
  // Older pages retain the latest displayed page's bulk-read boundary. A bare
  // pagination cursor also must not include newer, undisplayed arrivals.
  const boundary = through ? identifier(through) : cursor;
  // The page and current unread count come from the same database snapshot.
  const result = (
    await db.query<{
      items: NotificationRow[];
      through: string | null;
      unread: number;
    }>(
      `SELECT coalesce($3::bigint,
         (SELECT n.id FROM ${visible("1")} ORDER BY n.id DESC LIMIT 1))::text AS through,
       ${unreadCount("$1")} AS unread,
       coalesce((SELECT jsonb_agg(page ORDER BY id::bigint DESC) FROM (
         SELECT v.* FROM ${visible(
           notificationColumns,
           `AND ($2::bigint IS NULL OR n.id<$2) AND ($3::bigint IS NULL OR n.id<=$3)
           ${unread ? "AND n.read_at IS NULL" : ""}`,
         )}
         ORDER BY n.id DESC LIMIT 31
       ) page),'[]') AS items`,
      [viewer, cursor, boundary],
    )
  ).rows[0];
  const hasMore = result.items.length > 30;
  const items = await presentAll(result.items.slice(0, 30));
  return {
    items,
    through: result.through,
    unread: result.unread,
    next: hasMore ? items.at(-1)!.id : null,
  };
}
export type NotificationPage = Awaited<ReturnType<typeof notifications>>;

export async function readNotification(viewer: string, id: unknown) {
  const notificationId = identifier(id);
  return transaction(async (client) => {
    const row = (
      await client.query<NotificationRow>(
        `SELECT ${notificationColumns} FROM bell_notification WHERE recipient_id=$1 AND id=$2`,
        [viewer, notificationId],
      )
    ).rows[0];
    if (!row) throw new AppError("Notification is no longer available.", 404);
    await client.query(
      "UPDATE notification SET read_at=coalesce(read_at,now()),email_pending=false WHERE id=$1",
      [notificationId],
    );
    // Selecting a notification read earlier leaves the badge as it is.
    if (row.read_at === null) await queueBadgePush(viewer, client);
    return { href: present(row).href };
  });
}

// The push alert's excerpt, which mentioned-in cards share, is one line of
// at most this many characters.
const excerptLength = 160;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// Runs of whitespace become one space. Longer text ends at a word with an
// ellipsis, and a cut never splits a character.
export function excerpt(body: string) {
  const parts = Array.from(
    graphemes.segment(body.replace(/\s+/g, " ").trim()),
    ({ segment }) => segment,
  );
  if (parts.length <= excerptLength) return parts.join("");
  let end = excerptLength - 1;
  const space = parts.lastIndexOf(" ", end);
  if (parts[end] !== " " && space > end / 2) end = space;
  return `${parts.slice(0, end).join("").trimEnd()}…`;
}

// One notification for the iPhone Notification Service Extension
// (docs/data-and-access.md#single-notification-read). It is the bell's item
// under the same visibility rules, with the comment's excerpt and what a reply
// needs. A spoiler flag on the comment or on its entry omits the excerpt. A
// friend's activity adds what they did, and the excerpt of their title
// comment or post; a mention, where it is, and the excerpt of the text that
// mentions the viewer. An excerpt shows mentions as the viewer's feeds do.
// Every notification the viewer cannot see, for any reason, gets the same
// answer. Reading it marks nothing read.
export async function notification(viewer: string, id: unknown) {
  const notificationId = identifier(id);
  const row = (
    await db.query<{
      content:
        | (NotificationRow & {
            body: string | null;
            spoiler: boolean | null;
            carded: boolean;
            mentions: MentionRef[];
          })
        | null;
    }>(
      `SELECT to_jsonb(content) AS content FROM (
         SELECT n.*,coalesce(cm.body,me.body) AS body,
           cm.spoiler OR coalesce(e.spoiler,me.spoiler,false) AS spoiler,
           coalesce(${cardCovers("e")},false) AS carded,
           CASE WHEN cm.id IS NOT NULL THEN ${mentionRefs("mn.comment_id=cm.id", "screenr_blocked($1,mn.member_id)")}
             WHEN me.body IS NOT NULL THEN ${mentionRefs("mn.entry_id=n.item_id::uuid", "screenr_blocked($1,mn.member_id)")}
             ELSE '[]' END AS mentions
         FROM (SELECT ${notificationColumns} FROM bell_notification
           WHERE recipient_id=$1 AND id=$2) n
         LEFT JOIN comment cm ON cm.id=n.comment_id::bigint
         -- The reply's entry.
         LEFT JOIN LATERAL (
           SELECT e.item_type,e.spoiler FROM ${feedEntries} e WHERE e.id=${entryOf("cm")} LIMIT 1
         ) e ON true
         -- The title comment, post, or review that mentions the viewer.
         LEFT JOIN LATERAL (
           SELECT me.body,me.spoiler FROM ${feedEntries} me WHERE me.id=n.item_id::uuid LIMIT 1
         ) me ON n.kind='mention' AND n.comment_id IS NULL
       ) content`,
      [viewer, notificationId],
    )
  ).rows[0]?.content;
  if (!row) return { visible: false } as const;
  // A friend's activity names its card's actions. Its excerpt is its title
  // comment's or post's text, which no card holds, and a spoiler-flagged
  // review in its card covers it.
  const card =
    row.kind === "friend_activity"
      ? ((await cardEntries([row.item_id!])).get(row.item_id!) ?? [])
      : [];
  const written =
    row.kind === "friend_activity"
      ? card.find(
          (entry) =>
            entry.item_type === "comment" || entry.item_type === "post",
        )
      : undefined;
  const body = written
    ? renderMentions(
        written.body ?? "",
        await entryMentions(viewer, written.id),
      ).body
    : row.kind === "friend_activity" || row.body === null
      ? null
      : renderMentions(row.body, row.mentions).body;
  // A status or Recommend entry can hold a card, which a spoiler-flagged
  // review in it covers too (docs/title-feed.md#combined-title-actions).
  const spoiler =
    (row.spoiler ?? false) ||
    card.some((entry) => entry.spoiler) ||
    (row.carded && (await spoilerCovered(viewer, row.item_id!)));
  return {
    visible: true,
    notification: {
      ...present(row, card),
      title: row.title_name,
      excerpt: body === null || spoiler ? null : excerpt(body),
      spoiler,
      // What a friend did, such as "finished and reviewed Harbor Lights",
      // for their activity, where they mentioned the viewer, such as
      // "mentioned you in a reply about Harbor Lights", or that they saved a
      // pick, "saved Harbor Lights to watch with you"; null for other kinds.
      activity:
        row.kind === "friend_activity"
          ? activity(card, row.title_name)
          : row.kind === "mention"
            ? mentionPlace(row)
            : row.kind === "pick"
              ? picked(row)
              : null,
      // The entry, which groups its notifications and is the `conversation`
      // of a reply; the comment is its `replyTo`.
      thread: row.item_id,
      comment: row.comment_id,
    },
  } as const;
}

// The stored mentions of entry `id`'s text, marking those of people the
// viewer has blocked or been blocked by.
async function entryMentions(viewer: string, id: string) {
  return (
    await db.query<{ mentions: MentionRef[] }>(
      `SELECT ${mentionRefs("mn.entry_id=$2::uuid", "screenr_blocked($1,mn.member_id)")} AS mentions`,
      [viewer, id],
    )
  ).rows[0].mentions;
}

// The visible view lists a friend request only while it is pending, so a stale
// Decline cannot end the friendship that an earlier Accept created.
export async function respondToFriendRequest(
  viewer: string,
  id: unknown,
  action: unknown,
) {
  const notificationId = identifier(id);
  if (action !== "accept" && action !== "decline")
    throw new AppError("Unknown friend request action.");
  await transaction(async (client) => {
    const row = (
      await client.query<NotificationRow>(
        `SELECT ${notificationColumns} FROM bell_notification
         WHERE recipient_id=$1 AND id=$2 AND kind='friend_request'`,
        [viewer, notificationId],
      )
    ).rows[0];
    if (!row)
      throw new AppError("This friend request is no longer pending.", 404);
    // Answering hides the request, and accepting can restore comments and
    // replies (docs/notifications.md#badge-only-updates).
    const queueBadges = await trackRelationshipBadges(
      client,
      viewer,
      row.actor_id,
    );
    await client.query(
      "UPDATE notification SET read_at=coalesce(read_at,now()),email_pending=false WHERE id=$1",
      [notificationId],
    );
    const pair = `low_id=least($1,$2) AND high_id=greatest($1,$2)
      AND requested_by=$2 AND accepted_at IS NULL`;
    await client.query(
      action === "accept"
        ? `UPDATE friendship SET accepted_at=now() WHERE ${pair}`
        : `DELETE FROM friendship WHERE ${pair}`,
      [viewer, row.actor_id],
    );
    await queueBadges();
  });
}

export async function readAllNotifications(viewer: string, through: unknown) {
  const boundary = identifier(through);
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE notification SET read_at=now(),email_pending=false
       WHERE recipient_id=$1 AND id<=$2 AND read_at IS NULL
       AND id IN (SELECT id FROM bell_notification WHERE recipient_id=$1)`,
      [viewer, boundary],
    );
    if (rowCount) await queueBadgePush(viewer, client);
  });
}

export async function activityEmail(viewer: string) {
  return (
    await db.query<{ activity_email: boolean }>(
      "SELECT activity_email FROM profile WHERE user_id=$1",
      [viewer],
    )
  ).rows[0].activity_email;
}

// The activity email setting a request names, which a change checks before
// it saves anything.
export function activityEmailChoice(enabled: unknown) {
  if (typeof enabled !== "boolean")
    throw new AppError("Choose whether to receive activity emails.");
  return enabled;
}

export async function saveActivityEmail(viewer: string, enabled: unknown) {
  const choice = activityEmailChoice(enabled);
  await transaction((client) => writeActivityEmail(client, viewer, choice));
  return { activityEmail: choice };
}

// Saves the activity email setting in the caller's transaction.
export async function writeActivityEmail(
  client: PoolClient,
  viewer: string,
  enabled: boolean,
) {
  await client.query("UPDATE profile SET activity_email=$2 WHERE user_id=$1", [
    viewer,
    enabled,
  ]);
  if (!enabled) {
    await client.query(
      "UPDATE notification SET email_pending=false,email_job_id=NULL WHERE recipient_id=$1",
      [viewer],
    );
    // An email being sent now becomes stale: if its send fails, it is never
    // retried (docs/notifications.md#activity-email-sends-without-the-write-lock--2026-11-01).
    await client.query(
      "UPDATE email_job SET sent_at=now(),payload='',generation=generation+1 WHERE notification_recipient=$1 AND sent_at IS NULL",
      [viewer],
    );
  }
}

// The worker's periodic cleanup deletes a notification more than a year old
// once it is read or while its recipient can't see it. Unread ones the
// recipient can see stay until read
// (docs/notifications.md#notification-retention--2026-11-01). A hidden one
// stays unread, since Mark all as read skips it, so deleting the old ones
// bounds the hidden notifications `unreadCount` walks to a year's. Each old
// unread one's visibility is checked on its own, as `visible` does. One a
// suspension may hide stays, since lifting a suspension restores everything
// it hid (docs/data-and-access.md#member-suspension): one to or from a
// suspended member, or about a reply on their post, whose owner the view
// checks as it does. Any delete on notification, even of no rows, advances
// the change mark and so makes every remembered feed and profile screen
// rebuild, so it deletes only when a notification is due
// (docs/notifications.md#bounded-reads).
export async function pruneNotifications() {
  const old = "created_at < now()-interval '1 year'";
  const read = `read_at IS NOT NULL AND ${old}`;
  const hidden = `SELECT n.id FROM notification n LEFT JOIN LATERAL (
      SELECT 1 AS shown FROM bell_notification
      WHERE bell_notification.id=n.id LIMIT 1) v ON true
    WHERE n.read_at IS NULL AND n.${old} AND v.shown IS NULL
      AND NOT EXISTS (SELECT 1 FROM member_suspension s
        WHERE s.user_id IN (n.recipient_id,n.actor_id) OR EXISTS (
          SELECT 1 FROM comment cm
          LEFT JOIN conversation c ON c.id=cm.conversation_id
          LEFT JOIN discussion_post dp ON dp.id=cm.discussion_post_id
          WHERE cm.id=n.comment_id AND s.user_id IN (c.owner_id,dp.owner_id)))`;
  const { rows } = await db.query<{ due: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM notification WHERE ${read})
      OR EXISTS (${hidden}) AS due`,
  );
  if (rows[0].due)
    await db.query(
      `DELETE FROM notification WHERE ${read} OR id IN (${hidden})`,
    );
}

// Called only by the existing worker. Notifications themselves are the durable
// pending queue; each due window becomes one retryable job with fixed membership.
export async function queueNotificationEmails(client: PoolClient) {
  const recipient = (
    await client.query<{ recipient_id: string }>(
      `SELECT n.recipient_id FROM notification n JOIN profile p ON p.user_id=n.recipient_id
       WHERE n.email_pending AND p.activity_email
       GROUP BY n.recipient_id HAVING min(n.created_at)<=now()-interval '10 minutes'
       ORDER BY min(n.created_at) LIMIT 1`,
    )
  ).rows[0]?.recipient_id;
  if (!recipient) return;
  const id = randomUUID();
  await client.query(
    `INSERT INTO email_job(id,payload,expires_at,notification_recipient)
     VALUES($1,'',now()+interval '24 hours',$2)`,
    [id, recipient],
  );
  await client.query(
    "UPDATE notification SET email_pending=false,email_job_id=$2 WHERE recipient_id=$1 AND email_pending",
    [recipient, id],
  );
}

export async function notificationEmail(
  client: PoolClient,
  id: string,
  viewer: string,
) {
  const user = (
    await client.query<{ email: string }>(
      `SELECT u.email FROM profile p JOIN "user" u ON u.id=p.user_id
       WHERE p.user_id=$1 AND p.activity_email AND u."emailVerified"`,
      [viewer],
    )
  ).rows[0];
  if (!user) return null;
  const rows = (
    await client.query<NotificationRow>(
      `SELECT ${notificationColumns} FROM bell_notification
       WHERE recipient_id=$1 AND email_job_id=$2 AND read_at IS NULL ORDER BY bell_notification.id DESC`,
      [viewer, id],
    )
  ).rows;
  if (!rows.length) return null;
  const origin = new URL(process.env.BETTER_AUTH_URL!).origin;
  const entries = await presentAll(rows, client);
  return {
    to: user.email,
    subject: `${entries.length} unread ${entries.length === 1 ? "notification" : "notifications"} on Screenr`,
    text: `${entries.map((entry) => `${entry.message}\n${origin}${entry.href}`).join("\n\n")}\n\nManage activity emails: ${origin}/account`,
  };
}
