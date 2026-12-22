import type { PoolClient } from "pg";
import { ensureTitle } from "./catalog";
import { AppError, db, isBigintId, settleAll, transaction } from "./db";
import { queueBadgePush, trackBadges } from "./push";
import { limitRequest } from "./request-limits";
import { recommendationNoteLimit, recommendationReasonLimit } from "../shared";

// The titles a member's own AI agent recommends to them (docs/for-you.md,
// docs/data-and-access.md#recommendations). The agent adds, edits, and
// withdraws them through the member API with the member's key, and the member
// dismisses them and writes their notes in the apps. Only the member's
// Dismiss or the agent's withdrawal takes one out of the waiting list, which
// keeps it as a past one. Every query names the member, so no one else's
// request finds one.

// The most new recommendations in any 24 hours, the most waiting at once,
// and the most titles one request adds.
export const dailyRecommendationLimit = 20;
export const waitingRecommendationLimit = 50;
export const recommendationsPerRequest = 20;

// What a member gives their AI agent to set recommendations up, with
// Screenr's own address, `site`. The guide and the For you tab show it.
export const setupPrompt = (site: string) =>
  `Read ${site}/docs/recommendations and set up Screenr recommendations for me.`;

// What came of one title in a request to add several: whether it's now
// waiting, already was, or was refused and why.
type Refusal = { code: string; error: string };
export type Outcome = {
  titleId: string;
  result: "added" | "already_waiting" | "refused";
  refusal?: Refusal;
};
type Asked = {
  titleId: string;
  // Null for none, and undefined when the request leaves it out.
  reason?: string | null;
  refusal?: Refusal;
};

// Optional plain text, trimmed, with blank text as none. Only the member
// reads it, so it may hold any word.
function optionalText(value: unknown, label: string, limit: number) {
  if (value === null) return null;
  if (typeof value !== "string")
    throw new AppError(`${label} must be text, or null for none.`);
  const text = value.trim();
  if (text.length > limit)
    throw new AppError(`${label} must contain at most ${limit} characters.`);
  return text || null;
}
const reasonText = (value: unknown) =>
  optionalText(value, "A reason", recommendationReasonLimit);

// The titles a request asks to add, each with its reason. A request that
// isn't a list of titles is refused whole, and a reason that can't be saved
// refuses only its title.
function askedFor(value: unknown): Asked[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > recommendationsPerRequest ||
    !value.every((item) => typeof item?.title === "string")
  )
    throw new AppError(
      `Send 1 to ${recommendationsPerRequest} recommendations, each with a title.`,
    );
  return value.map(({ title, reason }) => {
    try {
      return {
        titleId: title,
        reason: reason === undefined ? undefined : reasonText(reason),
      };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return {
        titleId: title,
        refusal: { code: "INVALID_REASON", error: error.message },
      };
    }
  });
}

// How many of the member's recommendations are waiting and how many are from
// the last 24 hours, with the time, in whole seconds, when the oldest of
// those no longer counts.
type Room = { waiting: number; recent: number; next: Date };
async function roomFor(client: Pick<PoolClient, "query">, member: string) {
  const { rows } = await client.query<Room>(
    `SELECT count(*) FILTER (WHERE state='waiting')::int AS waiting,
      count(*) FILTER (WHERE created_at>now()-interval '1 day')::int AS recent,
      date_trunc('second',coalesce(min(created_at) FILTER (WHERE created_at>now()-interval '1 day'),now())
        +interval '1 day 1 second') AS next
    FROM recommendation WHERE user_id=$1`,
    [member],
  );
  return rows[0];
}
// Why the member's list takes no more, or undefined while it does. A full
// list comes first, since no wait makes room in it.
function full({ waiting, recent, next }: Room): Refusal | undefined {
  if (waiting >= waitingRecommendationLimit)
    return {
      code: "WAITING_RECOMMENDATION_LIMIT_REACHED",
      error: `The list holds at most ${waitingRecommendationLimit} waiting recommendations. It takes more once some are dismissed or withdrawn.`,
    };
  if (recent >= dailyRecommendationLimit)
    return {
      code: "DAILY_RECOMMENDATION_LIMIT_REACHED",
      error: `Screenr takes at most ${dailyRecommendationLimit} new recommendations in any 24 hours. It takes the next from ${next.toISOString().replace(".000", "")}.`,
    };
}

// The code of a title TMDB couldn't be asked about, which a later request may
// add.
const unavailable = "TITLE_UNAVAILABLE";

// Stores each of the titles that never was, at most four at a time, and
// returns why any of them couldn't be. Each draws on the member's `writes`
// limit, as a write that names one title does, so a request for many can't
// send TMDB more than as many writes would. Once one can't be asked about,
// the rest aren't, so a slow TMDB holds the request up for one timeout
// rather than one for every four titles.
async function storeTitles(member: string, ids: string[]) {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM title WHERE id=ANY($1::text[])",
    [ids],
  );
  const stored = new Set(rows.map((row) => row.id));
  const missing = [...new Set(ids)].filter((id) => !stored.has(id));
  const refusals = new Map<string, Refusal>();
  let next = 0;
  let failure: Refusal | undefined;
  await settleAll(
    Array.from({ length: Math.min(4, missing.length) }, async () => {
      while (next < missing.length) {
        const id = missing[next++];
        if (failure) {
          refusals.set(id, failure);
          continue;
        }
        try {
          limitRequest(member, "writes");
          await ensureTitle(id);
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          const refusal = {
            code: error.status === 404 ? "TITLE_NOT_FOUND" : unavailable,
            error: error.message,
          };
          refusals.set(id, refusal);
          if (refusal.code === unavailable) failure = refusal;
        }
      }
    }),
  );
  return refusals;
}

// Adds each title in `sent`, a list of `{title, reason}`, to the member's
// waiting list, and returns what came of each, in order. Any movie or show
// is accepted, whatever the member's status for it or earlier answer. A
// title already waiting takes the new reason, if the request has one, and
// counts toward no limit; one from the past gets a new recommendation beside
// the old one. The added ones notify the member.
export async function addRecommendations(
  member: string,
  sent: unknown,
): Promise<Outcome[]> {
  const asked = askedFor(sent);
  // TMDB answers before the write lock is taken, and is asked nothing while
  // the list takes no more.
  const missing = full(await roomFor(db, member))
    ? new Map<string, Refusal>()
    : await storeTitles(
        member,
        asked.filter((item) => !item.refusal).map((item) => item.titleId),
      );
  return transaction(async (client) => {
    const room = await roomFor(client, member);
    const outcomes: Outcome[] = [];
    const added: string[] = [];
    for (const item of asked) {
      const refusal = item.refusal ?? missing.get(item.titleId);
      outcomes.push({
        titleId: item.titleId,
        ...(refusal
          ? { result: "refused", refusal }
          : await add(client, member, item, room, added)),
      });
    }
    if (added.length) await notifyRecommendations(client, member, added);
    return outcomes;
  });
}

// The unread notification, n, of the recommendations that the member ($1) has
// waiting. There is at most one, since new ones join it, and one whose
// recommendations are all past no longer shows.
const unreadNotification = `n.recipient_id=$1 AND n.kind='recommendation' AND n.read_at IS NULL
  AND EXISTS (SELECT 1 FROM recommendation r WHERE r.notification_id=n.id AND r.state='waiting')`;

// Notifies the member about the recommendations `added` now
// (docs/notifications.md#new-recommendations). They join the member's unread
// notification of earlier ones, moving it to now, so a pending push or email
// covers them all and one already sent isn't repeated. Without one, they start
// another.
async function notifyRecommendations(
  client: PoolClient,
  member: string,
  added: string[],
) {
  const joined = await client.query<{ id: string }>(
    `UPDATE notification n SET created_at=now() WHERE ${unreadNotification}
    RETURNING n.id::text`,
    [member],
  );
  const { id } =
    joined.rows[0] ??
    (
      await client.query<{ id: string }>(
        `INSERT INTO notification(recipient_id,kind,email_pending)
        SELECT user_id,'recommendation',activity_email FROM profile WHERE user_id=$1
        RETURNING id::text`,
        [member],
      )
    ).rows[0];
  await client.query(
    "UPDATE recommendation SET notification_id=$1::bigint WHERE id=ANY($2::bigint[])",
    [id, added],
  );
}

// Adds one title, counting it in `room` and its ID in `added`, or gives a
// waiting one its new reason.
async function add(
  client: PoolClient,
  member: string,
  { titleId, reason }: Asked,
  room: Room,
  added: string[],
): Promise<Omit<Outcome, "titleId">> {
  const waiting = await client.query(
    `UPDATE recommendation SET reason=CASE WHEN $3 THEN $4 ELSE reason END
    WHERE user_id=$1 AND title_id=$2 AND state='waiting'`,
    [member, titleId, reason !== undefined, reason ?? null],
  );
  if (waiting.rowCount) return { result: "already_waiting" };
  const refusal = full(room);
  if (refusal) return { result: "refused", refusal };
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO recommendation(user_id,title_id,source,reason)
    SELECT $1,id,'agent',$3 FROM title WHERE id=$2 RETURNING id::text`,
    [member, titleId, reason ?? null],
  );
  // The list took no more until just now, so TMDB wasn't asked.
  if (!rows.length)
    return {
      result: "refused",
      refusal: {
        code: unavailable,
        error: "Screenr hasn’t stored this title yet. Send it again.",
      },
    };
  added.push(rows[0].id);
  room.waiting++;
  room.recent++;
  return { result: "added" };
}

// Whether the member's recommendation `id` is waiting. Anyone else's, or a
// missing one, isn't found.
async function isWaiting(client: PoolClient, member: string, id: unknown) {
  const row = isBigintId(id)
    ? (
        await client.query<{ waiting: boolean }>(
          "SELECT state='waiting' AS waiting FROM recommendation WHERE user_id=$1 AND id=$2::bigint",
          [member, id],
        )
      ).rows[0]
    : undefined;
  if (!row) throw new AppError("Recommendation not found.", 404);
  return row.waiting;
}

// Changes or, with null, removes the reason of a waiting recommendation. A
// past one keeps the reason that the member answered.
export async function changeReason(
  member: string,
  id: unknown,
  reason: unknown,
) {
  const text = reasonText(reason);
  await transaction(async (client) => {
    if (!(await isWaiting(client, member, id)))
      throw new AppError(
        "Only a waiting recommendation’s reason can change. This one was dismissed or withdrawn.",
        400,
        "RECOMMENDATION_NOT_WAITING",
      );
    await client.query(
      "UPDATE recommendation SET reason=$3 WHERE user_id=$1 AND id=$2::bigint",
      [member, id, text],
    );
  });
}

// Takes a recommendation out of the waiting list, keeping it as a past one:
// the member dismisses it, or the agent withdraws it. One already past
// stays as it is. The last of a notification's to go hides it, which can
// change the member's unread count
// (docs/notifications.md#badge-only-updates).
async function end(
  member: string,
  id: unknown,
  state: "dismissed" | "withdrawn",
) {
  await transaction(async (client) => {
    if (!(await isWaiting(client, member, id))) return;
    const queueBadges = await trackBadges(client, [member]);
    await client.query(
      "UPDATE recommendation SET state=$3,ended_at=now() WHERE user_id=$1 AND id=$2::bigint",
      [member, id, state],
    );
    await queueBadges();
  });
}
export const dismissRecommendation = (member: string, id: unknown) =>
  end(member, id, "dismissed");
export const withdrawRecommendation = (member: string, id: unknown) =>
  end(member, id, "withdrawn");

// Saves the member's one note on a recommendation, waiting or past, or
// removes it with null or blank text. Their agent reads it.
export async function saveRecommendationNote(
  member: string,
  id: unknown,
  note: unknown,
) {
  const text = optionalText(note, "A note", recommendationNoteLimit);
  await transaction(async (client) => {
    await isWaiting(client, member, id);
    await client.query(
      "UPDATE recommendation SET note=$3 WHERE user_id=$1 AND id=$2::bigint",
      [member, id, text],
    );
  });
}

// Records that the member opened the For you tab and saw every waiting
// recommendation up to `through`, the last one it showed, so only those added
// later are new. The unread notification is read once it tells of any seen,
// and its new ones get another, as though they had come just after the report
// (docs/notifications.md#notification-read-state--2026-09-11). A report that
// arrives late, such as another device's, makes none new again. iPhone builds
// from before `through` leave it out, and saw what there is by now.
export async function openRecommendations(member: string, through?: unknown) {
  const seen =
    "r.created_at<=(SELECT opened_at FROM recommendations_opened WHERE user_id=$1)";
  await transaction(async (client) => {
    if (through !== undefined) await isWaiting(client, member, through);
    await client.query(
      `INSERT INTO recommendations_opened AS o(user_id,opened_at) VALUES($1,
        coalesce((SELECT created_at FROM recommendation WHERE id=$2::bigint),now()))
      ON CONFLICT (user_id) DO UPDATE SET opened_at=greatest(o.opened_at,excluded.opened_at)`,
      [member, through],
    );
    const read = await client.query<{ id: string }>(
      `UPDATE notification n SET read_at=now(),email_pending=false
      WHERE ${unreadNotification}
        AND EXISTS (SELECT 1 FROM recommendation r WHERE r.notification_id=n.id AND ${seen})
      RETURNING n.id::text`,
      [member],
    );
    if (!read.rows.length) return;
    const unseen = await client.query<{ id: string }>(
      `SELECT r.id::text FROM recommendation r
      WHERE r.notification_id=$2::bigint AND r.state='waiting' AND NOT ${seen}`,
      [member, read.rows[0].id],
    );
    // Another unread one in its place leaves the count as it was.
    if (unseen.rows.length)
      await notifyRecommendations(
        client,
        member,
        unseen.rows.map(({ id }) => id),
      );
    else await queueBadgePush(member, client);
  });
}
