import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Support · Screenr" };

// A public page, like the privacy policy and terms, so the website, iPhone app,
// and App Store listing can link to it.
export default function Support() {
  return (
    <main className="auth-page">
      <Link href="/" className="brand">
        screenr<span>●</span>
      </Link>
      <article className="auth-card policy">
        <h1>Support</h1>
        <p>
          Screenr is a private, invite-only social app for TV and movies, run by
          Justin Bishop as a non-commercial project. For help with your account,
          a report, a bug, or anything else, email{" "}
          <a href="mailto:screenr@jubishop.com">screenr@jubishop.com</a>.
        </p>

        <h2>Reporting content or profiles</h2>
        <p>
          You can report any post, comment, review, or profile that breaks the{" "}
          <Link href="/terms">Terms of Use</Link>. On the website and in the
          iPhone app, use the Report action on a post, comment, review, or
          reply, or Report from a profile&rsquo;s menu.
        </p>
        <p>
          Choose a reason and submit the report. A reported post, comment, or
          review immediately stops showing for you, and Screenr offers to block
          its author. Screenr&rsquo;s operator reviews every report within 24
          hours and may remove the content, remove a profile&rsquo;s photo or
          display name, or suspend the member. Screenr never tells the reported
          member who reported them.
        </p>

        <h2>Blocking someone</h2>
        <p>
          You can block someone from their profile or right after reporting
          their content. Blocking ends any friendship between you, prevents new
          friend requests while the block is active, and hides each
          person&rsquo;s profile and content from the other, including comments
          in mutual friends&rsquo; conversations.
        </p>
        <p>
          To unblock someone later, open Friends and choose Unblock under
          Blocked people.
        </p>

        <h2>Deleting your account</h2>
        <p>
          Delete your account from Account on the website or from You &rarr;
          Settings in the iPhone app. Screenr first confirms it&rsquo;s you with
          an email code or a fresh sign-in, then asks you to confirm. You can
          also email{" "}
          <a href="mailto:screenr@jubishop.com">screenr@jubishop.com</a> to
          delete your account.
        </p>
        <p>
          Deletion is immediate and permanent. It erases your profile, photo,
          sessions, push devices, friendships, invitations, blocks, activity,
          notifications, and reports, and revokes Sign in with Apple access if
          you used it. Your posts, reviews, and title comments are removed with
          their conversations; comments you wrote in other members&rsquo;
          conversations that have replies become &ldquo;Comment removed&rdquo;
          so the replies remain.
        </p>

        <h2>Suspended accounts</h2>
        <p>
          When Screenr&rsquo;s operator suspends an account, all of its sessions
          end immediately, the member can&rsquo;t sign in, and that email
          address can&rsquo;t sign up again. Their profile and everything they
          wrote are hidden from everyone, while their data stays intact.
        </p>
        <p>
          If your account is suspended and you think it is a mistake, write to{" "}
          <a href="mailto:screenr@jubishop.com">screenr@jubishop.com</a>.
          Screenr&rsquo;s operator can review the suspension and lift it.
        </p>

        <h2>Policies and credits</h2>
        <p>
          See the <Link href="/privacy">Privacy policy</Link>,{" "}
          <Link href="/terms">Terms of Use</Link>, and{" "}
          <Link href="/credits">Catalog credits</Link>.
        </p>

        <Link className="text-button" href="/">
          Back to Screenr →
        </Link>
      </article>
    </main>
  );
}
