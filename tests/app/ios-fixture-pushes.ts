import assert from "node:assert/strict";
import { db } from "./social-fixture";
import { verifyFixture, type PushFixture } from "./ios-fixtures";
import { mention, type World } from "./ios-fixture-world";
import {
  agentNotifiesAlice,
  benMentionsAlice,
  benPicksWithAlice,
  pushDevice,
  send,
} from "./ios-fixture-cases";
import type { Apns, ApnsPush } from "../../src/server/apns";

// The iPhone API fixture cases for the pushes the worker sends
// (docs/testing.md#iphone-api-fixtures), and how each is recorded.

const { deliverPushes, queueBadgePush } = await import("../../src/server/push");

// The pushes the worker sends to Alice's iPhone
// (docs/notifications.md#push-delivery): the payload APNs received for one of
// her notifications, which the app's notification extension and delegate
// read, or a badge-only update. Each case registers her device, as the app
// does, and queues the push its notification queued when it arrived.
type PushCase = {
  description: string;
  // The notification the push is about, or null for a badge-only update.
  notification: (world: World) => Promise<string | null>;
};
const pushes: Record<string, PushCase> = {
  "friend-request": {
    description:
      "Fay's friend request, with the category whose actions are Accept and Decline.",
    notification: async (world) => world.ids.friendRequest,
  },
  comment: {
    description:
      "Ben's comment on Alice's TV comment, with the category whose action is Reply, threaded by its entry.",
    notification: async (world) => world.ids.commentNotification,
  },
  spoiler: {
    description:
      "Ben's spoiler reply to Alice's comment, a reply with the same category as a comment.",
    notification: async (world) => world.ids.spoilerNotification,
  },
  "friend-activity": {
    description:
      "Ben's activity, which has no category and no actions, threaded by its entry.",
    notification: async (world) => world.ids.friendActivityNotification,
  },
  mention: {
    description:
      "Ben's mention of Alice in a reply, which has no category and no actions, threaded by its entry.",
    notification: benMentionsAlice,
  },
  pick: {
    description:
      "A title Ben saved to watch with Alice, which has no category, no actions, and no thread.",
    notification: benPicksWithAlice,
  },
  recommendation: {
    description:
      "New recommendations from Alice's own agent, which have no category, no actions, and no thread.",
    notification: agentNotifiesAlice,
  },
  "friend-accepted": {
    description:
      "An accepted friend request, which has no category and no actions.",
    notification: async (world) =>
      (
        await db.query<{ id: string }>(
          `SELECT min(id)::text AS id FROM notification
          WHERE recipient_id=$1 AND kind='friend_accepted' AND read_at IS NULL`,
          [world.users.alice],
        )
      ).rows[0].id,
  },
  badge: {
    description:
      "A badge-only update, which carries only the unread count and shows nothing.",
    notification: async () => null,
  },
};

export async function recordPush(file: string, item: PushCase, world: World) {
  // A case's notification may arrive now, before her device can get a push.
  const notification = await item.notification(world);
  const registered = await send(
    world,
    "alice",
    { action: "push-device", body: pushDevice },
    "POST",
  );
  assert.equal(registered.status, 200);
  if (notification)
    await db.query(
      "INSERT INTO push_job(token,notification_id) VALUES($1,$2)",
      [pushDevice.token, notification],
    );
  else await queueBadgePush(world.users.alice);
  const sent: ApnsPush[] = [];
  const apns = {
    send: async (push: ApnsPush) => {
      sent.push(push);
      return { result: "sent" };
    },
  } as unknown as Apns;
  assert.equal(await deliverPushes(apns), 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].token, pushDevice.token);
  const fixture: PushFixture = world.placeholders.scrub({
    description: item.description,
    payload: sent[0].payload,
  });
  await verifyFixture(file, fixture);
}

export const pushCases = Object.entries(pushes).map(
  ([name, item]): [string, PushCase] => [`push/${name}.json`, item],
);
