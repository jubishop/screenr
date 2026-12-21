import { AppError, db, displayNameText, transaction, usernameText } from "./db";
import { termsVersion, type Person } from "../shared";
import { termsRefusal } from "./terms";

// A Person's columns, read from the profile rows of `table`, or from the
// query's only profile table when no table is named.
export const personColumns = (table?: string) => {
  const column = table ? `${table}.` : "";
  return `${column}user_id,${column}username,${column}display_name,screenr_photo(${column}user_id) AS photo`;
};

// The signed-in person's profile, for member pages and actions. Someone who
// hasn't agreed to the current terms is refused first, then someone without a
// profile, so a new member agrees before setup
// (docs/data-and-access.md#terms-agreement).
export async function member(userId: string): Promise<Person> {
  const { agreed, ...profile } = (
    await db.query(
      `SELECT EXISTS (SELECT 1 FROM terms_agreement WHERE user_id=$1 AND version=$2) AS agreed,
      ${personColumns("p")}
      FROM (SELECT) one LEFT JOIN profile p ON p.user_id=$1`,
      [userId, termsVersion],
    )
  ).rows[0];
  if (!agreed) throw termsRefusal();
  if (!profile.user_id) throw new AppError("Complete your profile first.", 403);
  return profile as Person;
}
// Whether the person has set up a profile, which sends a signed-in member on
// from setup and from an invitation link.
export async function hasProfile(userId: string) {
  return !!(await db.query("SELECT 1 FROM profile WHERE user_id=$1", [userId]))
    .rowCount;
}
export async function updateDisplayName(
  userId: string,
  name: unknown,
): Promise<Person> {
  const displayName = displayNameText(name);
  return transaction(async (client) => {
    const { rows } = await client.query<Person>(
      `UPDATE profile SET display_name=$2 WHERE user_id=$1 RETURNING ${personColumns()}`,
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
  return saveUsername(userId, usernameText(username), displayName);
}
// Changes the username alone, for a member API change that names no display
// name: writing back a name read before the write lock would undo a change
// saved while it waited.
export async function updateUsername(
  userId: string,
  username: unknown,
): Promise<Person> {
  return saveUsername(userId, usernameText(username));
}
// Saves a checked username, with the display name unless it's left out.
function saveUsername(userId: string, handle: string, displayName?: string) {
  return transaction(async (client) => {
    try {
      const { rows } = await client.query<Person>(
        `UPDATE profile SET username=$2${displayName === undefined ? "" : ",display_name=$3"}
        WHERE user_id=$1 RETURNING ${personColumns()}`,
        [userId, handle, ...(displayName === undefined ? [] : [displayName])],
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
      `SELECT ${personColumns("p")},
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
