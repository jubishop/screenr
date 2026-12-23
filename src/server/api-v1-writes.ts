import type { MemberRequest, MemberRoute, Schema } from "./api-v1";
import {
  blockTarget,
  isReplyTo,
  memberSettings,
  oneBlock,
  oneComment,
  oneEntry,
  oneInvitation,
  oneNotification,
  oneReaction,
  personId,
  profile,
  titleId,
  titleWithViewer,
  topTenPlace,
} from "./api-v1-data";
import { person } from "./api-v1-items";
import {
  blockSchema,
  invitationSchema,
  notificationSchema,
  profileSchema,
  settingsSchema,
  titleStateSchema,
  topTenPlaceSchema,
} from "./api-v1-reads";
import { ensureTitle } from "./catalog";
import {
  addComment,
  createDiscussionPost,
  createTitleComment,
  removeComment,
} from "./comments";
import { AppError, isUuid, transaction } from "./db";
import { saveActivityNotifications } from "./friend-activity";
import { createInvitation, revokeInvitation } from "./invitations";
import {
  activityEmailChoice,
  readAllNotifications,
  readNotification,
  writeActivityEmail,
} from "./notifications";
import {
  chooseGooglePhoto,
  photoLimit,
  removePhoto,
  uploadPhoto,
} from "./photos";
import { updateDisplayName, updateProfile, updateUsername } from "./profiles";
import { pushSettingChanges, savePushSettings } from "./push";
import { setReaction } from "./reactions";
import { changeRelationship } from "./relationships";
import { reportContent } from "./reports";
import { removeReview, saveReview } from "./reviews";
import { serviceChoice, writeServices } from "./streaming-services";
import {
  setFinishedDate,
  unrecordedSave,
  updateTitleActivity,
  updateTopTen,
  updateWatchStatus,
} from "./title-actions";
import {
  displayNameLimit,
  reactionOptions,
  reportNoteLimit,
  reportReasons,
  usernameLimit,
  watchStatuses,
  writingLimit,
} from "../shared";

// The member API's writes (docs/data-and-access.md#member-api-writes, issue
// #902): one for each change a member makes in the web and iPhone apps,
// apart from the account control that stays in the apps
// (docs/member-api.md#account-control-stays-in-the-apps). Each runs through
// the services the apps' actions do, with the same arguments, so the same
// checks, write lock, notifications, emails, and pushes follow, and draws on
// the `writes` limit the apps' changes share. Only a Want to watch save's
// surface differs: `unrecordedSave`, so it records no save in usage
// telemetry (docs/usage-telemetry.md#save-attribution). Each answers with
// what it changed, in the shape the reads use, or 204 when nothing is left
// to show.

export const ref = (name: string) => ({
  $ref: `#/components/schemas/${name}`,
});
// A JSON request body's object, with the fields a request must send.
export const fields = (
  properties: Record<string, Schema>,
  required: string[] = [],
) => ({
  type: "object",
  ...(required.length && { required }),
  properties,
});
// A write a member's key makes, which draws on the limit the apps' changes
// share.
export const write = (
  route: Omit<MemberRoute, "key" | "limit">,
): MemberRoute => ({
  key: true,
  limit: "writes",
  ...route,
});

const titleMissing = "The title ID names no movie or show.";
const entryMissing =
  "The member can't read the entry, or it doesn't exist or was removed.";
const replyMissing =
  "The reply isn't one the member can read on that entry, or it doesn't exist.";
const personMissing =
  "No member has that username, or they and the member can't see each other, as after a block.";
const characters = (limit: number) =>
  `1 to ${limit.toLocaleString("en-US")} characters`;

// The title a route's path names, stored first if it never was, as the
// apps' changes store it.
const storedTitle = ({ path }: MemberRequest) =>
  ensureTitle(titleId(path.title));

const text = (what: string) => ({
  type: "string",
  description: `${what}, ${characters(writingLimit)}, without words Screenr doesn't allow.`,
});
const spoiler = {
  type: "boolean",
  description:
    "Whether it gives away the story, which hides its text and its replies' until a reader reveals them.",
};
const mentions = {
  type: "array",
  description:
    "Each friend or title that `body` mentions, at most 50, placed in `body` by UTF-16 code-unit offsets without overlaps, as the reads' `mentions` are. The saved text puts the friend's display name or the title's name in the mention's place. A mention of someone who can't be mentioned there, or of a title you haven't saved, rated, or discussed, stays plain text.",
  items: {
    type: "object",
    required: ["type", "start", "length"],
    properties: {
      type: { enum: ["member", "title"] },
      start: { type: "integer", minimum: 0 },
      length: { type: "integer", minimum: 1 },
      userId: { type: "string", description: "A member mention's friend." },
      titleId: { type: "string", description: "A title mention's title." },
    },
  },
};
const finishedOn = {
  type: ["string", "null"],
  format: "date",
  description:
    "The date you finished it, from 1900 through today, or null for none.",
};
const kind = {
  enum: reactionOptions.map((option) => option.kind),
  description: "The reaction, which replaces any you gave before.",
};

const titleState = {
  response: titleStateSchema,
  errors: { "404": titleMissing },
};
// The title routes: the member's own status, Recommend, Want to watch, and
// review for a title, each answering with the title and their state for it.
const titleRoutes: MemberRoute[] = [
  write({
    method: "PUT",
    path: "/titles/{title}/status",
    operationId: "setStatus",
    summary: "Set your status for a title",
    description:
      "Sets your one status for a movie or show, replacing any other: Want to watch, Watching, Caught up (shows only), Finished, Stopped, or Not interested, which only you see. Want to watch and Not interested withdraw your Recommend and top 10 place. Choosing Finished records the date you finished, today in Pacific time unless you name one, and choosing your current status changes nothing.",
    body: fields(
      {
        status: { enum: [...watchStatuses] },
        finishedOn: {
          ...finishedOn,
          description: "With Finished, the date you finished it.",
        },
      },
      ["status"],
    ),
    ...titleState,
    errors: {
      "400":
        "The status isn't one of these, Caught up is for a movie, or a `finishedOn` isn't a date from 1900 through today or comes without Finished.",
      ...titleState.errors,
    },
    run: async (request) => {
      const id = await storedTitle(request);
      await updateWatchStatus(
        request.userId,
        id,
        // A null status would clear it, which DELETE does.
        request.body.status ?? undefined,
        request.body.finishedOn,
        unrecordedSave,
      );
      return titleWithViewer(request.userId, id);
    },
  }),
  write({
    method: "PATCH",
    path: "/titles/{title}/status",
    operationId: "setFinishedDate",
    summary: "Change the date you finished a title",
    description:
      "Changes or clears the date you last finished a title, without moving your status in the feeds. Only a current watch status has a date.",
    body: fields({ finishedOn }, ["finishedOn"]),
    ...titleState,
    errors: {
      "400":
        "You have no watch status for the title, or the date isn't one from 1900 through today.",
      ...titleState.errors,
    },
    run: async (request) => {
      const id = await storedTitle(request);
      await setFinishedDate(request.userId, id, request.body.finishedOn);
      return titleWithViewer(request.userId, id);
    },
  }),
  write({
    method: "DELETE",
    path: "/titles/{title}/status",
    operationId: "clearStatus",
    summary: "Clear your status for a title",
    description:
      "Clears your status for a title, whichever it is. A watch status's entry keeps its replies.",
    ...titleState,
    run: async (request) => {
      const id = await storedTitle(request);
      await updateWatchStatus(request.userId, id, null);
      return titleWithViewer(request.userId, id);
    },
  }),
  ...(
    [
      [
        "recommend",
        "recommended",
        "Recommend",
        "recommendTitle",
        "withdrawRecommend",
        "Recommends a title to your friends, which clears Want to watch and Not interested. Recommending it again changes nothing.",
        "Withdraws your Recommend, and with it the title's top 10 place. Its entry keeps its replies.",
      ],
      [
        "want-to-watch",
        "want_to_watch",
        "Want to watch",
        "addWantToWatch",
        "removeWantToWatch",
        "Saves a title to Want to watch, which replaces your other status and withdraws your Recommend and top 10 place, as `PUT /titles/{title}/status` with `want_to_watch` does.",
        "Takes a title off Want to watch. Its entry keeps its replies.",
      ],
    ] as const
  ).flatMap(([segment, field, name, add, remove, adds, removes]) =>
    [true, false].map((value) =>
      write({
        method: value ? "PUT" : "DELETE",
        path: `/titles/{title}/${segment}`,
        operationId: value ? add : remove,
        summary: `${value ? "Turn on" : "Turn off"} ${name} for a title`,
        description: value ? adds : removes,
        ...titleState,
        run: async (request) => {
          const id = await storedTitle(request);
          await updateTitleActivity(
            request.userId,
            id,
            field,
            value,
            unrecordedSave,
          );
          return titleWithViewer(request.userId, id);
        },
      }),
    ),
  ),
  write({
    method: "PUT",
    path: "/titles/{title}/review",
    operationId: "saveReview",
    summary: "Review a title",
    description:
      "Saves your one review of a title, with stars, text, or both, replacing the one you saved before. A change moves it up in the feeds and counts as an edit; saving the same review changes nothing. It answers with the review's entry.",
    body: fields(
      {
        rating: {
          type: ["integer", "null"],
          minimum: 1,
          maximum: 5,
          description: "Whole stars from 1 to 5, or null for none.",
        },
        body: {
          ...text("The review's text, or null for none"),
          type: ["string", "null"],
        },
        spoiler,
        mentions,
      },
      ["spoiler"],
    ),
    errors: {
      "400":
        "It has neither stars nor text, the stars aren't 1 to 5, or the text or `mentions` can't be saved.",
      "404": titleMissing,
    },
    response: ref("Entry"),
    run: async (request) => {
      const { rating, body, spoiler, mentions } = request.body;
      const id = await saveReview(
        request.userId,
        await storedTitle(request),
        rating,
        body,
        spoiler,
        mentions,
      );
      return oneEntry(request.userId, id);
    },
  }),
  write({
    method: "DELETE",
    path: "/titles/{title}/review",
    operationId: "removeReview",
    summary: "Remove your review of a title",
    description:
      "Erases your review's stars and text. Its entry keeps its replies, which stay readable.",
    errors: { "404": "You have no review of the title." },
    status: 204,
    run: async ({ userId, path }) => {
      await removeReview(userId, titleId(path.title));
    },
  }),
];

// The member's top 10, each place keyed by its title.
const topTenRoutes: MemberRoute[] = [
  write({
    method: "PUT",
    path: "/me/top-ten/{title}",
    operationId: "addToTopTen",
    summary: "Add a title to your top 10",
    description:
      "Adds a title at the end of your top 10, recommending it. A full top 10 needs `replace`, the title it drops, which stays recommended. A title already listed keeps its place.",
    body: fields({
      replace: {
        type: "string",
        description:
          "When your top 10 is full, the ID of a listed title to drop.",
      },
    }),
    errors: {
      "400": "Your top 10 is full and `replace` names no listed title.",
      "404": titleMissing,
    },
    response: topTenPlaceSchema,
    run: async (request) => {
      const id = await storedTitle(request);
      await updateTopTen(request.userId, id, "add", {
        replace: request.body.replace,
      });
      return topTenPlace(request.userId, id);
    },
  }),
  write({
    method: "PATCH",
    path: "/me/top-ten/{title}",
    operationId: "moveInTopTen",
    summary: "Move a title in your top 10",
    description:
      "Moves a listed title to `rank`, shifting the titles between by one place.",
    body: fields(
      {
        rank: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "Its new place, within the list's length.",
        },
      },
      ["rank"],
    ),
    errors: {
      "400": "The title isn't in your top 10, or `rank` is past its end.",
      "404": titleMissing,
    },
    response: topTenPlaceSchema,
    run: async ({ userId, path, body }) => {
      const id = titleId(path.title);
      await updateTopTen(userId, id, "move", { rank: body.rank });
      return topTenPlace(userId, id);
    },
  }),
  write({
    method: "DELETE",
    path: "/me/top-ten/{title}",
    operationId: "removeFromTopTen",
    summary: "Remove a title from your top 10",
    description:
      "Drops a title from your top 10, moving the titles below it up. It stays recommended.",
    errors: { "404": titleMissing },
    status: 204,
    run: async ({ userId, path }) => {
      await updateTopTen(userId, titleId(path.title), "remove");
    },
  }),
];

// Discussions and their replies and reactions.
const discussionRoutes: MemberRoute[] = [
  write({
    method: "POST",
    path: "/me/discussions",
    operationId: "startDiscussion",
    summary: "Comment on a title, or post",
    description:
      "Starts a discussion for your friends: a comment on a title, which may name a show's season and episode, or without a title, a post. It answers with the new entry.",
    body: fields(
      {
        title: {
          type: "string",
          description: "The title to comment on; leave it out for a post.",
        },
        body: text("The text"),
        spoiler,
        season: {
          type: "integer",
          minimum: 1,
          description: "A show's season the comment is about.",
        },
        episode: {
          type: "integer",
          minimum: 1,
          description: "The season's episode, which needs `season`.",
        },
        mentions,
      },
      ["body", "spoiler"],
    ),
    errors: {
      "400":
        "The text or `mentions` can't be saved, or a season or episode comes without a show's title or an episode without its season.",
      "404": titleMissing,
    },
    status: 201,
    response: ref("Entry"),
    run: async ({ userId, body }) => {
      const { title, season, episode } = body;
      if (title == null && (season != null || episode != null))
        throw new AppError("Season and episode labels are only for TV shows.");
      const id =
        title == null
          ? await createDiscussionPost(
              userId,
              body.body,
              body.spoiler,
              body.mentions,
            )
          : await createTitleComment(
              userId,
              await ensureTitle(titleId(String(title))),
              body.body,
              body.spoiler,
              season,
              episode,
              body.mentions,
            );
      return oneEntry(userId, id);
    },
  }),
  write({
    method: "DELETE",
    path: "/entries/{entry}",
    operationId: "removeEntry",
    summary: "Remove your comment, post, or review",
    description:
      "Removes a comment on a title, a post, or a review of yours, erasing its text and keeping its replies. Other entries change through their title's routes.",
    errors: {
      "404":
        "You have no comment, post, or review with that ID that you can remove.",
    },
    status: 204,
    run: async ({ userId, path }) => {
      // A reply's ID would name a reply to removeComment.
      if (!isUuid(path.entry)) throw new AppError("Comment not found.", 404);
      await removeComment(userId, path.entry);
    },
  }),
  write({
    method: "POST",
    path: "/entries/{entry}/comments",
    operationId: "addComment",
    summary: "Reply to an entry",
    description:
      "Replies to an entry you can read, or with `replyTo`, to one of its replies, addressing its author. A reply to an entry in one of the apps' combined cards goes to the entry that holds the card's discussion, which the reply's `entryId` names. It answers with the new reply.",
    body: fields(
      {
        body: text("The reply"),
        spoiler,
        replyTo: {
          type: "string",
          description: "The ID of the reply this one answers.",
        },
        mentions,
      },
      ["body", "spoiler"],
    ),
    errors: {
      "400": "The text, `replyTo`, or `mentions` can't be saved.",
      "404": `${entryMissing} Or \`replyTo\` names no reply you can read there.`,
    },
    status: 201,
    response: ref("Comment"),
    run: async ({ userId, path, body }) => {
      const id = await addComment(
        userId,
        path.entry,
        body.body,
        body.spoiler,
        body.replyTo,
        body.mentions,
      );
      return oneComment(userId, id);
    },
  }),
  write({
    method: "DELETE",
    path: "/entries/{entry}/comments/{comment}",
    operationId: "removeComment",
    summary: "Remove a reply",
    description:
      "Removes your reply, or a reply on your own entry, leaving a placeholder for any replies beneath it.",
    errors: { "404": `${replyMissing} Or it's neither yours nor on yours.` },
    status: 204,
    run: async ({ userId, path }) => {
      if (!(await isReplyTo(path.entry, path.comment)))
        throw new AppError("Comment not found.", 404);
      await removeComment(userId, path.comment);
    },
  }),
  ...(
    [
      ["/entries/{entry}/reaction", "Entry", "an entry", entryMissing],
      [
        "/entries/{entry}/comments/{comment}/reaction",
        "Comment",
        "a reply",
        replyMissing,
      ],
    ] as const
  ).flatMap(([path, noun, what, missing]): MemberRoute[] => {
    const reply = (request: MemberRequest) => request.path.comment ?? null;
    return [
      write({
        method: "PUT",
        path,
        operationId: `reactTo${noun}`,
        summary: `React to ${what}`,
        description: `Sets your reaction to ${what} you can read. A reaction to an entry in one of the apps' combined cards goes to the entry that holds the card's discussion, which the answer's \`entryId\` names.`,
        body: fields({ kind }, ["kind"]),
        errors: { "400": "The reaction isn't one of these.", "404": missing },
        response: ref("Reaction"),
        run: async (request) => {
          const entry = await setReaction(
            request.userId,
            request.path.entry,
            reply(request),
            // A null kind would remove it, which DELETE does.
            request.body.kind ?? undefined,
          );
          return oneReaction(request.userId, entry, reply(request));
        },
      }),
      write({
        method: "DELETE",
        path,
        operationId: `remove${noun}Reaction`,
        summary: `Remove your reaction to ${what}`,
        description: `Removes your reaction to ${what} you can read, if you gave one.`,
        errors: { "404": missing },
        status: 204,
        run: async (request) => {
          await setReaction(
            request.userId,
            request.path.entry,
            reply(request),
            null,
          );
        },
      }),
    ];
  }),
  write({
    method: "POST",
    path: "/reports",
    operationId: "report",
    summary: "Report a post, review, comment, reply, or profile",
    description:
      "Reports something you can see to Screenr's owner for review: an entry with text, one of its replies, or a member's profile. Reporting an entry or reply hides it, and its replies' notifications, from you. A second report of the same thing while the first is open changes nothing.",
    body: fields(
      {
        entryId: {
          type: "string",
          description: "The post, review, or comment on a title to report.",
        },
        commentId: {
          type: "string",
          description: "With `entryId`, the reply on it to report.",
        },
        username: {
          type: "string",
          description: "Instead of an entry, the member to report.",
        },
        reason: { enum: reportReasons.map((option) => option.reason) },
        note: {
          type: ["string", "null"],
          description: `What the owner should know, at most ${reportNoteLimit} characters.`,
        },
      },
      ["reason"],
    ),
    errors: {
      "400":
        "It names neither an entry nor a member, or both, an entry without text, your own entry, reply, or profile, or a reason or note that can't be saved.",
      "404": "The entry, reply, or member isn't one you can see.",
      "429": "You sent 10 reports in the last day.",
    },
    status: 204,
    run: async ({ userId, body }) => {
      const { entryId, commentId, username, reason, note } = body;
      await reportContent(userId, {
        item: entryId,
        reply: commentId,
        person:
          username == null
            ? undefined
            : await personId(userId, String(username)),
        reason,
        note,
      });
    },
  }),
];

// Friendships, blocks, and friends' activity notifications. Each friendship
// change answers with the person's profile as the member now sees it.
const peopleRoutes: MemberRoute[] = [
  write({
    method: "PUT",
    path: "/people/{username}/friendship",
    operationId: "addFriend",
    summary: "Send or accept a friend request",
    description:
      "Accepts the member's friend request when they sent you one, and otherwise sends them one. A request already sent, or a friendship, stays as it is.",
    errors: { "400": "The username is yours.", "404": personMissing },
    response: profileSchema,
    run: async ({ userId, path }) => {
      await changeRelationship(
        userId,
        await personId(userId, path.username),
        "request",
      );
      return profile(userId, path.username);
    },
  }),
  write({
    method: "DELETE",
    path: "/people/{username}/friendship",
    operationId: "removeFriend",
    summary: "End a friendship or friend request",
    description:
      "Unfriends the member, cancels the request you sent them, or declines theirs.",
    errors: { "400": "The username is yours.", "404": personMissing },
    response: profileSchema,
    run: async ({ userId, path }) => {
      await changeRelationship(
        userId,
        await personId(userId, path.username),
        "remove",
      );
      return profile(userId, path.username);
    },
  }),
  write({
    method: "PATCH",
    path: "/people/{username}",
    operationId: "updatePerson",
    summary: "Change notifications about a friend",
    description:
      "Turns notifications about a friend's new activity on or off. Only a friend's can be on, and ending the friendship turns them off.",
    body: fields(
      {
        activityNotifications: {
          type: "boolean",
          description:
            "Whether you get notifications about this friend's activity.",
        },
      },
      ["activityNotifications"],
    ),
    errors: {
      "400": "`activityNotifications` isn't true or false.",
      "404": `${personMissing} Or, to turn them on, they aren't your friend.`,
    },
    response: profileSchema,
    run: async ({ userId, path, body }) => {
      await saveActivityNotifications(
        userId,
        await personId(userId, path.username),
        body.activityNotifications,
      );
      return profile(userId, path.username);
    },
  }),
  write({
    method: "POST",
    path: "/me/blocks",
    operationId: "block",
    summary: "Block a member",
    description:
      "Blocks a member, ending any friendship or request between you. Each of you then can't see the other's profile or content, as in the apps. Blocking someone you blocked already changes nothing.",
    body: fields({ username: { type: "string" } }, ["username"]),
    errors: { "400": "The username is yours.", "404": personMissing },
    status: 201,
    response: blockSchema,
    run: async ({ userId, body }) => {
      const blocked = await blockTarget(userId, body.username, true);
      await changeRelationship(userId, blocked, "block");
      return oneBlock(userId, blocked);
    },
  }),
  write({
    method: "DELETE",
    path: "/me/blocks/{username}",
    operationId: "unblock",
    summary: "Unblock a member",
    description:
      "Lifts your block. Any friendship it ended stays ended, and a block of yours by them stays.",
    errors: { "404": "You haven't blocked a member with that username." },
    status: 204,
    run: async ({ userId, path }) => {
      await changeRelationship(
        userId,
        await blockTarget(userId, path.username, false),
        "unblock",
      );
    },
  }),
];

// The member's notifications, invitations, settings, profile, and photo.
const ownRoutes: MemberRoute[] = [
  write({
    method: "PATCH",
    path: "/me/notifications/{notification}",
    operationId: "readNotification",
    summary: "Mark a notification read",
    description:
      "Marks a notification you can see read, as opening it in the apps does. Notifications can't be marked unread.",
    body: fields({ read: { enum: [true] } }, ["read"]),
    errors: {
      "400": "`read` isn't true, or the ID isn't a notification's.",
      "404": "You can't see the notification, or it doesn't exist.",
    },
    response: notificationSchema,
    run: async ({ userId, path, body }) => {
      if (body.read !== true)
        throw new AppError("Notifications can only be marked read.");
      await readNotification(userId, path.notification);
      return oneNotification(userId, path.notification);
    },
  }),
  write({
    method: "PATCH",
    path: "/me/notifications",
    operationId: "readNotifications",
    summary: "Mark notifications read",
    description:
      "Marks every notification you can see read, up to and including `readThrough`, as Mark all as read does in the apps. Naming the newest one you've read leaves any that arrive later unread.",
    body: fields(
      {
        readThrough: {
          type: "string",
          description: "The ID of the newest notification to mark read.",
        },
      },
      ["readThrough"],
    ),
    errors: { "400": "`readThrough` isn't a notification's ID." },
    status: 204,
    run: async ({ userId, body }) => {
      await readAllNotifications(userId, body.readThrough);
    },
  }),
  write({
    method: "POST",
    path: "/me/invitations",
    operationId: "createInvitation",
    summary: "Make an invitation link",
    description:
      "Makes an invitation link that lets up to `maxUses` people join Screenr as your friends. It answers with the link.",
    body: fields({
      maxUses: {
        type: "integer",
        minimum: 1,
        maximum: 12,
        default: 1,
        description: "How many people can join through it.",
      },
    }),
    errors: { "400": "`maxUses` isn't from 1 to 12." },
    status: 201,
    response: invitationSchema,
    run: async ({ userId, body }) => {
      const { id } = await createInvitation(userId, body.maxUses ?? 1);
      return oneInvitation(userId, id);
    },
  }),
  write({
    method: "DELETE",
    path: "/me/invitations/{invitation}",
    operationId: "revokeInvitation",
    summary: "Revoke an invitation link",
    description:
      "Ends an invitation link of yours, so no one else can join through it.",
    errors: { "404": "You have no invitation with that ID." },
    status: 204,
    run: async ({ userId, path }) => {
      await revokeInvitation(userId, path.invitation);
    },
  }),
  write({
    method: "PATCH",
    path: "/me/settings",
    operationId: "updateMySettings",
    summary: "Change your settings",
    description:
      "Changes the settings you send, all at once or none, and keeps the rest.",
    body: fields({
      activityEmail: {
        type: "boolean",
        description:
          "Whether Screenr emails unread notifications. Turning it off cancels any email not yet sent.",
      },
      pushNotifications: fields(
        Object.fromEntries(
          [
            "friendRequest",
            "friendAccepted",
            "comment",
            "reply",
            "friendActivity",
            "recommendation",
            "mention",
            "pick",
          ].map((name) => [name, { type: "boolean" }]),
        ),
      ),
      streamingServices: {
        type: "array",
        description:
          "The IDs of every streaming service you use, as `GET /me/settings` lists them, replacing the saved ones.",
        items: { type: "string" },
      },
      countFreeServices: {
        type: "boolean",
        description:
          "Whether free and ad-supported options from any service count as available to you.",
      },
    }),
    errors: {
      "400":
        "It sends no setting, or one that isn't true or false, or a service that isn't one of Screenr's.",
    },
    response: settingsSchema,
    run: async ({ userId, body }) => {
      const {
        activityEmail,
        pushNotifications,
        streamingServices,
        countFreeServices,
      } = body;
      const push =
        pushNotifications && typeof pushNotifications === "object"
          ? (pushNotifications as Record<string, unknown>)
          : {};
      const services = { serviceIds: streamingServices, countFreeServices };
      const email = activityEmail !== undefined;
      const pushes = pushNotifications !== undefined;
      const saved =
        streamingServices !== undefined || countFreeServices !== undefined;
      if (!email && !pushes && !saved)
        throw new AppError("Choose a setting to change.");
      const enabled = email && activityEmailChoice(activityEmail);
      if (pushes) pushSettingChanges(push);
      if (saved) serviceChoice(services);
      // One transaction saves them all, or none after a failure.
      await transaction(async (client) => {
        if (email) await writeActivityEmail(client, userId, enabled);
        if (pushes) await savePushSettings(userId, push, client);
        if (saved) await writeServices(client, userId, services);
      });
      return memberSettings(userId);
    },
  }),
  write({
    method: "PATCH",
    path: "/me",
    operationId: "updateMe",
    summary: "Change your name or username",
    description:
      "Changes your display name, your username, or both. A new username changes your profile's link.",
    body: fields({
      displayName: {
        type: "string",
        description: `${characters(displayNameLimit)}, without words Screenr doesn't allow.`,
      },
      username: {
        type: "string",
        pattern: `^[a-zA-Z0-9_]{3,${usernameLimit}}$`,
        description:
          "Letters, numbers, and underscores, saved in lowercase, that no one else has.",
      },
    }),
    errors: {
      "400":
        "It sends neither, a name or username that can't be saved, or a username someone else has.",
    },
    // The Person that GET /me answers.
    response: { $ref: "#/components/schemas/Person" },
    run: async ({ userId, body }) => {
      const { displayName: name, username } = body;
      if (name === undefined && username === undefined)
        throw new AppError("Choose a display name or username to change.");
      return person(
        username === undefined
          ? await updateDisplayName(userId, name)
          : name === undefined
            ? await updateUsername(userId, username)
            : await updateProfile(userId, name, username),
      );
    },
  }),
  write({
    method: "PUT",
    path: "/me/photo",
    operationId: "uploadMyPhoto",
    summary: "Upload your photo",
    description: `Replaces your profile photo with a JPEG image of at most ${photoLimit / 1024} KB, sent as the body itself. The apps send a 512 by 512 pixel square.`,
    upload: photoLimit,
    errors: {
      "400": "The body is empty.",
      "415": "The image isn't a JPEG.",
    },
    status: 204,
    run: async ({ userId, upload }) => {
      await uploadPhoto(userId, upload);
    },
  }),
  write({
    method: "DELETE",
    path: "/me/photo",
    operationId: "removeMyPhoto",
    summary: "Remove your photo",
    description:
      "Removes your profile photo. Screenr then copies no photo from Google until you choose one.",
    status: 204,
    run: async ({ userId }) => {
      await removePhoto(userId);
    },
  }),
  write({
    method: "POST",
    path: "/me/photo/google",
    operationId: "useGooglePhoto",
    summary: "Use your Google photo",
    description:
      "Replaces your profile photo with a copy of your Google account's picture, when you sign in with Google.",
    errors: {
      "400": "You haven't connected Google, or its account has no photo.",
      "502": "Google's photo couldn't be copied. Try again.",
    },
    status: 204,
    run: async ({ userId }) => {
      await chooseGooglePhoto(userId);
    },
  }),
];

export const writeRoutes: MemberRoute[] = [
  ...titleRoutes,
  ...topTenRoutes,
  ...discussionRoutes,
  ...peopleRoutes,
  ...ownRoutes,
];
