import { renderMentions, type MentionRef } from "./mention-text";
import { reactionKinds, watchStatuses, type ReactionSummary } from "../shared";

// The shapes of the member API's items (docs/data-and-access.md#member-api-reads):
// each one's JSON Schema, which the OpenAPI description shares as a
// component, beside the function that builds it from a database row, so the
// two change together. Names are camelCase; values, such as statuses and
// kinds, are the app's.

type Schema = Record<string, unknown>;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const nullable = (schema: Schema) => ({ oneOf: [schema, { type: "null" }] });
const time = (description: string) => ({
  type: "string",
  format: "date-time",
  description,
});
const createdAt = time("When it was created, in whole milliseconds.");
const updatedAt = time(
  "When it was last edited, or its creation time until then, in whole milliseconds. Lists' `since` and `until` count it by this time.",
);
const id = (description: string) => ({ type: "string", description });

// A time from the database, which reads select in whole milliseconds.
const iso = (value: Date | string) => new Date(value).toISOString();

// A member as the API names them, from a row's user_id, username, and
// display_name.
export type PersonRow = {
  user_id: string;
  username: string;
  display_name: string;
};
export const person = (row: PersonRow) => ({
  userId: row.user_id,
  username: row.username,
  displayName: row.display_name,
});
// A row's person as one JSON column, from the profile `table`.
export const personJson = (table: string) =>
  `jsonb_build_object('user_id',${table}.user_id,'username',${table}.username,'display_name',${table}.display_name)`;

// A movie or show as the API names it: Screenr's title ID with the few TMDB
// details that identify it. Scripts read the rest from TMDB by its ID under
// their own TMDB terms, since TMDB's API terms let Screenr show its catalog
// to members but not license it on (https://www.themoviedb.org/api-terms-of-use).
export type TitleRow = {
  id: string;
  name: string;
  kind: "movie" | "tv";
  release_date: string;
};
export const title = (row: TitleRow) => ({
  id: row.id,
  name: row.name,
  year: /^\d{4}/.test(row.release_date)
    ? Number(row.release_date.slice(0, 4))
    : null,
  kind: row.kind,
  tmdbId: Number(row.id.slice(row.id.indexOf(":") + 1)),
});
export const optionalTitle = (row: TitleRow | null) => row && title(row);
// A row's title as one JSON column, or null, from the title `table`.
export const titleJson = (table: string) =>
  `CASE WHEN ${table}.id IS NULL THEN NULL ELSE jsonb_build_object('id',${table}.id,'name',${table}.name,'kind',${table}.kind,'release_date',${table}.release_date) END`;

// Text with its mentions, as the app shows it to the member: a friend's
// current display name, or a title's name, at each mention they can follow.
const text = (body: string, refs: MentionRef[]) => renderMentions(body, refs);

// Each kind of reaction, with who gave it as the API names them.
const reactionsOf = (rows: ReactionSummary[]) =>
  rows.map(({ people, ...reaction }) => ({
    ...reaction,
    people: people.map(({ userId, username, displayName }) => ({
      userId,
      username,
      displayName,
    })),
  }));

// A feed entry: a Recommend, Want to watch, watch status, review, title
// comment, post, or top 10 place, as the friends feed, profiles, and title
// pages list them, each apart rather than in combined cards.
export type EntryRow = {
  id: string;
  type: string;
  active: boolean;
  author: PersonRow;
  title: TitleRow | null;
  status: string | null;
  finished_on: string | null;
  rating: number | null;
  body: string | null;
  spoiler: boolean;
  season: number | null;
  episode: number | null;
  top_ten_rank: number | null;
  mentions: MentionRef[];
  comment_count: number;
  reactions: ReactionSummary[];
  created_at: Date;
  updated_at: Date | null;
};
export function entry(row: EntryRow) {
  const written = () =>
    row.body === null
      ? { body: null, mentions: [] }
      : text(row.body, row.mentions);
  return {
    id: row.id,
    type: row.type,
    active: row.active,
    author: person(row.author),
    title: optionalTitle(row.title),
    ...(row.type === "progress" && {
      status: row.status,
      finishedOn: row.finished_on,
    }),
    ...(row.type === "review" && {
      rating: row.rating,
      ...written(),
      spoiler: row.spoiler,
    }),
    ...((row.type === "comment" || row.type === "post") && {
      ...written(),
      spoiler: row.spoiler,
    }),
    ...(row.type === "comment" && {
      season: row.season,
      episode: row.episode,
    }),
    ...(row.type === "top_ten" && { rank: row.top_ten_rank }),
    commentCount: row.comment_count,
    reactions: reactionsOf(row.reactions),
    createdAt: iso(row.created_at),
    ...(row.updated_at && { updatedAt: iso(row.updated_at) }),
  };
}

// A reply to an entry.
export type CommentRow = {
  id: string;
  entry_id: string;
  root_id: string | null;
  author: PersonRow;
  addressed: PersonRow | null;
  body: string;
  spoiler: boolean;
  mentions: MentionRef[];
  reactions: ReactionSummary[];
  created_at: Date;
};
export const comment = (row: CommentRow) => ({
  id: row.id,
  entryId: row.entry_id,
  rootId: row.root_id,
  author: person(row.author),
  addressedTo: row.addressed && person(row.addressed),
  ...text(row.body, row.mentions),
  spoiler: row.spoiler,
  reactions: reactionsOf(row.reactions),
  createdAt: iso(row.created_at),
});

// The member's own reaction to an entry or a reply.
export type ReactionRow = {
  entry_id: string;
  comment_id: string | null;
  kind: string;
  created_at: Date;
  updated_at: Date;
};
export const reaction = (row: ReactionRow) => ({
  entryId: row.entry_id,
  commentId: row.comment_id,
  kind: row.kind,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

// Where someone mentioned the member: an entry's text or a reply.
export type MentionRow = {
  entry_id: string;
  comment_id: string | null;
  author: PersonRow;
  title: TitleRow | null;
  body: string;
  spoiler: boolean;
  mentions: MentionRef[];
  created_at: Date;
};
export const mention = (row: MentionRow) => ({
  entryId: row.entry_id,
  commentId: row.comment_id,
  author: person(row.author),
  title: optionalTitle(row.title),
  ...text(row.body, row.mentions),
  spoiler: row.spoiler,
  createdAt: iso(row.created_at),
});

// The member's own status, Recommend, and rating for a title, which an
// agent's recommendation carries as of the read.
export type TitleAnswer = {
  status: string | null;
  recommended: boolean;
  rating: number | null;
};
// A title the member's agent recommends to them (docs/for-you.md).
export type RecommendationRow = {
  id: string;
  title: TitleRow;
  source: string;
  reason: string | null;
  state: string;
  note: string | null;
  viewer: TitleAnswer;
  created_at: Date;
  updated_at: Date;
  ended_at: Date | null;
};
export const recommendation = (row: RecommendationRow) => ({
  id: row.id,
  title: title(row.title),
  source: row.source,
  reason: row.reason,
  state: row.state,
  note: row.note,
  viewer: row.viewer,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
  endedAt: row.ended_at && iso(row.ended_at),
});

// Every component schema, by name.
const person_ = {
  type: "object",
  required: ["userId", "username", "displayName"],
  properties: {
    userId: id("The member's ID, which never changes."),
    username: {
      type: "string",
      description: "Their username, which they can change.",
    },
    displayName: {
      type: "string",
      description: "The name they show in Screenr.",
    },
  },
};
const mentions = {
  type: "array",
  description:
    "Each friend or title the text mentions that the member can follow, at its place in `body`, as UTF-16 code-unit offsets.",
  items: {
    type: "object",
    required: ["type", "start", "length"],
    properties: {
      type: { enum: ["member", "title"] },
      start: { type: "integer" },
      length: { type: "integer" },
      userId: { type: "string", description: "A member mention's member." },
      username: { type: "string" },
      titleId: { type: "string", description: "A title mention's title." },
    },
  },
};
const reactions = {
  type: "array",
  description:
    "Each kind of reaction from people taking part, with how many, whether the member is one of them, and who they are.",
  items: {
    type: "object",
    required: ["kind", "count", "reacted", "people"],
    properties: {
      kind: { enum: reactionKinds },
      count: { type: "integer" },
      reacted: { type: "boolean" },
      people: {
        type: "array",
        description:
          "Everyone it counts, from the latest to choose it. A friend's friends can be among them.",
        items: ref("Person"),
      },
    },
  },
};
export const titleAnswer = {
  type: "object",
  required: ["status", "recommended", "rating"],
  description:
    "Your own status, Recommend, and rating for the title, as of this read. Changing one isn't an edit, so `since` doesn't select the recommendation again.",
  properties: {
    status: {
      enum: [...watchStatuses, null],
      description:
        "Your status: Want to watch, a watch status, Not interested, or none.",
    },
    recommended: { type: "boolean" },
    rating: {
      type: ["integer", "null"],
      minimum: 1,
      maximum: 5,
      description: "The stars of your review.",
    },
  },
};
const reactionKind = { enum: reactionKinds };
export const itemSchemas: Record<string, Schema> = {
  Person: person_,
  Title: {
    type: "object",
    required: ["id", "name", "year", "kind", "tmdbId"],
    description:
      "A movie or show. Its details come from TMDB, which this API uses but which doesn't endorse or certify it; read more about a title from TMDB by its `tmdbId`.",
    properties: {
      id: id("Screenr's title ID, such as `movie:603` or `tv:1396`."),
      name: { type: "string" },
      year: {
        type: ["integer", "null"],
        description: "The year of its release or first air date.",
      },
      kind: { enum: ["movie", "tv"] },
      tmdbId: { type: "integer", description: "Its TMDB movie or TV ID." },
    },
  },
  Entry: {
    type: "object",
    required: [
      "id",
      "type",
      "active",
      "author",
      "title",
      "commentCount",
      "reactions",
      "createdAt",
    ],
    description:
      "One of a member's entries, which the friends feed, profiles, and title pages show: `recommended`, `want_to_watch`, `progress` (a watch status), `review`, `comment` (a comment on a title), `post` (a post without a title), or `top_ten` (a place in their top 10 as it entered or last moved). The app combines an author's close-together entries for a title into one card; the API lists each apart.",
    properties: {
      id: id("The entry's ID."),
      type: {
        enum: [
          "recommended",
          "want_to_watch",
          "progress",
          "review",
          "comment",
          "post",
          "top_ten",
          "earlier",
        ],
        description:
          "`earlier` holds replies from before entries had kinds; only reading one entry returns it.",
      },
      active: {
        type: "boolean",
        description:
          "False when its author withdrew or removed it, which only reading one entry with replies the member can read returns. Lists hold live entries.",
      },
      author: ref("Person"),
      title: nullable(ref("Title")),
      status: {
        enum: ["watching", "caught_up", "finished", "stopped"],
        description: "A `progress` entry's status.",
      },
      finishedOn: {
        type: ["string", "null"],
        format: "date",
        description: "A `progress` entry's last-finished date.",
      },
      rating: {
        type: ["integer", "null"],
        minimum: 1,
        maximum: 5,
        description: "A review's stars.",
      },
      body: {
        type: ["string", "null"],
        description: "A review's, comment's, or post's text.",
      },
      mentions,
      spoiler: {
        type: "boolean",
        description:
          "Whether its author marked a review, comment, or post as a spoiler, which covers its replies too.",
      },
      season: {
        type: ["integer", "null"],
        description: "A comment's season of a show.",
      },
      episode: {
        type: ["integer", "null"],
        description: "A comment's episode of its season.",
      },
      rank: {
        type: "integer",
        description: "A `top_ten` entry's rank as it entered or last moved.",
      },
      commentCount: {
        type: "integer",
        description: "How many of its replies the member can read.",
      },
      reactions,
      createdAt,
      updatedAt: {
        ...updatedAt,
        description: `${updatedAt.description} A comment or post can't be edited and has none. A Recommend, Want to watch, or top 10 entry changes when it turns on again or moves.`,
      },
    },
  },
  Comment: {
    type: "object",
    required: [
      "id",
      "entryId",
      "rootId",
      "author",
      "addressedTo",
      "body",
      "mentions",
      "spoiler",
      "reactions",
      "createdAt",
    ],
    description: "A reply to an entry. Replies can't be edited.",
    properties: {
      id: id("The reply's ID."),
      entryId: id("The entry it replies to."),
      rootId: {
        type: ["string", "null"],
        description:
          "The reply that starts its thread, or null when it starts one.",
      },
      author: ref("Person"),
      addressedTo: nullable(ref("Person")),
      body: { type: "string" },
      mentions,
      spoiler: { type: "boolean" },
      reactions,
      createdAt,
    },
  },
  Reaction: {
    type: "object",
    required: ["entryId", "commentId", "kind", "createdAt", "updatedAt"],
    properties: {
      entryId: id("The entry reacted to, or the entry of the reply."),
      commentId: {
        type: ["string", "null"],
        description: "The reply reacted to, or null for the entry itself.",
      },
      kind: reactionKind,
      createdAt,
      updatedAt,
    },
  },
  Mention: {
    type: "object",
    required: [
      "entryId",
      "commentId",
      "author",
      "title",
      "body",
      "mentions",
      "spoiler",
      "createdAt",
    ],
    description:
      "A review, comment, post, or reply that mentions the member with @.",
    properties: {
      entryId: id("The entry, or the entry of the reply."),
      commentId: {
        type: ["string", "null"],
        description: "The reply, or null for the entry's own text.",
      },
      author: ref("Person"),
      title: nullable(ref("Title")),
      body: { type: "string" },
      mentions,
      spoiler: { type: "boolean" },
      createdAt: time(
        "When its text was last saved mentioning the member: a reply's, comment's, or post's creation, or a review's last save.",
      ),
    },
  },
  Recommendation: {
    type: "object",
    required: [
      "id",
      "title",
      "source",
      "reason",
      "state",
      "note",
      "viewer",
      "createdAt",
      "updatedAt",
      "endedAt",
    ],
    description:
      "A title that your own AI agent recommends to you, which only you and your key can read.",
    properties: {
      id: id("The recommendation's ID."),
      title: ref("Title"),
      source: {
        enum: ["agent"],
        description: "What made it: an agent, through this API.",
      },
      reason: {
        type: ["string", "null"],
        description: "The agent's reason, as plain text, or null for none.",
      },
      state: {
        enum: ["waiting", "dismissed", "withdrawn"],
        description:
          "`waiting` while it's in your list, until you dismiss it in an app or the agent withdraws it. Nothing else takes it out, such as a status, Recommend, rating, or review of its title.",
      },
      note: {
        type: ["string", "null"],
        description:
          "What you wrote about it in an app, or null for nothing. You can write, change, or remove it at any time, once it's past too.",
      },
      viewer: titleAnswer,
      createdAt,
      updatedAt: {
        ...updatedAt,
        description: `${updatedAt.description} A change to its reason, note, or state is an edit.`,
      },
      endedAt: {
        type: ["string", "null"],
        format: "date-time",
        description:
          "When it was dismissed or withdrawn, in whole milliseconds, or null while it waits.",
      },
    },
  },
};
