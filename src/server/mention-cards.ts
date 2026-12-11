import { db, settleAll } from "./db";
import { access, entryOf, feedEntries, spoilerCovered } from "./feed";
import { mentionRefs, renderMentions, type MentionRef } from "./mention-text";
import { excerpt } from "./notifications";
import type { MentionCard } from "../shared";

// The mentioned-in cards on a title's page (docs/title-feed.md#mentioned-in-cards):
// one for each title comment, post, review, or reply elsewhere that mentions
// the title with #, which the reader can read where it lives.

type CardRow = {
  id: string;
  item_type: MentionCard["itemType"];
  entry_id: string;
  title_id: string | null;
  title_name: string | null;
  author_id: string;
  username: string;
  display_name: string;
  photo: string | null;
  body: string;
  mentions: MentionRef[];
  spoiler: boolean;
  mentioned_at: Date;
  // Whether the reply's entry can hold a card that a spoiler-flagged review
  // in it covers (docs/title-feed.md#combined-title-actions).
  carded: boolean;
};

// The mentions the reader ($1) sees in the item whose mention rows meet
// `where`, with those of people hidden from them marked.
const shownMentions = (where: string) =>
  mentionRefs(where, "mn.member_id=ANY(h.users)");

// The cards the reader sees on title `titleId`'s page, newest first. A title
// comment, post, or review shows while it is live and its owner is the reader
// or their friend, as entries do. A reply shows while it is live, the reader
// can read its entry, and its author is the reader or their friend who takes
// part in it, as the entry's discussion shows them. An item the reader
// reported, or a reply on an entry they reported, shows none, and nor does an
// item about the title itself, which its page already shows.
export async function mentionCards(
  viewer: string,
  titleId: string,
): Promise<MentionCard[]> {
  const { rows } = await db.query<CardRow>(
    `WITH ${access}, mentioning AS (
      SELECT entry_id,comment_id,min(mentioned_at) AS mentioned_at FROM mention
      WHERE title_id=$2 GROUP BY entry_id,comment_id
    ), cards AS (
      SELECT x.entry_id::text AS id,e.item_type,x.entry_id::text AS entry_id,e.title_id,
        e.owner_id AS author_id,e.body,e.spoiler,x.mentioned_at,false AS carded,
        ${shownMentions("mn.entry_id=x.entry_id")} AS mentions
      FROM mentioning x JOIN LATERAL (
        SELECT owner_id,title_id,'comment' AS item_type,body,spoiler FROM title_comment
          WHERE id=x.entry_id AND removed_at IS NULL
        UNION ALL SELECT owner_id,NULL,'post',body,spoiler FROM discussion_post
          WHERE id=x.entry_id AND removed_at IS NULL
        UNION ALL SELECT owner_id,title_id,'review',body,spoiler FROM review
          WHERE id=x.entry_id AND active AND body IS NOT NULL
      ) e ON true
      JOIN audience a ON a.owner_id=e.owner_id CROSS JOIN hidden h
      WHERE e.title_id IS DISTINCT FROM $2 AND NOT x.entry_id=ANY(h.entries)
      UNION ALL
      SELECT cm.id::text,'reply',e.id::text,e.title_id,cm.author_id,cm.body,
        cm.spoiler OR e.spoiler,x.mentioned_at,
        e.item_type IN ('progress','recommended','want_to_watch','top_ten'),
        ${shownMentions("mn.comment_id=cm.id")}
      FROM mentioning x JOIN comment cm ON cm.id=x.comment_id AND cm.removed_at IS NULL
      JOIN LATERAL (SELECT * FROM ${feedEntries} e WHERE e.id=${entryOf("cm")} LIMIT 1) e ON true
      JOIN audience a ON a.owner_id=e.owner_id CROSS JOIN hidden h
      WHERE e.title_id IS DISTINCT FROM $2
        AND EXISTS (SELECT 1 FROM audience w WHERE w.owner_id=cm.author_id)
        AND cm.author_id=ANY(a.readers) AND NOT cm.author_id=ANY(h.users)
        AND NOT cm.id=ANY(h.replies) AND NOT e.id=ANY(h.entries)
    )
    SELECT c.*,t.name AS title_name,p.username,p.display_name,screenr_photo(p.user_id) AS photo
    FROM cards c JOIN profile p ON p.user_id=c.author_id LEFT JOIN title t ON t.id=c.title_id
    ORDER BY c.mentioned_at DESC,c.id`,
    [viewer, titleId],
  );
  return settleAll(
    rows.map(async (row): Promise<MentionCard> => ({
      id: row.id,
      itemType: row.item_type,
      entryId: row.entry_id,
      titleId: row.title_id,
      titleName: row.title_name,
      authorId: row.author_id,
      username: row.username,
      displayName: row.display_name,
      photo: row.photo,
      excerpt: excerpt(renderMentions(row.body, row.mentions).body),
      spoiler:
        row.spoiler ||
        (row.carded && (await spoilerCovered(viewer, row.entry_id))),
      mentionedAt: row.mentioned_at.toISOString(),
    })),
  );
}
