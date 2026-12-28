import {
  invitationAvailable,
  iphoneBrowser,
} from "../../../../server/invitation-pickup";

// An invitation link where Screenr isn't installed, since the app opens the
// link itself: docs/website.md#invitation-links
export default async function Join(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!(await invitationAvailable(token)))
    return (
      <section className="container notice">
        <p className="eyebrow">Invitation</p>
        <h1>This invitation is no longer available.</h1>
        <p>
          It may have been used already, or have expired. Ask the friend who
          sent it for a new link.
        </p>
      </section>
    );
  if (iphoneBrowser(request.headers))
    return new Response(null, {
      status: 307,
      headers: {
        "Cache-Control": "private, no-store",
        Location: `/join/${token}/install`,
      },
    });
  return (
    <section className="container notice">
      <p className="eyebrow">You’re invited</p>
      <h1>Open this invitation on your iPhone.</h1>
      <p>
        Screenr needs an iPhone. Open this same link there to install the app
        and join your friends.
      </p>
    </section>
  );
}
