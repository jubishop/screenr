import type { Comment, FeedItem, Mention, ViewerReview } from "../shared";

// How bodies show their friend and title mentions
// (docs/title-feed.md#mentions). A stored body holds each mentioned friend's
// display name or title's name as of its save, at the offsets its mention
// rows give; a read puts their current name there.

// A stored mention as a read finds it: its place in the stored body, the
// friend, with whether the reader has blocked them or been blocked by them,
// or the title.
export type MentionRef = {
  start: number;
  length: number;
  userId: string | null;
  username: string | null;
  displayName: string | null;
  titleId?: string | null;
  titleName?: string | null;
  hidden: boolean;
};

// The stored mentions of each mention row `mn` that `where` selects, in
// order, as a JSON array of MentionRef. `hidden` is the condition, on
// mn.member_id, that the reader can't follow that friend.
export const mentionRefs = (where: string, hidden: string) =>
  `(SELECT coalesce(jsonb_agg(jsonb_build_object('start',mn.start,'length',mn.length,
      'userId',mn.member_id,'username',mp.username,'displayName',mp.display_name,
      'titleId',mn.title_id,'titleName',mt.name,
      'hidden',mn.member_id IS NOT NULL AND ${hidden}) ORDER BY mn.start),'[]')
    FROM mention mn LEFT JOIN profile mp ON mp.user_id=mn.member_id
    LEFT JOIN title mt ON mt.id=mn.title_id WHERE ${where})`;

// `body` as its reader sees it: each mention of a friend the reader can
// follow shows the friend's current display name, and each title mention
// the title's name, with its place in the result. A blocked friend's keeps
// the stored name as plain text.
export function renderMentions(
  body: string,
  refs: MentionRef[],
): { body: string; mentions: Mention[] } {
  let text = "";
  let at = 0;
  const mentions: Mention[] = [];
  for (const ref of refs) {
    const end = ref.start + ref.length;
    if (ref.start < at || end > body.length) continue;
    text += body.slice(at, ref.start);
    if (ref.titleId != null && ref.titleName) {
      mentions.push({
        type: "title",
        start: text.length,
        length: ref.titleName.length,
        titleId: ref.titleId,
      });
      text += ref.titleName;
    } else if (
      ref.hidden ||
      ref.userId === null ||
      ref.username === null ||
      !ref.displayName
    )
      text += body.slice(ref.start, end);
    else {
      mentions.push({
        type: "member",
        start: text.length,
        length: ref.displayName.length,
        userId: ref.userId,
        username: ref.username,
      });
      text += ref.displayName;
    }
    at = end;
  }
  return { body: text + body.slice(at), mentions };
}

// A row whose `body` came with its MentionRef list in `mentions`.
type Stored = { body: string | null; mentions: unknown };
function render<Row extends Stored>(row: Row) {
  const refs = (row.mentions ?? []) as MentionRef[];
  if (row.body === null) return { ...row, mentions: [] };
  return { ...row, ...renderMentions(row.body, refs) };
}

// The reader's own review of a title, as viewerReview in feed.ts reads it,
// with its mentions shown.
export const renderReview = (review: ViewerReview | null) =>
  review && (render(review) as ViewerReview);

// A feed entry from the feed's query, its card, replies, and the reader's own
// review with their mentions shown.
export function renderItem<Item extends FeedItem>(item: Item): Item {
  return {
    ...render(item),
    combined: item.combined.map(render),
    comments: item.comments.map((comment: Comment) => render(comment)),
    viewer_review: renderReview(item.viewer_review),
  };
}
