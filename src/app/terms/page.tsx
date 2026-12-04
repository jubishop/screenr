import type { Metadata } from "next";
import Link from "next/link";
import { termsVersion } from "../../shared";

export const metadata: Metadata = { title: "Terms of Use · Screenr" };

// The effective date, which is the terms' version, as the page shows it.
const effective = new Date(`${termsVersion}T00:00:00Z`).toLocaleDateString(
  "en-US",
  { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" },
);

// A public page, like the privacy policy, that every member agrees to before
// using Screenr. A change that members must agree to again changes the text
// and `termsVersion`, its effective date, together:
// docs/product-brief.md#terms-of-use-and-adults-only--2026-11-09
export default function Terms() {
  return (
    <main className="auth-page">
      <Link href="/" className="brand">
        screenr<span>●</span>
      </Link>
      <article className="auth-card policy">
        <h1>Terms of Use</h1>
        <p className="muted">
          Effective <time dateTime={termsVersion}>{effective}</time>
        </p>
        <p>
          Screenr is a private, invite-only social app for TV and movies. Justin
          Bishop runs it as a non-commercial project. These terms cover the
          website at screenr.club and the Screenr iPhone app. You agree to them
          before you use Screenr, and the{" "}
          <Link href="/privacy">privacy policy</Link> describes what Screenr
          does with your information.
        </p>

        <h2>Adults only</h2>
        <p>
          You must be 18 or older to use Screenr. Only invite people who are 18
          or older.
        </p>

        <h2>Zero tolerance for objectionable content and abuse</h2>
        <p>
          Screenr has zero tolerance for objectionable content and abusive
          members. Don&rsquo;t post, write, or choose as your display name or
          photo anything that:
        </p>
        <ul>
          <li>Harasses, bullies, threatens, or intimidates anyone.</li>
          <li>
            Attacks people for their race, ethnicity, religion, gender, sexual
            orientation, disability, or any other part of who they are.
          </li>
          <li>Is sexually explicit or exploits anyone.</li>
          <li>Shows or encourages violence or self-harm.</li>
          <li>Is spam, a scam, or advertising.</li>
          <li>
            Shares someone else&rsquo;s private information, impersonates
            someone, or breaks the law or anyone&rsquo;s rights.
          </li>
        </ul>
        <p>
          Don&rsquo;t abuse Screenr itself either, such as by getting around a
          block or a suspension, using another member&rsquo;s account, or trying
          to break or overload the service.
        </p>

        <h2>Reports, removal, and suspension</h2>
        <p>
          Report any post, comment, review, or profile that breaks these terms,
          and block anyone you don&rsquo;t want to hear from. Screenr&rsquo;s
          operator reviews reports and may remove content, remove a
          profile&rsquo;s photo or display name, or suspend a member, at any
          time and without notice. A suspended member can&rsquo;t sign in, and
          their profile and everything they wrote are hidden from everyone.
          Screenr also refuses posts, comments, reviews, and display names that
          contain blocked words.
        </p>

        <h2>Your content</h2>
        <p>
          What you write on Screenr stays yours. You let Screenr store it and
          show it to the members who can see it, as the privacy policy
          describes, until you or Screenr&rsquo;s operator removes it. You are
          responsible for what you post.
        </p>

        <h2>Movie and TV information</h2>
        <p>
          Title details, artwork, and streaming availability come from TMDB and
          JustWatch, and may be incomplete or out of date. See the{" "}
          <Link href="/credits">catalog credits</Link>.
        </p>

        <h2>No warranty</h2>
        <p>
          Screenr is provided as it is, without any warranty, and may change,
          pause, or end at any time. To the extent the law allows, Screenr and
          its operator aren&rsquo;t liable for any loss or harm from using it,
          including anything other members post.
        </p>

        <h2>Leaving Screenr</h2>
        <p>
          You can delete your account at any time from Account on the website or
          from You &rarr; Settings in the iPhone app.
        </p>

        <h2>Changes</h2>
        <p>
          When these terms change, the new version will appear on this page with
          a new effective date, and Screenr will ask you to agree to it before
          you continue.
        </p>

        <h2>Contact</h2>
        <p>
          Questions about these terms:{" "}
          <a href="mailto:screenr@jubishop.com">screenr@jubishop.com</a>
        </p>

        <Link className="text-button" href="/">
          Back to Screenr →
        </Link>
      </article>
    </main>
  );
}
