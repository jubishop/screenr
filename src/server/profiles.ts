import { AppError, db, displayNameText, transaction, usernameText } from "./db";
import { termsVersion, type Person } from "../shared";
import { termsRefusal } from "./terms";

// The signed-in person's profile, for member pages and actions. Someone who
// hasn't agreed to the current terms is refused first, then someone without a
// profile, so a new member agrees before setup. `terms` is false only for an
// iPhone app build too old to show the agreement
// (docs/data-and-access.md#terms-agreement).
export async function member(userId: string, terms = true): Promise<Person> {
  const { agreed, ...profile } = (
    await db.query(
      `SELECT EXISTS (SELECT 1 FROM terms_agreement WHERE user_id=$1 AND version=$2) AS agreed,
      p.user_id,p.username,p.display_name,screenr_photo(p.user_id) AS photo
      FROM (SELECT) one LEFT JOIN profile p ON p.user_id=$1`,
      [userId, termsVersion],
    )
  ).rows[0];
  if (terms && !agreed) throw termsRefusal();
  if (!profile.user_id) throw new AppError("Complete your profile first.", 403);
  return profile as Person;
}
export async function updateDisplayName(
  userId: string,
  name: unknown,
): Promise<Person> {
  const displayName = displayNameText(name);
  return transaction(async (client) => {
    const { rows } = await client.query<Person>(
      "UPDATE profile SET display_name=$2 WHERE user_id=$1 RETURNING user_id,username,display_name,screenr_photo(user_id) AS photo",
      [userId, displayName],
    );
    if (!rows[0]) throw new AppError("Complete your profile first.", 403);
    return rows[0];
  });
}
export async function updateProfile(
  userId: string,
  name: unknown,
  username: unknown,
): Promise<Person> {
  const displayName = displayNameText(name);
  const handle = usernameText(username);
  return transaction(async (client) => {
    try {
      const { rows } = await client.query<Person>(
        "UPDATE profile SET display_name=$2,username=$3 WHERE user_id=$1 RETURNING user_id,username,display_name,screenr_photo(user_id) AS photo",
        [userId, displayName, handle],
      );
      if (!rows[0]) throw new AppError("Complete your profile first.", 403);
      return rows[0];
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new AppError("That username is already taken.");
      throw error;
    }
  });
}
export async function profileFor(viewer: string, username: string) {
  const profile = (
    await db.query<
      Person & {
        can_read: boolean;
        requested_by: string | null;
        accepted_at: Date | null;
        activity_notifications: boolean;
        friends: Person[];
      }
    >(
      `SELECT p.user_id,p.username,p.display_name,screenr_photo(p.user_id) AS photo,
    screenr_can_read($1,p.user_id) AS can_read,
    f.requested_by,f.accepted_at,
    -- Whether the viewer gets notifications about this friend's activity,
    -- which only the viewer reads (docs/notifications.md#friend-activity-notifications--2026-11-09).
    EXISTS (SELECT 1 FROM friend_activity_follow a
      WHERE a.member_id=$1 AND a.friend_id=p.user_id) AS activity_notifications,
    coalesce((SELECT jsonb_agg(jsonb_build_object(
      'user_id',friend.user_id,'username',friend.username,'display_name',friend.display_name,
      'photo',screenr_photo(friend.user_id)
    ) ORDER BY friend.username)
      FROM screenr_friends(p.user_id) accepted JOIN profile friend ON friend.user_id=accepted.user_id
      WHERE NOT screenr_blocked($1,friend.user_id)), '[]'::jsonb) AS friends
    FROM profile p LEFT JOIN friendship f
    ON f.low_id=least($1,p.user_id) AND f.high_id=greatest($1,p.user_id)
    WHERE p.username=$2 AND NOT screenr_blocked($1,p.user_id)`,
      [viewer, username.toLowerCase()],
    )
  ).rows[0];
  if (!profile) throw new AppError("Person not found.", 404);
  return profile;
}
