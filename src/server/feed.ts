import type { PoolClient } from "pg";
import { AppError, db, isUuid } from "./db";
import {
  cardOrder,
  type CombinedEntry,
  type Conversation,
  type FeedItem,
  type FriendActivity,
  type Thread,
} from "../shared";
import { entryPath, memberPath } from "../member-routes";
import { mentionRefs, renderItem } from "./mention-text";

type ItemType = Conversation["item_type"];

// Every entry's fields as feedEntries reads them, each with its value for a
// kind of entry that doesn't set it.
const entryFields = {
  id: "id",
  conversation_id: "conversation_id",
  owner_id: "owner_id",
  title_id: "title_id",
  item_type: "item_type",
  active: "active",
  created_at: "created_at",
  activity_at: "activity_at",
  // When an editable entry last changed, for the member API's date filters
  // (docs/member-api.md#pagination-and-dates), or null for one that can't
  // change. A Recommend, Want to watch, or top 10 entry changes only when it
  // turns on again or moves, which moves its activity.
  updated_at: "activity_at",
  body: "NULL::text",
  spoiler: "false",
  status: "NULL::text",
  finished_on: "NULL::text",
  rating: "NULL::smallint",
  edited: "false",
  season: "NULL::int",
  episode: "NULL::int",
  top_ten_rank: "NULL::smallint",
  added_at: "NULL::timestamptz",
};

type EntryKind = {
  // The table that stores it.
  table: string;
  // The column of a reply or reaction that names an entry of this kind.
  column: string;
  // Its item types, each with its rank from 0 to 3 to hold a card when it
  // combines into one, where the lowest holds it, or null when it never does.
  types: Partial<Record<ItemType, number | null>>;
  // How removal erases an entry whose text its author wrote, keeping its
  // replies; other entries are withdrawn instead.
  erase?: string;
  // Its fields where they differ from entryFields; a kind of one item type
  // names it.
  fields: Partial<Record<keyof typeof entryFields, string>>;
};

// How removal erases a standalone comment or post.
const removedText = "removed_at=coalesce(removed_at,now()),body='[removed]'";
// Every kind of feed entry. The server's queries read each kind's facts from
// here (issue #593), so a new kind adds one entry here beside its SQL
// migration and its own feature's code. The order is entryOf's, which the
// comment_entry index matches.
export const entryKinds: EntryKind[] = [
  {
    // Recommend, Want to watch, and the Earlier discussion of replies that
    // came before actions had their own entries.
    table: "feed_item",
    column: "feed_item_id",
    types: { recommended: 2, want_to_watch: 2, earlier: null },
    fields: {},
  },
  {
    // A deleted standalone comment keeps its replies without its text.
    table: "title_comment",
    column: "title_comment_id",
    types: { comment: null },
    erase: removedText,
    fields: {
      active: "removed_at IS NULL",
      activity_at: "created_at",
      updated_at: "NULL::timestamptz",
      body: "CASE WHEN removed_at IS NULL THEN body ELSE '' END",
      spoiler: "spoiler",
      season: "season_number",
      episode: "episode_number",
    },
  },
  {
    table: "watch_progress",
    column: "watch_progress_id",
    types: { progress: 1 },
    fields: {
      status: "status",
      finished_on: "finished_on::text",
      updated_at: "updated_at",
    },
  },
  {
    // A review is edited once a later save changes it; removal erases its
    // rating and text.
    table: "review",
    column: "review_id",
    types: { review: 0 },
    erase: "active=false,rating=NULL,body=NULL",
    fields: {
      body: "body",
      spoiler: "spoiler",
      rating: "rating",
      edited: "active AND activity_at>created_at",
      updated_at: "updated_at",
    },
  },
  {
    // A post has no title, and so no conversation.
    table: "discussion_post",
    column: "discussion_post_id",
    types: { post: null },
    erase: removedText,
    fields: {
      conversation_id: "NULL",
      title_id: "NULL",
      active: "removed_at IS NULL",
      activity_at: "created_at",
      updated_at: "NULL::timestamptz",
      body: "CASE WHEN removed_at IS NULL THEN body ELSE '' END",
      spoiler: "spoiler",
    },
  },
  {
    table: "top_ten_entry",
    column: "top_ten_entry_id",
    types: { top_ten: 3 },
    fields: { top_ten_rank: "rank", added_at: "added_at" },
  },
];
const typesOf = (kind: EntryKind) => Object.keys(kind.types) as ItemType[];
const kindOf = (itemType: string) =>
  entryKinds.find((kind) => Object.hasOwn(kind.types, itemType))!;
const sqlList = (types: string[]) => types.map((type) => `'${type}'`).join(",");
// The item types that combine into cards, each with its rank to hold one,
// and the kinds that store them.
const holdRanks = entryKinds.flatMap((kind) =>
  Object.entries(kind.types).flatMap(([type, rank]) =>
    rank == null ? [] : [[type, rank] as const],
  ),
);
const cardTypes = holdRanks.map(([type]) => type);
const cardKinds = entryKinds.filter((kind) =>
  typesOf(kind).some((type) => cardTypes.includes(type)),
);

// Access, replies, counts, and activity are read in one PostgreSQL snapshot.
// All surfaces use this query; reply authors never expand the parent audience.
export const feedEntries = `(${entryKinds
  .map((kind) => {
    const types = typesOf(kind);
    const fields = {
      ...entryFields,
      ...(types.length === 1 && { item_type: `'${types[0]}'` }),
      ...kind.fields,
    };
    return `SELECT ${Object.entries(fields)
      .map(([name, value]) => (value === name ? name : `${value} AS ${name}`))
      .join(",")} FROM ${kind.table}`;
  })
  .join("\n  UNION ALL ")})`;
// Replies and reactions name their entry in the column for its type.
export const entryColumn = (itemType: string) => kindOf(itemType).column;
// The columns of a reply or reaction that name its entry, one per entry kind.
// The comment_entry index matches entryOf over them for comment, so a new
// column needs a migration that replaces that index.
const entryColumns = entryKinds.map((kind) => kind.column);
// Whether reply or reaction `row` belongs to the entry with ID `entry`.
export const belongsTo = (row: string, entry: string) =>
  `(${entryColumns.map((column) => `${row}.${column}=${entry}`).join(" OR ")})`;
// The ID of the entry that reply `row` belongs to.
export const entryOf = (row: string) =>
  `coalesce(${entryColumns.map((column) => `${row}.${column}`).join(",")})`;
// Entries whose text their author wrote, title comments, posts, and reviews,
// can mention people. Removing one erases its content but keeps its replies,
// so it shows and takes no reactions.
export const erasable = (itemType: string) => !!kindOf(itemType).erase;
const erasableTypes = entryKinds.filter((kind) => kind.erase).flatMap(typesOf);
// Whether entry `entry` is erasable.
export const erasableEntry = (entry: string) =>
  `${entry}.item_type IN (${sqlList(erasableTypes)})`;
// The reader's ($1) access, read once per statement instead of calling
// screenr_can_read and screenr_blocked for each row (issue #373). `audience`
// has a row for each owner whose entries the reader can read, the reader and
// their friends, with `readers`, everyone who can read that owner's entries.
// `hidden` lists everyone hidden from the reader as screenr_blocked hides
// them, from screenr_hidden (db/059-hidden-people.sql): blocks either way,
// the demo circle and real members, and every suspended member
// (docs/data-and-access.md#member-suspension). It also lists the entries and
// replies the reader reported (docs/data-and-access.md#content-reports).
export const access = `audience AS MATERIALIZED (
    SELECT r.owner_id,ARRAY(SELECT user_id FROM screenr_friends(r.owner_id)) || r.owner_id AS readers
    FROM (SELECT $1::text AS owner_id UNION ALL SELECT user_id FROM screenr_friends($1)) r
  ), hidden AS MATERIALIZED (
    SELECT ARRAY(SELECT user_id FROM screenr_hidden($1)) AS users,
      ARRAY(SELECT entry_id FROM content_report WHERE reporter_id=$1 AND entry_id IS NOT NULL) AS entries,
      ARRAY(SELECT comment_id FROM content_report WHERE reporter_id=$1 AND comment_id IS NOT NULL) AS replies
  )`;
// One person's active status, review, Recommend or Want to watch, and top 10
// entry for a title combine into one card when their actions fall within 24
// hours (docs/title-feed.md#combined-title-actions). Their action times alone
// decide it, never replies, so every reader sees the same cards.
const combinable = (entry: string) =>
  `${entry}.active AND ${entry}.item_type IN (${sqlList(cardTypes)})`;
// Whether the spoiler flag of another entry in a card can cover entry
// `entry`: it combines into cards with a kind that has a spoiler flag, such
// as a status with a review. A reply's excerpt checks its entry's card then.
const coveredTypes = cardTypes.filter((type) =>
  cardKinds.some(
    (kind) => kind.fields.spoiler && !Object.hasOwn(kind.types, type),
  ),
);
export const cardCovers = (entry: string) =>
  `${entry}.item_type IN (${sqlList(coveredTypes)})`;
// Combinable entry `entry`'s rank to hold a card.
const holdRank = (entry: string) =>
  `CASE ${entry}.item_type ${holdRanks.map(([type, rank]) => `WHEN '${type}' THEN ${rank}`).join(" ")} END`;
// Combinable entry `entry`'s place in its card's author line.
const linePlace = (entry: string) =>
  `CASE ${entry}.item_type ${Object.entries(cardOrder)
    .map(([type, place]) => `WHEN '${type}' THEN ${place}`)
    .join(" ")} END`;
// Whether combinable entry `entry` has any stored reply or reaction, removed
// or not, whoever wrote it, so every reader sees the same holder. Each OFFSET
// keeps PostgreSQL probing the entry's index rather than reading every stored
// reply or reaction into a hash table (#581).
const discussed = (entry: string) => {
  const has = (column: string) =>
    `(EXISTS (SELECT 1 FROM comment WHERE ${column}=${entry}.id OFFSET 0) OR EXISTS (SELECT 1 FROM reaction WHERE ${column}=${entry}.id OFFSET 0))`;
  return `CASE ${cardKinds
    .map(
      (kind) =>
        `WHEN ${entry}.item_type IN (${sqlList(typesOf(kind))}) THEN ${has(kind.column)}`,
    )
    .join("\n    ")} END`;
};
// Every entry of `source`, a query of entries with id, owner_id, title_id,
// item_type, active, created_at, and activity_at, with those columns but the
// owner and title, `holder`, and `newest`: for an entry in a card of two or
// more, the entry whose discussion and reactions the card shows and the
// card's newest action, and otherwise null and its own action.
//
// A person has at most four combinable entries for a title, one of each
// kind, since Recommend and Want to watch are exclusive; newest first, they
// are a, b, c, and d. Each joins the first card whose newest entry it falls
// within 24 hours before, where at most one entry has discussion, or starts
// its own. The entry with discussion holds a card, or else the review, then
// the status, then Recommend or Want to watch, then top 10. One sorted pass
// of window functions decides it, without joins, so a misestimated row count
// never multiplies the work, and byte order sorts the owners and titles it
// groups. Each OFFSET keeps PostgreSQL from copying a step's expressions into
// every later use of their results.
const cardsOf = (source: string) => {
  // One person's entries for a title, newest first, apart from the others.
  const person = (entry: string, joins: string) =>
    `PARTITION BY ${entry}.owner_id COLLATE "C",${entry}.title_id COLLATE "C",${joins}
      ORDER BY ${entry}.activity_at DESC,${entry}.id`;
  const nth = (column: string, n: number) =>
    `nth_value(d.${column},${n}) OVER (${person("d", "d.joins")}
      ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)`;
  const near = (later: string, earlier: string) =>
    `coalesce(${earlier}>=${later}-interval '24 hours',false)`;
  // An entry's rank holds whether it has discussion, below 4, and its kind.
  const has = (entry: string) => `${entry}_rank<4`;
  const br = (flag: string) => `CASE WHEN k.${flag} THEN k.b_rank ELSE 9 END`;
  const cr = (flag: string) => `CASE WHEN k.${flag} THEN k.c_rank ELSE 9 END`;
  const dr = (flag: string) => `CASE WHEN k.${flag} THEN k.d_rank ELSE 9 END`;
  return `WITH ranked AS (
    SELECT s.id,s.owner_id,s.title_id,s.item_type,s.active,s.created_at,s.activity_at,
      ${combinable("s")} AS joins,
      ${near("lag(s.activity_at) OVER w", "s.activity_at")} OR ${near("s.activity_at", "lead(s.activity_at) OVER w")} AS near
    FROM (${source}) s
    WINDOW w AS (${person("s", combinable("s"))})
  ), discussed AS (
    -- Which entry holds a card: lowest rank first, by discussion, then the
    -- review, the status, Recommend or Want to watch, and top 10. An entry
    -- with no other within 24 hours is alone whatever its discussion.
    SELECT r.*,CASE WHEN r.joins AND r.near AND ${discussed("r")} THEN 0 ELSE 4 END
      +${holdRank("r")} AS rank
    FROM ranked r OFFSET 0
  ), spread AS (
    SELECT d.id,d.item_type,d.active,d.created_at,d.activity_at,d.joins,
      ${["a", "b", "c", "d"]
        .map(
          (entry, index) =>
            `${nth("id", index + 1)} AS ${entry},${nth("activity_at", index + 1)} AS ${entry}_at,
      ${nth("rank", index + 1)} AS ${entry}_rank`,
        )
        .join(",\n      ")}
    FROM discussed d OFFSET 0
  ), step_b AS (
    -- Card A starts with a. b joins it, or starts card B.
    SELECT x.*,${near("x.a_at", "x.b_at")} AND NOT (${has("x.a")} AND ${has("x.b")}) AS b_in_a
    FROM spread x OFFSET 0
  ), step_c AS (
    SELECT y.*,${near("y.a_at", "y.c_at")}
      AND NOT ((${has("y.a")} OR (y.b_in_a AND ${has("y.b")})) AND ${has("y.c")}) AS c_in_a
    FROM step_b y OFFSET 0
  ), step_cb AS (
    SELECT z.*,
      NOT z.b_in_a AND NOT z.c_in_a AND ${near("z.b_at", "z.c_at")} AND NOT (${has("z.b")} AND ${has("z.c")}) AS c_in_b,
      ${near("z.a_at", "z.d_at")}
        AND NOT ((${has("z.a")} OR (z.b_in_a AND ${has("z.b")}) OR (z.c_in_a AND ${has("z.c")})) AND ${has("z.d")}) AS d_in_a
    FROM step_c z OFFSET 0
  ), step_db AS (
    SELECT u.*,
      NOT u.d_in_a AND NOT u.b_in_a AND ${near("u.b_at", "u.d_at")}
        AND NOT ((${has("u.b")} OR (u.c_in_b AND ${has("u.c")})) AND ${has("u.d")}) AS d_in_b
    FROM step_cb u OFFSET 0
  ), cards AS (
    SELECT v.*,
      NOT v.d_in_a AND NOT v.d_in_b AND NOT v.c_in_a AND NOT v.c_in_b
        AND ${near("v.c_at", "v.d_at")} AND NOT (${has("v.c")} AND ${has("v.d")}) AS d_in_c
    FROM step_db v OFFSET 0
  )
  SELECT k.id,k.item_type,k.active,k.created_at,k.activity_at,
    CASE WHEN NOT k.joins THEN NULL
      WHEN (k.id=k.a OR (k.id=k.b AND k.b_in_a) OR (k.id=k.c AND k.c_in_a) OR (k.id=k.d AND k.d_in_a))
          AND (k.b_in_a OR k.c_in_a OR k.d_in_a)
        THEN CASE WHEN k.a_rank<=least(${br("b_in_a")},${cr("c_in_a")},${dr("d_in_a")}) THEN k.a
          WHEN ${br("b_in_a")}<=least(${cr("c_in_a")},${dr("d_in_a")}) THEN k.b
          WHEN ${cr("c_in_a")}<=${dr("d_in_a")} THEN k.c ELSE k.d END
      WHEN (k.id=k.b OR (k.id=k.c AND k.c_in_b) OR (k.id=k.d AND k.d_in_b)) AND (k.c_in_b OR k.d_in_b)
        THEN CASE WHEN k.b_rank<=least(${cr("c_in_b")},${dr("d_in_b")}) THEN k.b
          WHEN ${cr("c_in_b")}<=${dr("d_in_b")} THEN k.c ELSE k.d END
      WHEN (k.id=k.c OR k.id=k.d) AND k.d_in_c
        THEN CASE WHEN k.c_rank<=k.d_rank THEN k.c ELSE k.d END
    END AS holder,
    CASE WHEN NOT k.joins THEN k.activity_at
      WHEN (k.id=k.a OR (k.id=k.b AND k.b_in_a) OR (k.id=k.c AND k.c_in_a) OR (k.id=k.d AND k.d_in_a))
          AND (k.b_in_a OR k.c_in_a OR k.d_in_a) THEN k.a_at
      WHEN (k.id=k.b OR (k.id=k.c AND k.c_in_b) OR (k.id=k.d AND k.d_in_b)) AND (k.c_in_b OR k.d_in_b) THEN k.b_at
      WHEN (k.id=k.c OR k.id=k.d) AND k.d_in_c THEN k.c_at ELSE k.activity_at END AS newest
  FROM cards k`;
};
// The reader's entries, each joined with its owner's audience as `a` and the
// reader's hidden people as `h`. The lateral join, which its LIMIT keeps
// PostgreSQL from flattening, reads entries first, so a lookup of one entry,
// or of one title's, still starts from that index.
const readableEntries = `${feedEntries} c
  JOIN LATERAL (SELECT readers FROM audience WHERE audience.owner_id=c.owner_id LIMIT 1) a ON true
  CROSS JOIN hidden h`;
// Whether `person` takes part in entry c's discussion for this reader: they
// can read its owner's entries, and neither they nor the reader blocked the
// other.
export const takesPart = (person: string) =>
  `(${person}=ANY(a.readers) AND NOT ${person}=ANY(h.users))`;
// The stored mentions of the item whose mention rows meet `where`, with
// those of people hidden from the reader marked
// (docs/title-feed.md#mentions).
const mentionsWhere = (where: string) =>
  mentionRefs(where, "mn.member_id=ANY(h.users)");
// Each kind of reaction, with its count and the people it counts, whose names
// come from the counted rows, so the two always agree. They include only
// current participants visible to this reader. A reaction to a reply also
// requires that its author can still see the reply's author, whom
// screenr_hidden doesn't hide from them. Erased entries have no content, so
// they show no reactions.
export const reactionSummary = (
  reply: boolean,
) => `(SELECT coalesce(jsonb_agg(summary ORDER BY kind),'[]') FROM (
  SELECT r.kind,count(*)::int AS count,bool_or(r.user_id=$1) AS reacted,
    jsonb_agg(jsonb_build_object('userId',rp.user_id,'username',rp.username,
      'displayName',rp.display_name,'photo',screenr_photo(rp.user_id))
      ORDER BY r.updated_at DESC,r.user_id) AS people
  FROM reaction r JOIN profile rp ON rp.user_id=r.user_id
  WHERE ${
    reply
      ? `r.comment_id=cm.id AND cm.accessible AND cm.removed_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM screenr_hidden(cm.author_id) x WHERE x.user_id=r.user_id)`
      : `${belongsTo("r", "c.id")} AND (NOT ${erasableEntry("c")} OR c.active)`
  }
    AND ${takesPart("r.user_id")}
  GROUP BY r.kind
) summary)`;
// The reader's ($1) current status for a title: a progress status, Want to
// watch, Not interested, or none. One status is current at a time. Not
// interested is private, so only this reader's own status may read it.
export const viewerStatus = (title: string) => `coalesce(
    (SELECT own.status FROM watch_progress own WHERE own.owner_id=$1 AND own.title_id=${title} AND own.active),
    (SELECT 'want_to_watch' FROM feed_item own WHERE own.owner_id=$1 AND own.title_id=${title}
      AND own.item_type='want_to_watch' AND own.active),
    (SELECT 'not_interested' FROM not_interested own WHERE own.user_id=$1 AND own.title_id=${title}))`;
// The reader's ($1) current review of a title, or null, with its stored
// mentions, which renderReview shows. `hidden` is as mentionRefs takes it.
export const viewerReview = (
  title: string,
  hidden: string,
) => `(SELECT jsonb_build_object('rating',own.rating,'body',own.body,'spoiler',own.spoiler,
      'mentions',${mentionRefs("mn.entry_id=own.id", hidden)}) FROM review own
    WHERE own.owner_id=$1 AND own.title_id=${title} AND own.active)`;
// The friends the reader's ($1) picks save a title with, newest pick first
// (docs/watch-together.md#our-picks--2026-12-23). Only the reader's own picks
// may read it: a friend never learns whom else the title is saved with.
export const pickedWith = (title: string) => `array(
    SELECT CASE WHEN pick.low_id=$1 THEN pick.high_id ELSE pick.low_id END
    FROM watch_pick pick WHERE pick.title_id=${title} AND $1 IN (pick.low_id,pick.high_id)
      AND screenr_can_read(pick.low_id,pick.high_id)
    ORDER BY pick.id DESC)`;
// Each entry of `entries`, a FROM list that names entry c with its owner's
// audience a and the reader's hidden people h, as the reader sees it, with
// its replies and reactions, if the reader can see it at all. It selects only
// the fields that FeedItem declares. `cards`, a CTE from cardsOf, names the
// cards among them: a card's holder stands for it with the card's newest
// action time, the other entries in `combined`, the spoiler flag of a review
// in it, and whether it holds an active Recommend or Want to watch, while
// those other entries are left out.
const items = (
  entries: string,
) => `SELECT c.id,c.owner_id,c.title_id,c.item_type,c.active,greatest(c.activity_at,card.activity) AS activity_at,
  c.body,CASE WHEN c.active AND ${erasableEntry("c")}
    THEN ${mentionsWhere("mn.entry_id=c.id")} ELSE '[]' END AS mentions,
  c.spoiler OR coalesce(card.spoiler,false) AS spoiler,
  c.status,c.finished_on,c.rating,c.edited,c.season,c.episode,
  c.top_ten_rank,coalesce(c.added_at>=greatest(c.activity_at,card.activity)-interval '24 hours',false) AS top_ten_added,
  coalesce(card.entries,'[]') AS combined,
  p.username,p.display_name,screenr_photo(p.user_id) AS photo,t.name AS title_name,t.poster_path,t.kind,t.release_date,t.overview,
  (c.item_type='recommended' AND c.active) OR coalesce(card.recommended,false) AS recommended,
  (c.item_type='want_to_watch' AND c.active) OR coalesce(card.want_to_watch,false) AS want_to_watch,
  EXISTS (SELECT 1 FROM feed_item own WHERE own.owner_id=$1 AND own.title_id=c.title_id
    AND own.item_type='want_to_watch' AND own.active) AS viewer_want_to_watch,
  EXISTS (SELECT 1 FROM feed_item own WHERE own.owner_id=$1 AND own.title_id=c.title_id
    AND own.item_type='recommended' AND own.active) AS viewer_recommended,
  ${viewerStatus("c.title_id")} AS viewer_status,
  (SELECT own.rank FROM top_ten own WHERE own.owner_id=$1 AND own.title_id=c.title_id) AS viewer_top_ten_rank,
  -- The reader's last-finished date, which only a current progress status
  -- has, as the title page's status menu shows it.
  (SELECT own.finished_on::text FROM watch_progress own
    WHERE own.owner_id=$1 AND own.title_id=c.title_id AND own.active) AS viewer_finished_on,
  ${viewerReview("c.title_id", "mn.member_id=ANY(h.users)")} AS viewer_review,
  ${pickedWith("c.title_id")} AS viewer_picks,
  date_trunc('milliseconds', CASE WHEN c.item_type='earlier' THEN coalesce(replies.activity,replies.placeholder_activity,c.created_at)
    ELSE greatest(c.activity_at,card.activity,replies.activity) END) AS visible_activity,
  coalesce(replies.comments,'[]') AS comments,
  ${reactionSummary(false)} AS reactions
  FROM ${entries} JOIN profile p ON p.user_id=c.owner_id LEFT JOIN title t ON t.id=c.title_id
  LEFT JOIN LATERAL (
    -- The card's other entries in the author line's order: status, review,
    -- Recommend or Want to watch, then top 10.
    SELECT jsonb_agg(jsonb_build_object('id',m.id::text,'item_type',m.item_type,'status',m.status,
        'rating',m.rating,'body',m.body,'spoiler',m.spoiler,'edited',m.edited,
        'mentions',CASE WHEN ${erasableEntry("m")} THEN ${mentionsWhere("mn.entry_id=m.id")} ELSE '[]' END,
        'top_ten_rank',m.top_ten_rank,
        'top_ten_added',coalesce(m.added_at>=k.newest-interval '24 hours',false))
        ORDER BY ${linePlace("m")}) AS entries,
      bool_or(m.spoiler) AS spoiler,max(m.activity_at) AS activity,
      bool_or(m.item_type='recommended') AS recommended,bool_or(m.item_type='want_to_watch') AS want_to_watch,
      bool_or(m.id=ANY(h.entries)) AS reported
    FROM cards k JOIN ${feedEntries} m ON m.id=k.id WHERE k.holder=c.id AND k.id<>c.id
  ) card ON true
  LEFT JOIN LATERAL (
    WITH candidates AS (
      -- A removed comment whose author deleted their account has no author;
      -- it shows as removed, without one, while its replies remain. A reply
      -- the reader reported is unavailable to them, as a blocked author's is.
      SELECT cm.*,(cm.author_id IS NULL OR ${takesPart("cm.author_id")})
        AND NOT cm.id=ANY(h.replies) AS accessible
      FROM comment cm WHERE ${belongsTo("cm", "c.id")}
    ), retained AS (
      SELECT cm.* FROM candidates cm
      WHERE (cm.accessible AND cm.removed_at IS NULL)
        OR (cm.root_id IS NULL AND EXISTS (
          SELECT 1 FROM candidates child WHERE child.root_id=cm.id
            AND child.accessible AND child.removed_at IS NULL))
    )
    SELECT jsonb_agg(jsonb_build_object(
      'id',cm.id::text,'author_id',CASE WHEN cm.accessible THEN cm.author_id ELSE NULL END,
      'username',CASE WHEN cm.accessible THEN author.username ELSE NULL END,
      'display_name',CASE WHEN cm.accessible THEN author.display_name ELSE NULL END,
      'photo',CASE WHEN cm.accessible THEN screenr_photo(author.user_id) ELSE NULL END,
      'body',CASE WHEN cm.accessible AND cm.removed_at IS NULL THEN cm.body ELSE '' END,
      'mentions',CASE WHEN cm.accessible AND cm.removed_at IS NULL
        THEN ${mentionsWhere("mn.comment_id=cm.id")} ELSE '[]' END,
      'spoiler',cm.accessible AND cm.spoiler,
      'root_id',cm.root_id::text,'addressed_username',CASE WHEN cm.accessible
        AND ${takesPart("cm.addressed_id")} THEN addressed.username ELSE NULL END,
      'removed',cm.removed_at IS NOT NULL,'unavailable',NOT cm.accessible,
      'created_at',cm.created_at,
      'reactions',${reactionSummary(true)}) ORDER BY cm.created_at,cm.id) AS comments,
      max(cm.created_at) FILTER (WHERE cm.accessible AND cm.removed_at IS NULL) AS activity,
      max(cm.created_at) AS placeholder_activity
    FROM retained cm LEFT JOIN profile author ON author.user_id=cm.author_id
    LEFT JOIN profile addressed ON addressed.user_id=cm.addressed_id
  ) replies ON true
  WHERE (c.active OR replies.activity IS NOT NULL
      OR (c.item_type='earlier' AND replies.placeholder_activity IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM cards k WHERE k.id=c.id AND k.holder<>c.id)
    -- An entry the reader reported leaves their feeds, with the card it is in.
    AND NOT c.id=ANY(h.entries) AND NOT coalesce(card.reported,false)`;
// The cards of every entry the reader ($1) can see that meets `scope`, a
// condition on c such as `c.id=$2::uuid`. An entry in a card reads as the
// card, so a link, reply, or reaction to any of its entries reaches the
// holder; the person's other cards for the title stay out. The lateral
// join, which its OFFSET keeps PostgreSQL from flattening, reads each
// person's entries for a title through their owner and title indexes, and
// the holders through their ID indexes.
export const itemQuery = (
  scope: string,
) => `WITH ${access}, scoped AS MATERIALIZED (
    SELECT c.id,c.owner_id,c.title_id FROM ${readableEntries} WHERE ${scope}
  ), cards AS MATERIALIZED (
    SELECT id,holder,newest FROM (${cardsOf(
      `SELECT c.* FROM (SELECT DISTINCT owner_id,title_id FROM scoped) s CROSS JOIN LATERAL (SELECT * FROM ${feedEntries} c
        WHERE c.owner_id=s.owner_id AND c.title_id=s.title_id AND ${combinable("c")} OFFSET 0) c`,
    )}) k WHERE holder IS NOT NULL
  )
  ${items(readableEntries)} AND (${scope}
    OR c.id=ANY(ARRAY(SELECT k.holder FROM cards k JOIN scoped s ON s.id=k.id)))`;

// What a card entry did, for naming the card's actions.
export type CardEntry = Pick<
  CombinedEntry,
  | "id"
  | "item_type"
  | "status"
  | "body"
  | "spoiler"
  | "top_ten_rank"
  | "top_ten_added"
>;

// Each entry of `ids` with the entries of the card it is in, in the author
// line's order, or with only itself when it is in none, whatever its access:
// a friend activity notification names a card's actions from them
// (docs/notifications.md#friend-activity-notifications--2026-11-09).
export async function cardEntries(
  ids: string[],
  client: Pick<PoolClient, "query"> = db,
) {
  const { rows } = await client.query<{ id: string; entries: CardEntry[] }>(
    `WITH scoped AS MATERIALIZED (
      SELECT c.id,c.owner_id,c.title_id FROM ${feedEntries} c WHERE c.id=ANY($1::uuid[])
    ), cards AS MATERIALIZED (
      SELECT id,holder,newest FROM (${cardsOf(
        `SELECT c.* FROM (SELECT DISTINCT owner_id,title_id FROM scoped) s CROSS JOIN LATERAL (SELECT * FROM ${feedEntries} c
          WHERE c.owner_id=s.owner_id AND c.title_id=s.title_id AND ${combinable("c")} OFFSET 0) c`,
      )}) k WHERE holder IS NOT NULL
    ), members AS (
      SELECT s.id,coalesce(k.id,s.id) AS member,own.newest FROM scoped s
      LEFT JOIN cards own ON own.id=s.id LEFT JOIN cards k ON k.holder=own.holder
    )
    SELECT mb.id::text,jsonb_agg(jsonb_build_object('id',m.id::text,'item_type',m.item_type,
        'status',m.status,'body',m.body,'spoiler',m.spoiler,
        'top_ten_rank',m.top_ten_rank,
        'top_ten_added',coalesce(m.added_at>=coalesce(mb.newest,m.activity_at)-interval '24 hours',false))
      ORDER BY ${linePlace("m")}) AS entries
    FROM members mb CROSS JOIN LATERAL (SELECT * FROM ${feedEntries} m WHERE m.id=mb.member LIMIT 1) m
    GROUP BY mb.id`,
    [ids],
  );
  return new Map(rows.map(({ id, entries }) => [id, entries]));
}

export async function conversations(
  viewer: string,
  filter: { title?: string; owner?: string } = {},
): Promise<FeedItem[]> {
  return (
    await db.query(
      `${itemQuery("($2::text IS NULL OR c.title_id=$2) AND ($3::text IS NULL OR c.owner_id=$3)")}
    ORDER BY visible_activity DESC,c.id`,
      [viewer, filter.title ?? null, filter.owner ?? null],
    )
  ).rows.map(renderItem);
}

// The friends feed and profiles send a page of history at a time
// (docs/title-feed.md#paged-histories).
export const pageSize = 50;

// Which entries a paged read sends: every entry placed at or after `since`,
// or the page of `pageSize` entries placed before `before` with every newer
// entry, where `Infinity` reads the newest page. Entries tied with the page's
// last one come too.
export type FeedWindow = { since: Date } | { before: Date | typeof Infinity };

// A paged read of the reader's ($1) entries, or only `owner`'s. It first
// places every entry, with a card placed once through its holder, which
// reads only entry times, reply authors, and whether close-together entries
// have discussion, and then builds discussions for only the entries it
// sends: the window, and `item`, an entry a link names, wherever it falls,
// or that entry's card. An entry's place is its
// latest visible activity counting removed replies too, so removing a reply
// never moves an entry out of a window that held it; the feed still orders
// by visible activity, which a place is never older than. `since` names the
// window it sent, which later reads of the same window send back, or is null
// when there are no entries; `older` says whether older entries remain. All
// of it comes from one snapshot.
export async function feedPage(
  viewer: string,
  window: FeedWindow,
  { owner, item }: { owner?: string; item?: string } = {},
): Promise<{
  conversations: FeedItem[];
  since: string | null;
  older: boolean;
}> {
  const before = "before" in window ? window.before : null;
  const { rows } = await db.query(
    `WITH ${access}, entries AS MATERIALIZED (
      SELECT c.id,c.owner_id,c.title_id,c.item_type,c.active,c.created_at,c.activity_at,a.readers
      FROM ${feedEntries} c JOIN audience a ON a.owner_id=c.owner_id
      WHERE $2::text IS NULL OR c.owner_id=$2
    ), carded AS MATERIALIZED (${cardsOf(
      "SELECT id,owner_id,title_id,item_type,active,created_at,activity_at FROM entries",
    )}
    ), replied AS (
      -- Each entry's replies, through the comment_entry index on entryOf.
      SELECT e.id,max(cm.created_at) FILTER (WHERE cm.removed_at IS NULL) AS at,max(cm.created_at) AS placed
      FROM hidden h,comment cm JOIN entries e ON ${entryOf("cm")}=e.id
      WHERE cm.author_id=ANY(e.readers) AND NOT cm.author_id=ANY(h.users)
      GROUP BY e.id
    ), placed AS MATERIALIZED (
      -- A card is placed once, through its holder, by its newest action or
      -- the holder's replies; its other entries have none.
      SELECT e.id,date_trunc('milliseconds',CASE WHEN e.item_type='earlier' THEN coalesce(r.placed,e.created_at)
        ELSE greatest(e.newest,r.placed) END) AS placed_at
      FROM carded e LEFT JOIN replied r ON r.id=e.id
      WHERE (e.active OR r.at IS NOT NULL) AND (e.holder IS NULL OR e.holder=e.id)
    ), bound AS MATERIALIZED (
      SELECT coalesce($3::timestamptz,
        (SELECT placed_at FROM placed WHERE placed_at<$4::timestamptz
          ORDER BY placed_at DESC LIMIT 1 OFFSET ${pageSize - 1}),
        (SELECT min(placed_at) FROM placed WHERE placed_at<$4::timestamptz),
        nullif($4::timestamptz,'infinity')) AS since
    ), shown AS (
      SELECT p.id FROM placed p,bound b WHERE p.placed_at>=b.since
        OR p.id=coalesce((SELECT holder FROM carded WHERE id=$5::uuid),$5::uuid)
    ), cards AS MATERIALIZED (
      -- The cards among the entries it sends.
      SELECT k.id,k.holder,k.newest FROM carded k JOIN shown s ON s.id=k.holder
    )
    SELECT b.since AS page_since,
      EXISTS (SELECT 1 FROM placed p WHERE p.placed_at<b.since) AS page_older,i.*
    FROM bound b LEFT JOIN (${items(
      `shown s JOIN ${feedEntries} c ON c.id=s.id JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h`,
    )}) i ON true
    ORDER BY i.visible_activity DESC,i.id`,
    [
      viewer,
      owner ?? null,
      "since" in window ? window.since : null,
      before === Infinity ? "infinity" : before,
      isUuid(item) ? item : null,
    ],
  );
  return {
    conversations: rows.flatMap(({ page_since, page_older, ...entry }) =>
      entry.id === null ? [] : [renderItem(entry as FeedItem)],
    ),
    since: (rows[0].page_since as Date | null)?.toISOString() ?? null,
    older: rows[0].page_older,
  };
}

// The title page friend line comes from the viewer's title feed, so it lists
// only current friends under the same audience and blocking checks. The
// header already shows the viewer's own choice. Recommenders with the title
// in their top 10 (`ranks`, by user ID) come first, best rank first; then
// newest action first. An action inside a card names the card, and its time
// is the card's.
export function friendActivity(
  viewer: string,
  items: FeedItem[],
  ranks: Map<string, number>,
): FriendActivity {
  const time = (c: FeedItem) => new Date(c.activity_at).getTime();
  const group = (type: "recommended" | "want_to_watch") => {
    const rank = (c: FeedItem) =>
      (type === "recommended" && ranks.get(c.owner_id)) || null;
    return items
      .filter(
        (c) =>
          c.active &&
          c.owner_id !== viewer &&
          (c.item_type === type ||
            c.combined.some((entry) => entry.item_type === type)),
      )
      .sort(
        (a, b) =>
          (rank(a) ?? Infinity) - (rank(b) ?? Infinity) ||
          time(b) - time(a) ||
          a.id.localeCompare(b.id),
      )
      .map((c) => ({
        item: c.id,
        user_id: c.owner_id,
        display_name: c.display_name,
        rank: rank(c),
      }));
  };
  return {
    recommended: group("recommended"),
    want_to_watch: group("want_to_watch"),
  };
}

export async function thread(viewer: string, id: string): Promise<Thread> {
  if (!isUuid(id)) throw new AppError("Conversation not found.", 404);
  const { rows } = await db.query(itemQuery("c.id=$2::uuid"), [viewer, id]);
  if (!rows[0]) throw new AppError("Conversation not found.", 404);
  const { comments, ...conversation } = renderItem(rows[0] as FeedItem);
  return { conversation, comments };
}

// Whether a spoiler flag covers entry `id` for the reader ($1): its own, or
// that of a review in the card it holds.
export async function spoilerCovered(viewer: string, id: string) {
  const { rows } = await db.query<{ spoiler: boolean }>(
    `SELECT i.spoiler FROM (${itemQuery("c.id=$2::uuid")}) i`,
    [viewer, id],
  );
  return rows[0]?.spoiler ?? false;
}

// Old /conversations/<id> links open the eligible entry on its title page,
// or on the friends feed for a post without a title.
export async function conversationURL(
  viewer: string,
  id: string,
  reply?: string,
) {
  // `thread` below reports an ID that is not a uuid as not found.
  const legacy = isUuid(id)
    ? (
        await db.query(
          `SELECT title_id,owner_id FROM conversation
    WHERE id=$2::uuid AND screenr_can_read($1,owner_id)`,
          [viewer, id],
        )
      ).rows[0]
    : undefined;
  let item: FeedItem | undefined;
  if (legacy) {
    const eligible = await conversations(viewer, {
      title: legacy.title_id,
      owner: legacy.owner_id,
    });
    item = eligible.find((c) => c.id === id) ?? eligible[0];
  } else {
    const result = await thread(viewer, id);
    item = { ...result.conversation, comments: result.comments };
  }
  if (!item) return memberPath({ kind: "title", id: legacy.title_id });
  return entryPath(
    item,
    item.comments.find((c) => c.id === reply && !c.unavailable)?.id,
  );
}

// The item a feed or title page link names, if the reader can see it: the
// card of any entry in one. A missing item or reply makes the target
// unavailable.
export function linkTarget(
  items: FeedItem[],
  { item, reply }: { item?: string; reply?: string },
) {
  const targeted = items.find(
    (c) => c.id === item || c.combined.some((entry) => entry.id === item),
  );
  const targetReply = targeted?.comments.find(
    (c) => c.id === reply && !c.unavailable,
  );
  return {
    target: targeted ? { item: targeted.id, reply: targetReply?.id } : null,
    targetUnavailable: !!item && (!targeted || (!!reply && !targetReply)),
  };
}
