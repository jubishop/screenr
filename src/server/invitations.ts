import { createHash, createHmac, randomUUID } from "node:crypto";
import {
  db,
  transaction,
  AppError,
  displayNameText,
  isUuid,
  usernameText,
} from "./db";
import { photoSetup } from "./photos";
import { invitationChangedCode } from "../shared";

export const invitationHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export function shareToken(id: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("Set BETTER_AUTH_SECRET to at least 32 random characters.");
  // Reproduce the creator's link without storing a bearer token in the database.
  return createHmac("sha256", secret)
    .update(`screenr-invitation:${id}`)
    .digest("base64url");
}

export const invitationUrl = (token: string) =>
  new URL(`/join/${token}`, process.env.BETTER_AUTH_URL!).href;

// An invitation can be used while it is unrevoked, unexpired, and not used up,
// and its creator, if any, is not suspended
// (docs/data-and-access.md#member-suspension).
const usable = `(token_hash=$1 OR share_token_hash=$1) AND revoked_at IS NULL
  AND expires_at>now() AND uses<max_uses
  AND NOT EXISTS (SELECT 1 FROM member_suspension s WHERE s.user_id=invitation.creator_id)`;

export async function activeInvitation(hash: string) {
  const { rows } = await db.query(`SELECT id FROM invitation WHERE ${usable}`, [
    hash,
  ]);
  return rows[0] as { id: string } | undefined;
}

export async function createInvitation(
  creator: string | null,
  limit: unknown = 1,
) {
  if (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 12) {
    throw new AppError("Choose between 1 and 12 signups.");
  }
  const id = randomUUID();
  const token = shareToken(id);
  await transaction(async (client) => {
    if (
      creator &&
      !(await client.query("SELECT 1 FROM profile WHERE user_id=$1", [creator]))
        .rowCount
    ) {
      throw new AppError("Complete your profile first.", 403);
    }
    await client.query(
      "INSERT INTO invitation(id,token_hash,creator_id,max_uses) VALUES($1,$2,$3,$4)",
      [id, invitationHash(token), creator, limit],
    );
  });
  return { id, token };
}

// `shownInviter` is the username of the inviter the setup screen named, or
// null when it named none. Left out, as the iPhone app leaves it, setup joins
// through whichever invitation is current.
export async function completeSignup(
  userId: string,
  name: unknown,
  username: unknown,
  currentToken?: string,
  shownInviter?: unknown,
) {
  const displayName = displayNameText(name);
  const handle = usernameText(username);
  if (
    shownInviter !== undefined &&
    shownInviter !== null &&
    typeof shownInviter !== "string"
  )
    throw new AppError("Invalid request.");
  return transaction(async (client) => {
    if (
      (await client.query("SELECT 1 FROM profile WHERE user_id=$1", [userId]))
        .rowCount
    )
      return;
    const user = (
      await client.query(
        'SELECT "emailVerified", "invitationHash" FROM "user" WHERE id=$1 FOR UPDATE',
        [userId],
      )
    ).rows[0];
    if (!user?.emailVerified)
      throw new AppError("Verify your email before joining.", 403);
    const hash = currentToken
      ? invitationHash(currentToken)
      : user.invitationHash;
    const invite = (
      await client.query(
        `UPDATE invitation SET uses=uses+1 WHERE ${usable} RETURNING id,creator_id,
          (SELECT username FROM profile WHERE user_id=invitation.creator_id) AS inviter`,
        [hash],
      )
    ).rows[0];
    if (!invite)
      throw new AppError(
        "This invitation is no longer available. Ask for a new link.",
        403,
      );
    // /join can replace the web's invitation cookie after the setup page
    // named its inviter, so a swap refuses rather than befriend someone the
    // person never saw (docs/data-and-access.md#invitation-tokens).
    if (shownInviter !== undefined && invite.inviter !== shownInviter)
      throw new AppError(
        "Your invitation changed. Check who it’s from, then join again.",
        409,
        invitationChangedCode,
      );
    try {
      // Joining through a demo member's invitation joins the closed demo
      // circle (src/server/demo-circle.ts).
      await client.query(
        `INSERT INTO profile(user_id,username,display_name,demo) VALUES($1,$2,$3,
          coalesce((SELECT demo FROM profile WHERE user_id=$4),false))`,
        [userId, handle, displayName, invite.creator_id],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new AppError("That username is already taken.");
      throw error;
    }
    await client.query(
      "INSERT INTO invitation_signup(invitation_id,user_id) VALUES($1,$2)",
      [invite.id, userId],
    );
    if (invite.creator_id) {
      await client.query(
        `INSERT INTO friendship(low_id,high_id,requested_by,accepted_at)
         VALUES(least($1,$2),greatest($1,$2),$1,now())`,
        [userId, invite.creator_id],
      );
    }
    await client.query('UPDATE "user" SET "invitationHash"=$1 WHERE id=$2', [
      hash,
      userId,
    ]);
  });
}

// What setup starts from: the name a sign-in gave the account, its photo,
// such as a Google signup's copy, whether Google can supply one, and the
// inviter. `currentToken` is the invitation the request names, as setup
// itself reads it.
export async function setupDetails(userId: string, currentToken?: string) {
  const { rows } = await db.query<{
    name: string;
    invitationHash: string | null;
  }>('SELECT name, "invitationHash" FROM "user" WHERE id=$1', [userId]);
  return {
    userId,
    name: rows[0]?.name ?? "",
    ...(await photoSetup(userId)),
    inviter: await inviter(
      currentToken ? invitationHash(currentToken) : rows[0]?.invitationHash,
    ),
  };
}

// The creator of the invitation setup would use, which completeSignup makes
// the new member's friend, or null when it can't be used or has no creator.
// Another site can send a person who is still joining to another member's
// /join link, which replaces the web's invitation cookie, so setup names
// this member to make such a swap visible.
async function inviter(hash?: string | null) {
  if (!hash) return null;
  const { rows } = await db.query<{ username: string; displayName: string }>(
    `SELECT username,display_name AS "displayName" FROM profile
    WHERE user_id=(SELECT creator_id FROM invitation WHERE ${usable})`,
    [hash],
  );
  return rows[0] ?? null;
}

// The member's usable invitations, newest first, as Invites lists them, each
// with its creation time and the user ID of everyone who joined through it,
// which the member API sends too.
export async function invitationList(userId: string) {
  // Invites refreshes poll, so this read must not wait for the shared write
  // lock. One statement keeps the list in a single snapshot.
  const { rows } = await db.query(
    `SELECT i.id,i.max_uses,i.uses,i.expires_at,i.created_at,i.token_hash,i.share_token_hash,
    coalesce((SELECT jsonb_agg(jsonb_build_object('user_id',p.user_id,'username',p.username,'display_name',p.display_name))
      FROM invitation_signup s JOIN profile p ON p.user_id=s.user_id
      WHERE s.invitation_id=i.id AND NOT screenr_blocked($1,p.user_id)), '[]') AS joined
   FROM invitation i WHERE creator_id=$1 AND revoked_at IS NULL
   AND expires_at>now() AND uses<max_uses ORDER BY created_at DESC, id DESC`,
    [userId],
  );
  const missing: { id: string; hash: string }[] = [];
  const invitations = rows.map(
    ({ token_hash, share_token_hash, ...invitation }) => {
      const token = shareToken(invitation.id);
      const hash = invitationHash(token);
      // Legacy tokens cannot be recovered. Add a second URL for the same row,
      // preserving the original URL, pending signups, usage, and expiry.
      if (hash !== token_hash && hash !== share_token_hash)
        missing.push({ id: invitation.id, hash });
      return { ...invitation, url: invitationUrl(token) };
    },
  );
  // Only old links and links after a secret rotation take the lock, once.
  if (missing.length)
    await transaction(async (client) => {
      for (const { id, hash } of missing)
        await client.query(
          "UPDATE invitation SET share_token_hash=$1 WHERE id=$2",
          [hash, id],
        );
    });
  return invitations;
}

export async function listInvitations(userId: string) {
  return (await invitationList(userId)).map(
    ({ created_at: _created, joined, url, ...invitation }) => ({
      ...invitation,
      joined: joined.map(
        ({ user_id: _user, ...person }: { user_id: string }) => person,
      ),
      url,
    }),
  );
}

export async function revokeInvitation(userId: string, id: string) {
  if (!isUuid(id)) throw new AppError("Invitation not found.", 404);
  await transaction(async (client) => {
    const result = await client.query(
      "UPDATE invitation SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1::uuid AND creator_id=$2",
      [id, userId],
    );
    if (!result.rowCount) throw new AppError("Invitation not found.", 404);
  });
}
