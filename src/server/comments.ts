import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { AppError, isBigintId, isUuid, text, transaction } from "./db";
import {
  belongsTo,
  entryColumn,
  entryKinds,
  feedEntries,
  itemQuery,
} from "./feed";
import { notifyFriendActivity } from "./friend-activity";
import {
  mentionedText,
  notifyMentions,
  saveMentions,
  trackMentionBadges,
} from "./mentions";
import { queueBadgePush } from "./push";

// A reply to the entry `conversationId`. `mentions` places the friends it
// mentions in `body` (docs/title-feed.md#mentions).
export async function addComment(
  viewer: string,
  conversationId: string,
  body: unknown,
  spoiler: unknown,
  replyTo?: unknown,
  mentions?: unknown,
) {
  text(body, "Reply", 2000);
  if (typeof spoiler !== "boolean") throw new AppError("Invalid spoiler flag.");
  if (
    replyTo != null &&
    (typeof replyTo !== "string" || !/^\d+$/.test(replyTo))
  )
    throw new AppError("Invalid reply target.");
  if (!isUuid(conversationId))
    throw new AppError("Conversation not found.", 404);
  return transaction(async (client) => {
    const conversation = (
      await client.query(itemQuery("c.id=$2::uuid"), [viewer, conversationId])
    ).rows[0];
    if (!conversation) throw new AppError("Conversation not found.", 404);
    let parent:
      { id: string; root_id: string | null; author_id: string } | undefined;
    if (replyTo) {
      parent = isBigintId(replyTo)
        ? (
            await client.query(
              `SELECT id::text,root_id::text,author_id FROM comment
        WHERE id=$1::bigint AND ${belongsTo("comment", "$2::uuid")} AND removed_at IS NULL
        AND screenr_can_read(author_id,$3) AND NOT screenr_blocked($4,author_id)`,
              [replyTo, conversation.id, conversation.owner_id, viewer],
            )
          ).rows[0]
        : undefined;
      if (!parent) throw new AppError("Reply target not found.", 404);
    }
    const saved = await mentionedText(
      client,
      viewer,
      conversation.owner_id,
      body,
      mentions,
      "Reply",
    );
    // A reply to any entry in a card goes to the entry that holds it. It
    // repeats its entry's conversation, as the foreign key to its entry
    // requires. Posts have none.
    const result = await client.query(
      `INSERT INTO comment(${entryColumn(conversation.item_type)},author_id,body,spoiler,root_id,addressed_id,conversation_id)
      VALUES($1,$2,$3,$4,$5,$6,(SELECT conversation_id FROM ${feedEntries} c WHERE c.id=$1::uuid))
      RETURNING id::text`,
      [
        conversation.id,
        viewer,
        saved.body,
        spoiler,
        parent ? (parent.root_id ?? parent.id) : null,
        parent?.author_id ?? null,
      ],
    );
    const id = result.rows[0].id as string;
    // The insert's trigger has notified the entry's owner and the addressed
    // commenter, so a mention adds nothing for them.
    await saveMentions(client, "comment_id", id, saved.mentions);
    await notifyMentions(client, viewer, "comment_id", id, saved.mentions);
    return id;
  });
}

// Replies have bigint IDs, and standalone entries have uuid IDs.
export async function removeComment(viewer: string, id: string) {
  const reply = isBigintId(id);
  if (!reply && !isUuid(id)) throw new AppError("Comment not found.", 404);
  await transaction(async (client) => {
    // A removed entry keeps its replies and their notifications.
    const unread = reply ? await unreadRecipients(client, id) : [];
    // A removed entry's mention notifications leave their badges.
    const queueBadges = reply
      ? async () => {}
      : await trackMentionBadges(client, id);
    const result = reply
      ? await client.query(
          `UPDATE comment cm SET removed_at=coalesce(removed_at,now()),body='[removed]'
      FROM ${feedEntries} c WHERE cm.id=$1::bigint AND ${belongsTo("cm", "c.id")}
      AND (cm.author_id=$2 OR c.owner_id=$2)
      AND screenr_can_read(cm.author_id,c.owner_id) AND NOT screenr_blocked($2,cm.author_id)`,
          [id, viewer],
        )
      : // Authors delete their own entries with text, such as title comments
        // and posts, keeping the replies.
        await eraseEntry(client, id, viewer);
    if (!result.rowCount) throw new AppError("Comment not found.", 404);
    for (const { recipient_id } of unread)
      await queueBadgePush(recipient_id, client);
    await queueBadges();
  });
}

// Erases entry `id`, whose text its author wrote, as its removal does,
// keeping its replies (docs/data-and-access.md#comment-removal), or only if
// `owner` wrote it. Its row count says whether it erased one.
export async function eraseEntry(
  client: Pick<PoolClient, "query">,
  id: string,
  owner: string | null = null,
) {
  const updates = entryKinds
    .filter((kind) => kind.erase)
    .map(
      ({ table, erase }) => `UPDATE ${table} SET ${erase}
      WHERE id=$1::uuid AND ($2::text IS NULL OR owner_id=$2) RETURNING id`,
    );
  return client.query(
    `WITH ${updates.map((update, index) => `erased${index} AS (${update})`).join(",")}
    ${updates.map((_, index) => `SELECT id FROM erased${index}`).join(" UNION ALL ")}`,
    [id, owner],
  );
}

// Erases reply `id` as the owner's removal of a reported reply does
// (docs/data-and-access.md#content-reports), keeping a "Comment removed"
// placeholder for any replies beneath it.
export async function eraseReply(client: PoolClient, id: string) {
  const unread = await unreadRecipients(client, id);
  await client.query(
    "UPDATE comment SET removed_at=coalesce(removed_at,now()),body='[removed]' WHERE id=$1::bigint",
    [id],
  );
  for (const { recipient_id } of unread)
    await queueBadgePush(recipient_id, client);
}

// Removing a reply hides its notifications, its comment, reply, and mention
// ones, lowering the count of each member who has one unread. One already hidden by a block or lost access sends an
// update with the same count: telling it apart takes the visibility view,
// whose joins PostgreSQL can plan as whole-table reads here
// (tests/app/id-lookups.test.ts).
async function unreadRecipients(client: PoolClient, id: string) {
  return (
    await client.query<{ recipient_id: string }>(
      `SELECT n.recipient_id FROM notification n JOIN comment cm ON cm.id=n.comment_id
      WHERE n.comment_id=$1::bigint AND n.read_at IS NULL AND cm.removed_at IS NULL`,
      [id],
    )
  ).rows;
}

// A discussion post without a title, for the author and their friends.
export async function createDiscussionPost(
  viewer: string,
  body: unknown,
  spoiler: unknown,
  mentions?: unknown,
) {
  text(body, "Post", 2000);
  if (typeof spoiler !== "boolean") throw new AppError("Invalid spoiler flag.");
  const id = randomUUID();
  await transaction(async (client) => {
    const saved = await mentionedText(
      client,
      viewer,
      viewer,
      body,
      mentions,
      "Post",
    );
    await client.query(
      "INSERT INTO discussion_post(id,owner_id,body,spoiler) VALUES($1,$2,$3,$4)",
      [id, viewer, saved.body, spoiler],
    );
    await mentioned(client, viewer, "discussion_post_id", id, saved.mentions);
  });
  return id;
}

// Stores and notifies the mentions of the viewer's new entry `id`, then
// notifies the friends who follow their activity. A follower it mentions
// gets only the mention notification.
async function mentioned(
  client: PoolClient,
  viewer: string,
  column: "discussion_post_id" | "title_comment_id",
  id: string,
  mentions: Awaited<ReturnType<typeof mentionedText>>["mentions"],
) {
  await saveMentions(client, column, id, mentions);
  await notifyMentions(client, viewer, column, id, mentions);
  await notifyFriendActivity(client, viewer, id);
}

// Season and episode numbers from the TV composer's TMDB pickers. Either may
// be absent; an episode needs its season.
function label(value: unknown, name: string) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 1e5)
    throw new AppError(`Invalid ${name}.`);
  return Number(value);
}

export async function createTitleComment(
  viewer: string,
  titleId: string,
  body: unknown,
  spoiler: unknown,
  seasonNumber?: unknown,
  episodeNumber?: unknown,
  mentions?: unknown,
) {
  text(body, "Comment", 2000);
  if (typeof spoiler !== "boolean") throw new AppError("Invalid spoiler flag.");
  const season = label(seasonNumber, "season");
  const episode = label(episodeNumber, "episode");
  if (episode !== null && season === null)
    throw new AppError("Choose a season for the episode.");
  return transaction(async (client) => {
    const title = (
      await client.query("SELECT kind FROM title WHERE id=$1", [titleId])
    ).rows[0];
    if (!title) throw new AppError("Title not found.", 404);
    if (season !== null && title.kind !== "tv")
      throw new AppError("Season and episode labels are only for TV shows.");
    const saved = await mentionedText(
      client,
      viewer,
      viewer,
      body,
      mentions,
      "Comment",
    );
    // The conversation row anchors entries and old links; add it when absent.
    await client.query(
      `INSERT INTO conversation(id,owner_id,title_id) VALUES($1,$2,$3)
       ON CONFLICT(owner_id,title_id) DO NOTHING`,
      [randomUUID(), viewer, titleId],
    );
    const id = randomUUID();
    await client.query(
      `INSERT INTO title_comment(id,conversation_id,owner_id,title_id,body,spoiler,season_number,episode_number)
       SELECT $1,id,owner_id,title_id,$4,$5,$6,$7 FROM conversation WHERE owner_id=$2 AND title_id=$3`,
      [id, viewer, titleId, saved.body, spoiler, season, episode],
    );
    await mentioned(client, viewer, "title_comment_id", id, saved.mentions);
    return id;
  });
}
