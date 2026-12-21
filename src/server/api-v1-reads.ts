import type { MemberRoute, QueryParameter, Schema } from "./api-v1";
import {
  blocks,
  entries,
  entryComments,
  friendRequests,
  friends,
  invitations,
  listOwner,
  notInterested,
  oneEntry,
  ownComments,
  ownMentions,
  ownNotifications,
  ownReactions,
  photo,
  profile,
  titleId,
  titleMentions,
  titleState,
  topTen,
} from "./api-v1-data";
import { person, title } from "./api-v1-items";
import { pageParameters, pageSchema, readPage } from "./api-v1-pages";
import {
  getTitle,
  newTitle,
  searchTitles,
  seasonEpisodes,
  titleSeasons,
} from "./catalog";
import { db, settleAll } from "./db";
import { friendsRecommend } from "./friends-recommend";
import { activityEmail } from "./notifications";
import { pushSettings } from "./push";
import { people } from "./relationships";
import { limitNewTitle } from "./request-limits";
import { serviceSettings, streamingServices } from "./streaming-services";
import { watchStatus } from "./title-actions";
import { titleSuggestions } from "./title-suggestions";
import { sharedWantToWatch } from "./watch-together";
import { watchStatuses } from "../shared";

// The member API's reads (docs/data-and-access.md#member-api-reads, issue #901):
// one resource for each kind of data the web and iPhone apps read, built on
// the same services and access rules. Lists take pageParameters and answer a
// page of items; the member's own lists live under /me, and the same lists
// of another member they can see under /people/{username}.

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const nullable = (schema: Schema) => ({ oneOf: [schema, { type: "null" }] });
const list = (item: Schema) => pageSchema(item);
const object = (properties: Record<string, Schema>, description?: string) => ({
  type: "object",
  required: Object.keys(properties),
  ...(description && { description }),
  properties,
});
const time = { type: "string", format: "date-time" };
const createdAt = {
  ...time,
  description: "When it was created, in whole milliseconds.",
};

const invalidPage =
  "A `limit`, `cursor`, `since`, or `until` that can't be read.";
const personMissing =
  "No member has that username, or they and the member can't see each other, as after a block.";
const friendsOnly = "Only the person's friends can read this list.";
const titleMissing = "The title ID names no movie or show.";
const entryMissing =
  "The member can't read the entry, or it doesn't exist or was removed without replies they can read.";

// A list of entries, read whole or one person's.
type PersonList = {
  // The segment after /me or /people/{username}.
  path: string;
  // The operation ID's noun, such as "Reviews".
  name: string;
  // What it lists, after "Your" or "A member's".
  summary: string;
  description: string;
  // What another member's list does for someone who isn't their friend,
  // when anyone who can see the profile reads it; else only friends can.
  forOthers?: string;
  response: Schema;
  // Reads `owner`'s list; `friend` when the member can read their entries.
  read: (
    viewer: string,
    owner: string,
    query: URLSearchParams,
    friend: boolean,
  ) => Promise<unknown>;
};
const entryList = (types?: string[]) => ({
  response: list(ref("Entry")),
  read: (viewer: string, owner: string, query: URLSearchParams) =>
    entries(viewer, { owner, types }, readPage(query)),
});
// A paged item whose times only the owner and their friends get.
const datedForFriends = (properties: Record<string, Schema>) => {
  const item = object(properties);
  return {
    ...item,
    required: item.required.filter(
      (name) => name !== "createdAt" && name !== "updatedAt",
    ),
  };
};
const wholeForOthers = (order: string) =>
  `Anyone else who can see the profile gets it whole, ${order}, as the apps show it: without \`createdAt\` or \`updatedAt\`, with \`nextCursor\` null, and refusing \`cursor\`, \`since\`, and \`until\` with 400.`;
const personLists: PersonList[] = [
  {
    path: "entries",
    name: "Entries",
    summary: "entries",
    description:
      "Every live entry: Recommends, Want to watch, watch statuses, reviews, comments on titles, posts, and top 10 places, as a profile shows them.",
    ...entryList(),
  },
  {
    path: "watch-statuses",
    name: "WatchStatuses",
    summary: "watch statuses",
    description:
      "Each title's current status, Watching, Caught up, Finished, or Stopped, with its last-finished date, as `progress` entries.",
    ...entryList(["progress"]),
  },
  {
    path: "want-to-watch",
    name: "WantToWatch",
    summary: "Want to watch",
    description: "Each title saved to Want to watch, as entries.",
    ...entryList(["want_to_watch"]),
  },
  {
    path: "recommends",
    name: "Recommends",
    summary: "Recommends",
    description: "Each recommended title, as entries.",
    ...entryList(["recommended"]),
  },
  {
    path: "reviews",
    name: "Reviews",
    summary: "reviews",
    description:
      "Each review, with its stars, text, or both. A review counts by its last edit.",
    ...entryList(["review"]),
  },
  {
    path: "discussions",
    name: "Discussions",
    summary: "comments on titles and posts",
    description:
      "Each comment on a title and each post, the discussions their author starts. Their replies are each entry's comments.",
    ...entryList(["comment", "post"]),
  },
  {
    path: "top-ten",
    name: "TopTen",
    summary: "top 10",
    description:
      "Each title in the top 10 with its rank. A place counts by its last change of rank, including when a title above it leaves or moves.",
    forOthers: `Any member who can see the profile can read it; its owner and their friends get it paged and dated. ${wholeForOthers("in rank order")}`,
    response: list(
      datedForFriends({
        title: ref("Title"),
        rank: { type: "integer", minimum: 1, maximum: 10 },
        createdAt: {
          ...time,
          description:
            "When the title joined the top 10. Only its owner and their friends get it.",
        },
        updatedAt: {
          ...time,
          description:
            "When its rank last changed, or when it joined. Only its owner and their friends get it.",
        },
      }),
    ),
    read: (_, owner, query, friend) => topTen(owner, readPage(query), friend),
  },
  {
    path: "friends",
    name: "Friends",
    summary: "friends",
    description:
      "Each friend, by when the friendship began, leaving out anyone you can't see.",
    forOthers: `Any member who can see the profile can read it; its owner and their friends get it paged and dated. ${wholeForOthers("by username")}`,
    response: list(
      datedForFriends({
        person: ref("Person"),
        createdAt: {
          ...time,
          description:
            "When the friendship began. Only the list's owner and their friends get it.",
        },
      }),
    ),
    read: (viewer, owner, query, friend) =>
      friends(viewer, owner, readPage(query), friend),
  },
];
// Each list, as the member's own at /me/... and another member's at
// /people/{username}/....
const personRoutes = personLists.flatMap((entry): MemberRoute[] => [
  {
    method: "GET",
    path: `/me/${entry.path}`,
    operationId: `listMy${entry.name}`,
    summary: `Your ${entry.summary}`,
    description: entry.description,
    key: true,
    limit: "key-reads",
    query: pageParameters as QueryParameter[],
    errors: { "400": invalidPage },
    response: entry.response,
    run: ({ userId, query }) => entry.read(userId, userId, query, true),
  },
  {
    method: "GET",
    path: `/people/{username}/${entry.path}`,
    operationId: `listPerson${entry.name}`,
    summary: `A member's ${entry.summary}`,
    description: `${entry.description} ${entry.forOthers ?? "Only the member's friends, and the member, can read it."}`,
    key: true,
    limit: "key-reads",
    query: pageParameters as QueryParameter[],
    errors: {
      "400": entry.forOthers
        ? `${invalidPage} Or, from someone who isn't the owner's friend, a \`cursor\`, \`since\`, or \`until\`.`
        : invalidPage,
      "404": personMissing,
      ...(!entry.forOthers && { "403": friendsOnly }),
    },
    response: entry.response,
    run: async ({ userId, path, query }) => {
      const owner = await listOwner(userId, path.username, !entry.forOthers);
      return entry.read(userId, owner.userId, query, owner.canRead);
    },
  },
]);

// A list of the member's own that no one else reads.
function ownList(
  path: string,
  operationId: string,
  summary: string,
  description: string,
  item: Schema,
  read: (viewer: string, page: ReturnType<typeof readPage>) => Promise<unknown>,
): MemberRoute {
  return {
    method: "GET",
    path,
    operationId,
    summary,
    description,
    key: true,
    limit: "key-reads",
    query: pageParameters as QueryParameter[],
    errors: { "400": invalidPage },
    response: list(item),
    run: ({ userId, query }) => read(userId, readPage(query)),
  };
}

const settingsSchema = object({
  email: {
    type: "string",
    description: "Where Screenr sends sign-in codes and email.",
  },
  activityEmail: {
    type: "boolean",
    description: "Whether Screenr emails unread notifications.",
  },
  pushNotifications: object(
    {
      friendRequest: { type: "boolean" },
      friendAccepted: { type: "boolean" },
      comment: { type: "boolean" },
      reply: { type: "boolean" },
      friendActivity: { type: "boolean" },
      mention: { type: "boolean" },
    },
    "Which kinds of notification the iPhone app pushes.",
  ),
  streamingServices: {
    type: "array",
    description: "The streaming services the member saved.",
    items: object({ id: { type: "string" }, name: { type: "string" } }),
  },
  countFreeServices: {
    type: "boolean",
    description:
      "Whether free and ad-supported options from any service count as available to the member.",
  },
});

const notificationSchema = object({
  id: { type: "string" },
  kind: {
    enum: [
      "friend_request",
      "friend_accepted",
      "comment",
      "reply",
      "friend_activity",
      "mention",
    ],
  },
  actor: ref("Person"),
  message: {
    type: "string",
    description:
      "The notification as the apps show it, such as “Maya replied to your comment about Severance.”",
  },
  title: nullable(ref("Title")),
  entryId: {
    type: ["string", "null"],
    description:
      "The entry it is about, or null for a friend request or friendship.",
  },
  commentId: {
    type: ["string", "null"],
    description: "The reply it is about, or null.",
  },
  read: {
    type: "boolean",
    description:
      "Whether you read it, as of this read. Reading it isn't an edit, so `since` doesn't select it again.",
  },
  createdAt,
});

const ownRoutes: MemberRoute[] = [
  {
    method: "GET",
    path: "/me/settings",
    operationId: "getMySettings",
    summary: "Your settings",
    description:
      "Your email address and notification and streaming service settings, as Account shows them. Sign-in methods and API keys stay in the apps.",
    key: true,
    limit: "key-reads",
    response: settingsSchema,
    run: async ({ userId }) => {
      const [email, activity, push, services] = await settleAll([
        db.query<{ email: string }>('SELECT email FROM "user" WHERE id=$1', [
          userId,
        ]),
        activityEmail(userId),
        pushSettings(userId),
        serviceSettings(userId),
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
    },
  },
  ownList(
    "/me/not-interested",
    "listMyNotInterested",
    "Your Not interested titles",
    "Each title you marked Not interested, which only you can see.",
    object({ title: ref("Title"), createdAt }),
    notInterested,
  ),
  ownList(
    "/me/comments",
    "listMyComments",
    "Your replies",
    "Each reply you wrote that you can still read, on entries of yours and your friends'.",
    ref("Comment"),
    ownComments,
  ),
  ownList(
    "/me/reactions",
    "listMyReactions",
    "Your reactions",
    "Each reaction you gave to an entry or reply that you can still read. A reaction counts by its last change of kind.",
    ref("Reaction"),
    ownReactions,
  ),
  ownList(
    "/me/mentions",
    "listMyMentions",
    "Where you're mentioned",
    "Each review, comment, post, or reply that mentions you with @ and that you can read, by when its text was last saved, so a review's edit moves it.",
    ref("Mention"),
    ownMentions,
  ),
  ownList(
    "/me/notifications",
    "listMyNotifications",
    "Your notifications",
    "Each notification you can still see, as the apps' bell shows it. Reading this list marks nothing read.",
    notificationSchema,
    ownNotifications,
  ),
  ownList(
    "/me/friend-requests",
    "listMyFriendRequests",
    "Your friend requests",
    "Each pending friend request you sent or received.",
    object({
      person: ref("Person"),
      direction: { enum: ["incoming", "outgoing"] },
      createdAt,
    }),
    friendRequests,
  ),
  ownList(
    "/me/blocks",
    "listMyBlocks",
    "People you blocked",
    "Each person you blocked, by when you blocked them.",
    object({ person: ref("Person"), createdAt }),
    blocks,
  ),
  ownList(
    "/me/invitations",
    "listMyInvitations",
    "Your invitations",
    "Each invitation link of yours that someone can still use, with who joined through it.",
    object({
      id: { type: "string" },
      url: {
        type: "string",
        description: "The link to share, which lets someone join Screenr.",
      },
      maxUses: { type: "integer" },
      uses: {
        type: "integer",
        description:
          "How many joined through it, as of this read. A join isn't an edit, so `since` doesn't select it again.",
      },
      expiresAt: time,
      joined: { type: "array", items: ref("Person") },
      createdAt,
    }),
    invitations,
  ),
];

const seasonsLimit =
  "Draws on the member's season and episode limit, which the apps' discussion composer shares.";
const catalogList = (item: Schema) =>
  object({ items: { type: "array", items: item } });
const numbered = object({
  number: { type: "integer" },
  name: { type: "string" },
});

const sharedRoutes: MemberRoute[] = [
  {
    method: "GET",
    path: "/feed",
    operationId: "listFeed",
    summary: "The friends feed",
    description:
      "Every live entry of yours and your friends', as the friends feed shows them.",
    key: true,
    limit: "key-reads",
    query: pageParameters as QueryParameter[],
    errors: { "400": invalidPage },
    response: list(ref("Entry")),
    run: ({ userId, query }) => entries(userId, {}, readPage(query)),
  },
  {
    method: "GET",
    path: "/people/{username}",
    operationId: "getPerson",
    summary: "A member's profile",
    description:
      "A member's profile and how they and you are connected. Any member can read it unless one of you blocked the other.",
    key: true,
    limit: "key-reads",
    errors: { "404": personMissing },
    response: {
      type: "object",
      required: [
        "userId",
        "username",
        "displayName",
        "friendship",
        "canRead",
        "activityNotifications",
      ],
      properties: {
        userId: { type: "string" },
        username: { type: "string" },
        displayName: { type: "string" },
        friendship: {
          enum: ["self", "friends", "request_sent", "request_received", "none"],
        },
        canRead: {
          type: "boolean",
          description:
            "Whether you can read their entries, as you and your friends can.",
        },
        activityNotifications: {
          type: "boolean",
          description:
            "Whether you get notifications about this friend's activity.",
        },
      },
    },
    run: ({ userId, path }) => profile(userId, path.username),
  },
  {
    method: "GET",
    path: "/people/{username}/photo",
    operationId: "getPersonPhoto",
    summary: "A member's photo",
    description:
      "A member's profile photo, as a JPEG, PNG, or WebP image of at most 200 KB. Any member can read it unless one of you blocked the other.",
    key: true,
    limit: "key-reads",
    errors: { "404": `${personMissing} Or they have no photo.` },
    image: true,
    response: { type: "string", format: "binary" },
    run: ({ userId, path }) => photo(userId, path.username),
  },
  {
    method: "GET",
    path: "/entries/{entry}",
    operationId: "getEntry",
    summary: "An entry",
    description:
      "One entry you can read. One that its author withdrew or removed stays readable, with `active` false, while it has replies you can read.",
    key: true,
    limit: "key-reads",
    errors: { "404": entryMissing },
    response: ref("Entry"),
    run: ({ userId, path }) => oneEntry(userId, path.entry),
  },
  {
    method: "GET",
    path: "/entries/{entry}/comments",
    operationId: "listEntryComments",
    summary: "An entry's replies",
    description:
      "Each reply to an entry that you can read, leaving out removed replies and those of people who no longer take part.",
    key: true,
    limit: "key-reads",
    query: pageParameters as QueryParameter[],
    errors: { "400": invalidPage, "404": entryMissing },
    response: list(ref("Comment")),
    run: ({ userId, path, query }) =>
      entryComments(userId, path.entry, readPage(query)),
  },
  {
    method: "GET",
    path: "/titles/{title}",
    operationId: "getTitle",
    summary: "A title",
    description:
      "A movie or show with your own status, Recommend, and top 10 place for it. A title Screenr hasn't stored yet draws on your limit for new title pages.",
    key: true,
    limit: "key-reads",
    errors: { "404": titleMissing },
    response: {
      allOf: [
        ref("Title"),
        object({
          viewer: object(
            {
              status: {
                enum: [...watchStatuses, null],
                description:
                  "Your status: Want to watch, a watch status, Not interested, or none.",
              },
              finishedOn: { type: ["string", "null"], format: "date" },
              recommended: { type: "boolean" },
              topTenRank: { type: ["integer", "null"] },
            },
            "Your own state for the title.",
          ),
        }),
      ],
    },
    run: async ({ userId, path }) => {
      const id = titleId(path.title);
      if (await newTitle(id)) limitNewTitle(userId);
      const [stored, status, state] = await settleAll([
        getTitle(id),
        watchStatus(userId, id),
        titleState(userId, id),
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
    },
  },
  {
    method: "GET",
    path: "/titles/{title}/entries",
    operationId: "listTitleEntries",
    summary: "A title's entries",
    description:
      "Every live entry about the title from you and your friends, as its page shows them.",
    key: true,
    limit: "key-reads",
    query: pageParameters as QueryParameter[],
    errors: { "400": invalidPage, "404": titleMissing },
    response: list(ref("Entry")),
    run: ({ userId, path, query }) =>
      entries(userId, { title: titleId(path.title) }, readPage(query)),
  },
  {
    method: "GET",
    path: "/titles/{title}/mentions",
    operationId: "listTitleMentions",
    summary: "Where a title is mentioned",
    description:
      "Each comment, post, review, or reply about something else that mentions the title with # and that you can read, as its page's mentioned-in cards show them. Each counts by when it first mentioned the title, which a review's later edits keep, so its `excerpt` and `spoiler` are as of this read; the reviews lists count a review's edits.",
    key: true,
    limit: "key-reads",
    query: pageParameters as QueryParameter[],
    errors: { "400": invalidPage, "404": titleMissing },
    response: list(
      object({
        id: {
          type: "string",
          description: "The entry's ID, or the reply's.",
        },
        type: { enum: ["comment", "post", "review", "reply"] },
        entryId: { type: "string" },
        author: ref("Person"),
        title: nullable(ref("Title")),
        excerpt: {
          type: "string",
          description:
            "Its text on one line, at most 160 characters, as of this read.",
        },
        spoiler: {
          type: "boolean",
          description:
            "Whether a spoiler flag on it, its entry, or a review in its entry's card covers it, as of this read.",
        },
        createdAt: {
          ...time,
          description:
            "When it first mentioned the title, which a review's later edits keep.",
        },
      }),
    ),
    run: ({ userId, path, query }) =>
      titleMentions(userId, path.title, readPage(query)),
  },
  {
    method: "GET",
    path: "/titles/{title}/seasons",
    operationId: "listSeasons",
    summary: "A show's seasons",
    description: `TMDB's seasons of a show, without specials, which a comment can name. ${seasonsLimit}`,
    key: true,
    limit: "seasons",
    errors: { "404": "The title names no show." },
    response: catalogList(numbered),
    run: async ({ path }) => ({ items: await titleSeasons(path.title) }),
  },
  {
    method: "GET",
    path: "/titles/{title}/seasons/{season}/episodes",
    operationId: "listEpisodes",
    summary: "A season's episodes",
    description: `TMDB's episodes of a season, which a comment can name. ${seasonsLimit}`,
    key: true,
    limit: "seasons",
    errors: {
      "400": "The season isn't a positive number.",
      "404": "The title names no show.",
    },
    response: catalogList(numbered),
    run: async ({ path }) => ({
      items: await seasonEpisodes(
        path.title,
        /^\d+$/.test(path.season) ? Number(path.season) : NaN,
      ),
    }),
  },
  {
    method: "GET",
    path: "/search",
    operationId: "searchTitles",
    summary: "Search titles",
    description:
      "TMDB's movies and shows matching `q`, best match first. It draws on the member's search limit.",
    key: true,
    limit: "search",
    query: [
      {
        name: "q",
        in: "query",
        required: true,
        description:
          "The text to search for, at most 120 characters. Fewer than two characters find nothing.",
        schema: { type: "string", maxLength: 120 },
      },
    ],
    errors: { "400": "The search is over 120 characters." },
    response: catalogList(ref("Title")),
    run: async ({ query }) => ({
      items: (await searchTitles(query.get("q") ?? "")).map(title),
    }),
  },
];

// A friend whom a ranked list names, by name alone.
const named = object({
  username: { type: "string" },
  displayName: { type: "string" },
});
const nameOf = (row: { username: string; display_name: string }) => ({
  username: row.username,
  displayName: row.display_name,
});
const ranked = {
  ...named,
  required: [...named.required, "rank"],
  properties: {
    ...named.properties,
    rank: {
      type: ["integer", "null"],
      description: "Their top 10 rank for the title, or null.",
    },
  },
};
const rankedOf = (row: {
  username: string;
  display_name: string;
  rank: number | null;
}) => ({ ...nameOf(row), rank: row.rank });
const rankedNote =
  "It ranks what the lists hold rather than listing dated items, so it holds at most 50 and takes no page or dates.";

// The rankings the apps compute from what friends save.
const rankingRoutes: MemberRoute[] = [
  {
    method: "GET",
    path: "/me/friends-recommend",
    operationId: "listFriendsRecommend",
    summary: "Titles your friends recommend",
    description: `Find a title's Friends recommend: the titles your friends recommend, ranked by how many do and their top 10 ranks, leaving out your Not interested titles. ${rankedNote}`,
    key: true,
    limit: "key-reads",
    response: catalogList(
      object({
        title: ref("Title"),
        recommendedBy: {
          type: "array",
          description:
            "The friends who recommend it: top 10 recommenders first, best rank first.",
          items: ranked,
        },
      }),
    ),
    run: async ({ userId }) => ({
      items: (await friendsRecommend(userId)).titles.map((row) => ({
        title: title(row),
        recommendedBy: row.recommended_by.map(rankedOf),
      })),
    }),
  },
  {
    method: "GET",
    path: "/me/title-suggestions",
    operationId: "listTitleSuggestions",
    summary: "Title suggestions",
    description: `Find a title's suggestions: titles your friends, and friends of your friends, recommend, want to watch, or are watching, which you haven't saved. Friends of friends count only by number, never by name, and only when at least three share a title. ${rankedNote}`,
    key: true,
    limit: "key-reads",
    response: catalogList(
      object({
        title: ref("Title"),
        recommendedBy: { type: "array", items: ranked },
        wantedBy: { type: "array", items: named },
        watchingBy: { type: "array", items: named },
        friendsOfFriends: object(
          {
            recommended: { type: "integer" },
            wanted: { type: "integer" },
            watching: { type: "integer" },
          },
          "How many friends of friends recommend it, want to watch it, or are watching it.",
        ),
      }),
    ),
    run: async ({ userId }) => ({
      items: (await titleSuggestions(userId)).map((row) => ({
        title: title(row),
        recommendedBy: row.recommended_by.map(rankedOf),
        wantedBy: row.wanted_by.map(nameOf),
        watchingBy: row.watching_by.map(nameOf),
        friendsOfFriends: {
          recommended: row.second_degree_recommended,
          wanted: row.second_degree_wanted,
          watching: row.second_degree_watching,
        },
      })),
    }),
  },
  {
    method: "GET",
    path: "/me/people-suggestions",
    operationId: "listPeopleSuggestions",
    summary: "People you may know",
    description:
      "Friends of your friends who aren't your friends and haven't a pending request with you, most mutual friends first.",
    key: true,
    limit: "key-reads",
    response: catalogList(
      object({
        person: ref("Person"),
        mutualFriends: { type: "array", items: ref("Person") },
      }),
    ),
    run: async ({ userId }) => ({
      items: (await people(userId)).suggestions.map((row) => ({
        person: person(row),
        mutualFriends: row.mutual_friends.map(person),
      })),
    }),
  },
  {
    method: "GET",
    path: "/people/{username}/watch-together",
    operationId: "listWatchTogether",
    summary: "Titles to watch together",
    description:
      "Watch together: every title you and a friend both want to watch, newest shared first, whether at home or in theaters. It isn't paginated.",
    key: true,
    limit: "key-reads",
    errors: { "403": friendsOnly, "404": personMissing },
    response: catalogList(ref("Title")),
    run: async ({ userId, path }) => {
      await listOwner(userId, path.username, true);
      const { titles } = await sharedWantToWatch(userId, [path.username]);
      return { items: titles.map(title) };
    },
  },
];

export const readRoutes: MemberRoute[] = [
  ...ownRoutes,
  ...rankingRoutes,
  ...personRoutes,
  ...sharedRoutes,
];
