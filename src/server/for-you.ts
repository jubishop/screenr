import { titleObject } from "./catalog";
import { db } from "./db";
import { viewerReview, viewerStatus } from "./feed";
import { renderReview } from "./mention-text";
import { setupPrompt } from "./recommendations";
import type {
  PastRecommendation,
  Title,
  WaitingRecommendation,
} from "../shared";

// The viewer's own choices for title t, which each card shows and changes.
const viewerChoices = `'viewerStatus',${viewerStatus("t.id")},
          'viewerRecommended',EXISTS (SELECT 1 FROM feed_item own WHERE own.owner_id=$1
            AND own.title_id=t.id AND own.item_type='recommended' AND own.active),
          'viewerTopTenRank',(SELECT own.rank FROM top_ten own
            WHERE own.owner_id=$1 AND own.title_id=t.id),
          'viewerReview',${viewerReview("t.id", "screenr_blocked($1,mn.member_id)")}`;
const withReview = <Item extends Pick<PastRecommendation, "viewerReview">>(
  item: Item,
) => ({ ...item, viewerReview: renderReview(item.viewerReview) });

// Find a title's For you tab (docs/for-you.md): the titles that the viewer's
// own AI agent recommends to them. Every waiting one is listed, oldest first,
// with nothing left out for the viewer's status, since only their Dismiss or
// the agent's withdrawal ends one; recommendations.ts keeps at most 50. Along
// with them come how many are past, the newest `past` of those, the last
// ended first, and the prompt that sets an agent up. Each waiting one brings
// its title's last stored trailer, current or not, since the list never waits
// for one: the details that lists refresh daily bring the next.
export async function forYou(viewer: string, past = 0) {
  const { rows } = await db.query<{
    waiting: (Omit<WaitingRecommendation, "title"> & { title: Title })[];
    pastCount: number;
    past: PastRecommendation[];
  }>(
    `WITH mine AS (
      SELECT * FROM recommendation WHERE user_id=$1
    ), ended AS (
      SELECT * FROM mine WHERE state<>'waiting' ORDER BY ended_at DESC,id DESC LIMIT $2
    )
    SELECT (SELECT count(*)::int FROM mine WHERE state<>'waiting') AS "pastCount",
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id::text,
          'title',jsonb_build_object(${titleObject("t")}),
          'reason',r.reason,'note',r.note,'createdAt',r.created_at,
          'isNew',NOT EXISTS (SELECT 1 FROM recommendations_opened o
            WHERE o.user_id=$1 AND o.opened_at>=r.created_at),
          'viewerFinishedOn',(SELECT own.finished_on FROM watch_progress own
            WHERE own.owner_id=$1 AND own.title_id=t.id AND own.active),
          'trailer',(SELECT trailer FROM title_trailer WHERE title_id=t.id),
          ${viewerChoices}
        ) ORDER BY r.created_at,r.id)
        FROM mine r JOIN title t ON t.id=r.title_id WHERE r.state='waiting'),'[]') AS waiting,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id::text,
          'title',jsonb_build_object(${titleObject("t")}),
          'reason',r.reason,'note',r.note,'state',r.state,'endedAt',r.ended_at,
          ${viewerChoices}
        ) ORDER BY r.ended_at DESC,r.id DESC)
        FROM ended r JOIN title t ON t.id=r.title_id),'[]') AS past`,
    [viewer, past],
  );
  const [{ waiting, pastCount, past: ended }] = rows;
  return {
    waiting: waiting.map(withReview),
    pastCount,
    past: ended.map(withReview),
    setupPrompt: setupPrompt(new URL(process.env.BETTER_AUTH_URL!).origin),
  };
}
