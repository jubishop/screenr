import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Setup, TermsAgreement } from "../../components/sign-in";
import { returnPath } from "../../member-routes";
import { invitationToken } from "../../server/auth";
import { signedIn } from "../../server/session";
import { db } from "../../server/db";
import { setupDetails } from "../../server/invitations";
import { hasAgreed } from "../../server/terms";
export const dynamic = "force-dynamic";
// Sign-in lands here, so members continue to the page they first requested.
// Agreeing to the terms comes first, for new and existing members alike
// (docs/data-and-access.md#terms-agreement), then a new member's profile,
// which names the member whose invitation setup would use.
export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = returnPath((await searchParams).next);
  const session = await signedIn(next);
  if (!(await hasAgreed(session.user.id)))
    return <TermsAgreement next={next} />;
  if (
    (
      await db.query("SELECT 1 FROM profile WHERE user_id=$1", [
        session.user.id,
      ])
    ).rowCount
  )
    redirect(next ?? "/");
  const { photo, google, inviter } = await setupDetails(
    session.user.id,
    invitationToken(await headers()),
  );
  return (
    <Setup
      userId={session.user.id}
      email={session.user.email}
      name={session.user.name}
      verified={session.user.emailVerified}
      next={next}
      photo={photo}
      google={google}
      inviter={inviter}
    />
  );
}
