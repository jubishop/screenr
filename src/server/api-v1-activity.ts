import { db } from "./db";
import type { MemberRoute, QueryParameter, Schema } from "./api-v1";
import {
  commentItems,
  commentTime,
  entryItem,
  entryJoins,
  entryTime,
  friendRows,
  friendTime,
  liveEntries,
  ms,
  notInterestedItem,
  ownReactionRows,
  personItem,
  reactionItem,
  reactionKey,
  reactionTime,
  readableReply,
  recommendationItem,
  type PersonItem,
} from "./api-v1-data";
import {
  comment,
  entry,
  personJson,
  reaction,
  recommendation,
  titleJson,
  type CommentRow,
  type EntryRow,
  type ReactionRow,
  type RecommendationRow,
  type TitleRow,
} from "./api-v1-items";
import {
  cursorTime,
  encodeCursor,
  pageOf,
  pageParameters,
  pageSchema,
  pageSql,
  readCursor,
  readLimit,
  readTime,
} from "./api-v1-pages";
import { access, belongsTo, entryOf, feedEntries } from "./feed";

// The member API's two reads for a script that keeps its own copy of what
// the member can see (docs/data-and-access.md#activity-reads, issue #936):
// everything new or edited since a time in one list, and the kind, ID, and
// time of everything they can see now, which shows what left their view and
// what the copy lacks.

// How long before a read began its `nextSince` is. A change takes its time
// when its transaction begins and shows once that commits, so one still being
// saved during a read has a time from before it. Changes wait at most
// 2 seconds for each lock and finish in far less than this.
export const activityOverlap = 5 * 60_000;
// The IDs a page holds, unless a request asks for fewer.
export const activityIdLimit = 5000;

// A kind of item both reads cover. Its SQL reads the access CTEs `audience`
// and `hidden` (feed.ts), and the member is $1.
type Kind = {
  // What names its item among the kind, and its description.
  id: string;
  idText: string;
  // When its item was last edited, or made when it can't be edited.
  at: string;
  // The items the member can see, as a FROM list and a WHERE.
  rows: string;
  // What `item` reads beside g.id: the item's entry, that entry's author, and
  // its reply.
  entry?: string;
  entryOwner?: string;
  reply?: string;
  // Reads the row that `build` takes for the item that page row g names.
  item: string;
  build: (row: object & { at: Date }) => unknown;
  // Its shape, and the list whose items have it.
  schema: Schema;
  list: string;
};
// A kind whose `item` reads each Row.
const kind = <Row>(
  of: Omit<Kind, "build"> & { build: (row: Row & { at: Date }) => unknown },
): Kind => ({ ...of, build: (row) => of.build(row as Row & { at: Date }) });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const time = (description: string) => ({
  type: "string",
  format: "date-time",
  description,
});
const object = (properties: Record<string, Schema>) => ({
  type: "object",
  required: Object.keys(properties),
  properties,
});

// An entry and a recommendation also have every field of a Not interested
// title's shape, so that comes after both: a client may take the first shape
// that an item fits.
const kinds: Record<string, Kind> = {
  entry: kind<EntryRow>({
    id: "c.id::text",
    idText: "the entry's ID",
    at: entryTime,
    rows: liveEntries,
    entry: "c.id",
    item: `SELECT ${entryItem} FROM ${feedEntries} c ${entryJoins} WHERE c.id=g.entry_id`,
    build: entry,
    schema: ref("Entry"),
    list: "/feed",
  }),
  reply: kind<CommentRow>({
    id: "cm.id::text",
    idText: "the reply's ID",
    at: commentTime,
    rows: `${feedEntries} c JOIN audience a ON a.owner_id=c.owner_id CROSS JOIN hidden h
      JOIN comment cm ON ${entryOf("cm")}=c.id
      WHERE NOT c.id=ANY(h.entries) AND ${readableReply("cm")}`,
    entry: "c.id",
    entryOwner: "c.owner_id",
    reply: "cm.id",
    item: commentItems(
      "(SELECT cm.*,g.entry_id,g.entry_owner,g.at FROM comment cm WHERE cm.id=g.comment_id)",
    ),
    build: comment,
    schema: ref("Comment"),
    list: "/entries/{entry}/comments",
  }),
  reaction: kind<ReactionRow>({
    id: reactionKey,
    idText: "the ID of the reply, or else the entry, you reacted to",
    at: reactionTime,
    rows: ownReactionRows,
    entry: "c.id",
    reply: "r.comment_id",
    item: `SELECT ${reactionItem} FROM reaction r,(SELECT g.entry_id AS id) c
      WHERE r.user_id=$1 AND (r.comment_id=g.comment_id
        OR (g.comment_id IS NULL AND ${belongsTo("r", "c.id")}))`,
    build: reaction,
    schema: ref("Reaction"),
    list: "/me/reactions",
  }),
  friendship: kind<PersonItem>({
    id: "p.user_id",
    idText: "your friend's user ID",
    at: friendTime,
    rows: friendRows("$1"),
    item: `SELECT ${personJson("p")} AS person FROM profile p WHERE p.user_id=g.id`,
    build: personItem,
    schema: object({
      person: ref("Person"),
      createdAt: time("When the friendship began."),
    }),
    list: "/me/friends",
  }),
  recommendation: kind<RecommendationRow>({
    id: "r.id::text",
    idText: "the recommendation's ID",
    at: ms("r.updated_at"),
    rows: "recommendation r WHERE r.user_id=$1",
    item: `SELECT ${recommendationItem} FROM recommendation r JOIN title t ON t.id=r.title_id
      WHERE r.id=g.id::bigint`,
    build: recommendation,
    schema: ref("Recommendation"),
    list: "/me/recommendations",
  }),
  not_interested: kind<{ title: TitleRow }>({
    id: "n.title_id",
    idText: "the title's ID",
    at: ms("n.created_at"),
    rows: "not_interested n WHERE n.user_id=$1",
    item: `SELECT ${titleJson("t")} AS title FROM title t WHERE t.id=g.id`,
    build: notInterestedItem,
    schema: object({
      title: ref("Title"),
      createdAt: time("When you marked it."),
    }),
    list: "/me/not-interested",
  }),
};

// Everything the member can see: each item's kind, ID, and time, and the
// entry, that entry's author, and the reply that its kind reads it by.
const visible = Object.entries(kinds)
  .map(
    ([name, of]) => `SELECT '${name}' AS kind,${of.id} AS id,${of.at} AS at,
    ${of.entry ?? "NULL::uuid"} AS entry_id,${of.entryOwner ?? "NULL"} AS entry_owner,
    ${of.reply ?? "NULL::bigint"} AS comment_id
  FROM ${of.rows}`,
  )
  .join("\n  UNION ALL ");
// What names an item among every kind, in byte order.
const key = `(v.kind||':'||v.id) COLLATE "C"`;

type VisibleRow = { kind: string; id: string; at: Date; key: string };
const named = (row: VisibleRow) => ({
  kind: row.kind,
  id: row.id,
  updatedAt: row.at.toISOString(),
});

// A page of everything the member can see that is new or edited since a
// time, newest first, each item in its own list's shape, with the `since` of
// the next read. That time is the first page's, which its cursors carry: an
// item edited between two pages moves ahead of them, so only a read since
// before the first one finds it.
export async function activity(viewer: string, query: URLSearchParams) {
  const after = readCursor(query, 3);
  const page = {
    limit: readLimit(query),
    since: readTime(query, "since"),
    until: null,
    after: after && { at: cursorTime(after[0]), key: after[1] },
  };
  const nextSince = (
    after ? cursorTime(after[2]) : new Date(Date.now() - activityOverlap)
  ).toISOString();
  const window = pageSql(page, "v.at", key, 2);
  const { rows } = await db.query<VisibleRow & { item: object }>(
    `WITH ${access}, page AS MATERIALIZED (
      SELECT v.*,${key} AS key FROM (${visible}) v
      WHERE ${window.where} ORDER BY ${window.order} ${window.limit}
    )
    SELECT g.kind,g.id,g.at,g.key,CASE g.kind ${Object.entries(kinds)
      .map(
        ([name, { item }]) =>
          `WHEN '${name}' THEN (SELECT to_jsonb(x) FROM (${item}) x)`,
      )
      .join("\n      ")} END AS item
    FROM page g ORDER BY g.at DESC,g.key COLLATE "C" DESC`,
    [viewer, ...window.params],
  );
  return {
    ...pageOf(
      page,
      rows,
      (row) => ({
        ...named(row),
        item: kinds[row.kind].build({ ...row.item, at: row.at }),
      }),
      (last) => encodeCursor(last.at.toISOString(), last.key, nextSince),
    ),
    nextSince,
  };
}

// A page of the kind, ID, and time of everything the member can see now. It
// pages by kind and ID, which never change, so a list read over several pages
// misses nothing that an edit moved meanwhile, as one by time would.
export async function activityIds(viewer: string, query: URLSearchParams) {
  const [after] = readCursor(query, 1) ?? [null];
  const limit = readLimit(query, activityIdLimit, activityIdLimit);
  const { rows } = await db.query<VisibleRow>(
    `WITH ${access} SELECT v.kind,v.id,v.at,${key} AS key FROM (${visible}) v
    WHERE $2::text IS NULL OR ${key}>$2 ORDER BY ${key} LIMIT ${limit + 1}`,
    [viewer, after],
  );
  return pageOf({ limit }, rows, named, (last) => encodeCursor(last.key));
}

const names = Object.keys(kinds);
const namedFields = {
  kind: {
    enum: names,
    description:
      "What it is. A `reply` is on an entry of yours or a friend's, whoever wrote it. Reactions, Not interested titles, and recommendations are your own.",
  },
  id: {
    type: "string",
    description: `What names it among its kind, which never changes. ${names
      .map((name) => `For \`${name}\`: ${kinds[name].idText}`)
      .join(". ")}.`,
  },
  updatedAt: time(
    "When it was last edited, or made when it can't be edited, in whole milliseconds.",
  ),
};
const parameter = (name: string) =>
  pageParameters.find((known) => known.name === name) as QueryParameter;
const activityPage = pageSchema(
  object({
    ...namedFields,
    item: {
      anyOf: Object.values(kinds).map(({ schema }) => schema),
      description: `The item, as its own list gives it. ${names
        .map((name) => `For \`${name}\`: \`GET ${kinds[name].list}\``)
        .join(". ")}.`,
    },
  }),
  "with the same `since`",
);

export const activityRoutes: MemberRoute[] = [
  {
    method: "GET",
    path: "/activity",
    operationId: "listActivity",
    summary: "Everything new or edited since a time",
    description: `Everything you can see that was made or last edited since a time, yours and your friends', in one list: live entries, replies, your reactions, your friendships, your Not interested titles, and your agent's recommendations with your notes. Without \`since\`, it returns everything. To read only what's new next time, pass \`nextSince\` as \`since\` then. It reaches back ${activityOverlap / 60_000} minutes before the read began, so that a change still being saved then isn't missed. Items therefore repeat: replace what you have by \`kind\` and \`id\`. It doesn't show what left your view, or an older item that entered it; \`GET /activity/ids\` does.`,
    key: true,
    limit: "key-reads",
    query: [
      parameter("limit"),
      parameter("cursor"),
      {
        ...parameter("since"),
        description:
          "An ISO 8601 time, such as an earlier read's `nextSince`: only items made or last edited at or after it. Leave it out for everything.",
      },
    ],
    errors: { "400": "A `limit`, `cursor`, or `since` that can't be read." },
    response: {
      ...activityPage,
      required: [...activityPage.required, "nextSince"],
      properties: {
        ...activityPage.properties,
        nextSince: time(
          "Pass it as `since` the next time you read, once you have read every page of this one. Every page of one read gives the same time.",
        ),
      },
    },
    run: ({ userId, query }) => activity(userId, query),
  },
  {
    method: "GET",
    path: "/activity/ids",
    operationId: "listActivityIds",
    summary: "The IDs of everything you can see now",
    description:
      "The kind, ID, and time of everything `GET /activity` covers that you can see now. Compare it with your copy: what the copy has and this lacks was deleted or left your view, as after an unfriending or a block, so delete it. What this has and the copy lacks, or holds with another `updatedAt`, such as a new friend's older reviews, you get by reading `GET /activity` with `since` set to the oldest `updatedAt` among it. The list is in order of kind and ID, not time, so an edit while you read its pages hides nothing.",
    key: true,
    limit: "key-reads",
    query: [
      {
        ...parameter("limit"),
        description: `How many items a page holds, from 1 to ${activityIdLimit.toLocaleString("en-US")}.`,
        schema: {
          type: "integer",
          minimum: 1,
          maximum: activityIdLimit,
          default: activityIdLimit,
        },
      },
      parameter("cursor"),
    ],
    errors: { "400": "A `limit` or `cursor` that can't be read." },
    response: pageSchema(object(namedFields), ""),
    run: ({ userId, query }) => activityIds(userId, query),
  },
];
