import type { PoolClient } from "pg";
import {
  AppleSettingsMissing,
  appleTokenStored,
  revokeAppleTokens,
} from "./apple";
import { AppError, db, transaction } from "./db";
import { codeRecipientHash, codeTypes } from "./email";
import { logFailure } from "./log";
import { eraseMentions } from "./mentions";
import { trackErasureBadges } from "./push";
import { eraseReportMentions } from "./reports";

// Members delete their own account from Account on the web and from the
// iPhone app (docs/data-and-access.md#account-deletion), under the account
// deletion decision in docs/product-brief.md.

// Deletion needs a session created in the last ten minutes: the web signs in
// again with an email code on Account, and the app with any sign-in method.
// Better Auth's freshAge uses the same window.
export const freshSignInSeconds = 10 * 60;

// Rounds of revocation that deletion tries while Apple sign-ins keep storing
// newer tokens.
const revocationRounds = 3;

const notDisconnected = () =>
  new AppError(
    "Sign in with Apple could not be disconnected, so your account was not deleted. Please try again later.",
    503,
  );

export async function deleteAccount(userId: string, sessionId: string) {
  const fresh = await db.query(
    `SELECT 1 FROM session WHERE id=$1 AND "userId"=$2
    AND "createdAt">now()-make_interval(secs=>$3)`,
    [sessionId, userId, freshSignInSeconds],
  );
  if (!fresh.rowCount)
    throw new AppError(
      "To delete your account, confirm it’s you again with a new sign-in.",
      403,
    );
  // Apple requires revoking Sign in with Apple when an account is deleted.
  // The tokens live in the account rows that deletion erases, so when Apple
  // does not confirm, nothing is erased and the member can try again. An
  // Apple sign-in during revocation can store a newer token, so erasure
  // starts only once none remains, and otherwise revokes again.
  for (let round = 1; ; round++) {
    await revokeApple(userId);
    const erased = await transaction(async (client) => {
      if (await appleTokenStored(client, userId)) return false;
      await eraseAccounts(client, [userId]);
      return true;
    });
    if (erased) break;
    if (round === revocationRounds) {
      logFailure("apple token replaced", {});
      throw notDisconnected();
    }
  }
  journalDeletion(userId);
}

async function revokeApple(userId: string) {
  try {
    await revokeAppleTokens(userId);
  } catch (error) {
    // Deletion waits until the settings are restored
    // (docs/running-screenr.md#iphone-app-accounts-and-keys).
    if (error instanceof AppleSettingsMissing) {
      logFailure("apple settings missing", {});
      throw new AppError(
        "Sign in with Apple is unavailable right now, so your account was not deleted. Please try again later.",
        503,
      );
    }
    logFailure("apple revoke failed", {}, error);
    throw notDisconnected();
  }
}

// Each deletion prints one line, naming only the user ID, to the journal.
// After a restore from a backup taken earlier, the restore runbook finds
// these lines and erases the accounts again with redeleteAccounts
// (docs/restore-and-patching.md#repeat-account-deletions).
function journalDeletion(userId: string) {
  console.log(JSON.stringify({ event: "account deleted", userId }));
}

// Erases again the accounts that a restore brought back. Apple revocation
// already succeeded before each original deletion. Returns how many of the
// accounts existed.
export async function redeleteAccounts(ids: string[]) {
  return transaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM "user" WHERE id=ANY($1)',
      [ids],
    );
    await eraseAccounts(
      client,
      rows.map((row) => row.id),
    );
    return rows.length;
  });
}

// Better Auth stores a pending code of each of these types under the address,
// though Screenr emails only codeTypes.
const otpTypes = [...codeTypes, "forget-password"];

// Erases these people and every row that refers to them, in the caller's
// transaction. Their entries go with whole conversations. A comment of
// theirs that has someone else's remaining reply becomes an authorless
// "Comment removed" placeholder, so the replies stay. Their mentions leave
// other members' text, and reports' copies of it, with their names. Demo
// circle seeding also uses this to remove the previous circle.
export async function eraseAccounts(client: PoolClient, ids: string[]) {
  const emails = (
    await client.query<{ email: string }>(
      'SELECT email FROM "user" WHERE id=ANY($1)',
      [ids],
    )
  ).rows.map((row) => row.email);
  // Other members' unread notifications from these people, or about replies
  // on their entries, leave their badges
  // (docs/notifications.md#badge-only-updates).
  const queueBadges = await trackErasureBadges(client, ids);
  // Other members' text that mentions them loses their names, and so do
  // reports' copies of it.
  await eraseMentions(client, ids);
  await eraseReportMentions(client, ids);
  // Erasure holds the domain lock, so each comment statement can reach its
  // rows through an index (migration 035). PostgreSQL cannot use one for a
  // subquery under OR, so each such deletion runs as two statements.
  for (const statement of [
    `DELETE FROM comment
      WHERE conversation_id IN (SELECT id FROM conversation WHERE owner_id=ANY($1))`,
    `DELETE FROM comment
      WHERE discussion_post_id IN (SELECT id FROM discussion_post WHERE owner_id=ANY($1))`,
    `UPDATE comment cm SET author_id=NULL,body='[removed]',removed_at=coalesce(removed_at,now())
      WHERE author_id=ANY($1) AND root_id IS NULL AND EXISTS (
        SELECT 1 FROM comment reply WHERE reply.root_id=cm.id
          AND reply.author_id<>ALL($1) AND reply.removed_at IS NULL)`,
    // Their other comments, after any removed replies beneath them.
    "DELETE FROM comment WHERE root_id IN (SELECT id FROM comment WHERE author_id=ANY($1))",
    "DELETE FROM comment WHERE author_id=ANY($1)",
    "UPDATE comment SET addressed_id=NULL WHERE addressed_id=ANY($1)",
    "DELETE FROM feed_item WHERE owner_id=ANY($1)",
    "DELETE FROM review WHERE owner_id=ANY($1)",
    "DELETE FROM watch_progress WHERE owner_id=ANY($1)",
    "DELETE FROM title_comment WHERE owner_id=ANY($1)",
    "DELETE FROM discussion_post WHERE owner_id=ANY($1)",
    "DELETE FROM top_ten_entry WHERE owner_id=ANY($1)",
    "DELETE FROM top_ten WHERE owner_id=ANY($1)",
    "DELETE FROM conversation WHERE owner_id=ANY($1)",
    "DELETE FROM friendship WHERE low_id=ANY($1) OR high_id=ANY($1)",
    "DELETE FROM block WHERE blocker_id=ANY($1) OR blocked_id=ANY($1)",
    // Their invitations, with the signup records of people who joined
    // through them; those members keep their accounts.
    `DELETE FROM invitation_signup WHERE user_id=ANY($1)
      OR invitation_id IN (SELECT id FROM invitation WHERE creator_id=ANY($1))`,
    "DELETE FROM invitation WHERE creator_id=ANY($1)",
    // The profile, photo, sessions, push devices, sign-in accounts, saved
    // services, notifications, reactions, usage rows, activity emails, and
    // Not interested statuses cascade.
    'DELETE FROM "user" WHERE id=ANY($1)',
  ])
    await client.query(statement, [ids]);
  // Better Auth's pending codes name the address in their identifier, which
  // matches exactly, so another address that contains this one keeps its
  // code. Its sign-in states, such as a Google link in progress, name the
  // user ID in their value.
  await client.query(
    `DELETE FROM verification WHERE identifier=ANY($1)
      OR EXISTS (SELECT 1 FROM unnest($2::text[]) id WHERE strpos(value,id)>0)`,
    [
      emails.flatMap((email) =>
        otpTypes.map((type) => `${type}-otp-${email.toLowerCase()}`),
      ),
      ids,
    ],
  );
  // Queued code emails name their recipient only by a hash of the address.
  await client.query("DELETE FROM email_job WHERE recipient_hash=ANY($1)", [
    emails.flatMap((email) =>
      codeTypes.map((type) => codeRecipientHash(type, email)),
    ),
  ]);
  await queueBadges();
}
