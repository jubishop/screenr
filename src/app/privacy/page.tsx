import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy policy · Screenr" };

// A public page, like the credits, so sign-in providers and app listings can
// link to it. A change to data practices updates this text and its effective
// date in the same change: docs/product-brief.md#public-privacy-policy--2026-10-13
export default function Privacy() {
  return (
    <main className="auth-page">
      <Link href="/" className="brand">
        screenr<span>●</span>
      </Link>
      <article className="auth-card policy">
        <h1>Privacy policy</h1>
        <p className="muted">
          Effective <time dateTime="2026-12-24">December 24, 2026</time>
        </p>
        <p>
          Screenr is a private, invite-only social app for TV and movies. Justin
          Bishop runs it as a non-commercial project. This policy covers the
          website at screenr.club and the Screenr iPhone app: what Screenr
          collects, who can see it, which services help run it, and how to
          delete it. Using Screenr also means agreeing to its{" "}
          <Link href="/terms">Terms of Use</Link>.
        </p>

        <h2>What Screenr collects</h2>
        <ul>
          <li>
            <strong>Account:</strong> your email address and the sign-in methods
            you use: email codes, Google, or Sign in with Apple. Every method
            for the same email address leads to one account.
          </li>
          <li>
            <strong>API key:</strong> if you make a personal API key for your
            own scripts and tools, a one-way hash of the key, its first
            characters, when you made it and last used it, and how many requests
            you made with it on the latest day you used it. A new key continues
            that count, so revoking your key doesn&rsquo;t clear it. Screenr
            emails you each time you make one.
          </li>
          <li>
            <strong>Terms agreement:</strong> when you agreed to the Terms of
            Use and confirmed you&rsquo;re 18 or older, and which version of the
            terms you agreed to.
          </li>
          <li>
            <strong>Profile:</strong> your display name, username, and optional
            photo.
          </li>
          <li>
            <strong>Friends:</strong> your friend requests, friendships, and
            blocks; the invitation you joined through; and the invitations you
            create, with who joined through each.
          </li>
          <li>
            <strong>Activity:</strong> your watch statuses and last-finished
            dates, Want to watch saves, recommendations, ratings, reviews, top
            10, posts, comments, replies, reactions, and saved streaming
            services.
          </li>
          <li>
            <strong>Our picks:</strong> each title you and a friend save to
            watch together, with who added it and when, and the friend you last
            saved one with. Screenr deletes a pick when either of you removes it
            or marks it watched together, and when your friendship ends.
          </li>
          <li>
            <strong>Your AI agent&rsquo;s recommendations:</strong> if an AI
            agent with your API key recommends titles to you, each title, the
            agent&rsquo;s reason for it, any note you add, when it was added and
            last changed, and whether and when you dismissed it or the agent
            withdrew it; and when you last opened the list. Screenr keeps past
            recommendations until you delete your account.
          </li>
          <li>
            <strong>Notifications:</strong> your notifications and which ones
            you have read, your activity email setting, the friends whose
            activity you chose to be notified about, and in the iPhone app, your
            push notification settings and devices. Only you can see which
            friends&rsquo; activity notifies you; ending a friendship turns it
            off. Screenr deletes a notification more than a year old once you
            have read it, or while you can&rsquo;t see it, as after a block, an
            ended friendship, or a removed post; unread notifications you can
            see stay until you read them.
          </li>
          <li>
            <strong>Reports:</strong> when you report a post, comment, review,
            or profile, Screenr keeps your reason, any note you add, and a copy
            of what you reported as you saw it, such as its text or the
            profile&rsquo;s name and photo, with who you are and who wrote it.
            Screenr keeps a report until you or the member you reported deletes
            their account.
          </li>
          <li>
            <strong>Suspensions:</strong> if Screenr&rsquo;s operator suspends
            your account, Screenr records when the suspension began and keeps
            that record until the operator lifts it or your account is deleted.
          </li>
          <li>
            <strong>Usage records:</strong> described under Usage measurement
            below.
          </li>
        </ul>

        <h2>Who can see it</h2>
        <p>
          Nothing members share is public. Every profile and post requires
          signing in.
        </p>
        <ul>
          <li>
            <strong>You and your current friends</strong> see your watch
            activity, ratings, reviews, recommendations, and posts, and only
            that group can comment on them. A friendship needs a request and an
            acceptance, except that joining through an invitation makes you
            friends with the person who created it.
          </li>
          <li>
            <strong>Only you</strong>, and scripts and tools with your API key,
            see what your AI agent recommends to you, its reasons, and your
            notes. Friends see only what you then do with a title, such as Want
            to watch, with nothing saying it came from an agent.
          </li>
          <li>
            <strong>You and one friend</strong> see the titles the two of you
            save in Our picks. Your other friends don&rsquo;t, even one you save
            the same title with.
          </li>
          <li>
            <strong>Others in a conversation</strong> see the comments you write
            on a friend&rsquo;s posts and activity, including that
            friend&rsquo;s other friends. That does not show them your own
            activity.
          </li>
          <li>
            <strong>Any signed-in member</strong> can see your display name,
            username, photo, friends list, and top 10. People you may know can
            suggest you to friends of your friends, naming your mutual friends.
          </li>
          <li>
            <strong>Friends of your friends</strong> may see anonymous counts in
            Find a title, such as &ldquo;3 friends of friends also recommend
            this.&rdquo; Your recommendations, Want to watch saves, and current
            Watching or Caught up statuses can add to these counts, which never
            name anyone.
          </li>
          <li>
            <strong>The creator of your invitation</strong> sees your display
            name and username on it.
          </li>
          <li>
            <strong>Screenr&rsquo;s operator</strong> sees each report: what was
            reported, who wrote it, who reported it, and why. Screenr never
            tells the reported member who reported them. The operator may remove
            reported content for everyone, including its author, or remove a
            reported profile&rsquo;s photo and display name. The operator may
            also suspend the member who wrote it: a suspended member is signed
            out and can&rsquo;t sign in, and their profile and everything they
            wrote are hidden from everyone until the operator lifts the
            suspension. Apart from signing them out, suspension deletes nothing.
          </li>
          <li>
            <strong>Unfriending</strong> immediately ends access to each
            other&rsquo;s posts, reviews, and threads, and hides your comments
            on each other&rsquo;s content. <strong>Blocking</strong> also hides
            each person&rsquo;s profile and content from the other, including
            comments in mutual friends&rsquo; conversations.
          </li>
          <li>
            <strong>Through the API:</strong> a member&rsquo;s personal API key
            lets their own scripts, tools, and AI agents read what that member
            can see in the apps, under the same rules. So your friends&rsquo;
            scripts and AI agents may read what your friends can see of yours,
            such as your activity and comments, until you unfriend or block
            them, and may keep copies of it. Screenr can&rsquo;t remove those
            copies, even if you later unfriend or block the friend or delete
            what they hold. Other members&rsquo; scripts can read your friends
            list and top 10 as the apps show them, without when you made each
            friend or added or moved each title, which only your friends see.
          </li>
        </ul>

        <h2>Services that help run Screenr</h2>
        <ul>
          <li>
            <strong>Synteq</strong> provides the server that runs Screenr and
            holds its database.
          </li>
          <li>
            <strong>Cloudflare</strong> carries all traffic to screenr.club and
            stores Screenr&rsquo;s encrypted backups.
          </li>
          <li>
            <strong>Resend</strong> delivers sign-in codes and, if you turn them
            on, activity emails. It receives your email address and the message.
            Activity emails name the person and title involved and contain no
            comment text. Resend also emails Screenr&rsquo;s operator about each
            new report, saying only what kind of item was reported.
          </li>
          <li>
            <strong>Pushover</strong> sends Screenr&rsquo;s operator a phone
            alert about each new report. Like the email, it says only what kind
            of item was reported, with no names and nothing anyone wrote.
          </li>
          <li>
            <strong>TMDB</strong> (The Movie Database) supplies movie and TV
            details, images, and streaming availability, which comes from
            JustWatch. Screenr&rsquo;s server sends TMDB your title searches
            without identifying you. Your browser loads streaming service logos
            directly from TMDB.
          </li>
          <li>
            <strong>Google</strong> runs Google sign-in and shares your email
            address, name, and profile picture with Screenr. Screenr stores its
            own copy of the picture as your photo unless you choose another or
            remove it, so your browser never loads it from Google.
          </li>
          <li>
            <strong>Apple</strong> runs Sign in with Apple, which lets you share
            a Hide My Email address instead of your own; Screenr&rsquo;s email
            still reaches you through it. Apple also delivers iPhone push
            notifications. Each one carries only a notification ID, your unread
            count, and a generic &ldquo;New activity on Screenr&rdquo; alert.
            The app then fetches the details from Screenr, so comment text never
            passes through Apple.
          </li>
          <li>
            <strong>Sentry</strong> receives crash, error, and performance
            reports from the iPhone app, unless you turn them off, and error
            reports from Screenr&rsquo;s server. App reports identify you only
            by an opaque Screenr user ID, with no name, email address, or IP
            address, and contain no screenshots, searches, or anything you
            write. Server reports contain only technical details, such as the
            type of error, where in Screenr&rsquo;s code it happened, and
            sometimes an opaque user ID. They never include anything you write.
            If you send feedback from the iPhone app, even with its reports off,
            Sentry also receives your message with that user ID, any screenshots
            you attach, and recent app logs, which contain no user content. App
            reports and feedback also carry technical details about your iPhone,
            such as its model, its iOS and Screenr versions, and its language,
            region, and time zone settings.
          </li>
          <li>
            <strong>YouTube</strong> plays trailers. Nothing loads from YouTube
            until you press Play trailer. YouTube&rsquo;s own privacy policy
            applies to its player.
          </li>
        </ul>

        <h2>Usage measurement</h2>
        <p>
          Screenr measures how it is used in its own database, with no
          third-party analytics. It records:
        </p>
        <ul>
          <li>
            Each day you use Screenr, with whether you used the website, the
            iPhone app, or both.
          </li>
          <li>
            Each Want to watch save, with the title, the date, where in Screenr
            you saved it, and whether a friend was recommending it at the time,
            never which friend. Screenr also notes whether you later marked the
            title Watching, Caught up, or Finished.
          </li>
        </ul>
        <p>
          The usage report shows only weekly totals, never figures for
          individual members, and none of these records go to third parties.
          They are deleted after 12 months.
        </p>

        <h2>Cookies and sign-in</h2>
        <p>
          The website uses a cookie to keep you signed in and another to
          remember an invitation while you join. The iPhone app keeps its
          sign-in token in the iPhone&rsquo;s Keychain. It also adds the movies
          and shows you have interacted with to Spotlight search on your iPhone;
          that index stays on the iPhone and is removed when you sign out or
          delete your account. Screenr&rsquo;s sign-in records the IP address
          and browser of each session, and uses IP addresses to limit repeated
          sign-in requests. Signing out deletes that session&rsquo;s record. A
          session you stop using expires about 30 days after you last used it,
          and Screenr deletes its record, with any push notification device
          registered through it, within a day after it expires. Screenr uses no
          advertising or tracking cookies.
        </p>

        <h2>No ads or selling</h2>
        <p>
          Screenr shows no ads, does not sell or rent your information, and uses
          no third-party analytics or advertising trackers.
        </p>

        <h2>Your choices</h2>
        <ul>
          <li>
            Change your display name, username, or photo, or remove your photo,
            in Account.
          </li>
          <li>
            Delete your comments and posts, withdraw a recommendation or status,
            take a title off Our picks, unfriend someone, or block them.
          </li>
          <li>
            Report a post, comment, review, or profile to Screenr&rsquo;s
            operator. A reported post, comment, or review no longer shows for
            you.
          </li>
          <li>
            Make, rotate, or revoke your API key in Account, or in Settings in
            the iPhone app. Rotating or revoking it stops the old key working
            right away.
          </li>
          <li>
            Turn activity emails on or off in Account, and notifications about a
            friend&rsquo;s activity on or off on their profile. In the iPhone
            app, choose which kinds of push notifications you receive.
          </li>
          <li>
            Turn off Send problem reports in Settings in the iPhone app, in
            versions after 1.1. While it&rsquo;s off, that iPhone sends no
            crash, error, or performance reports. Turning it off also deletes
            reports still waiting to be sent, but not ones already sent.
            Feedback still goes when you send it.
          </li>
        </ul>

        <h2>Deleting your account</h2>
        <p>
          Delete your account from Account on the website or from You &rarr;
          Settings in the iPhone app. Screenr first confirms it&rsquo;s you: the
          website emails you a sign-in code, and the app asks you to sign in
          again with an email code or a sign-in method connected to your
          account. Then it asks you to confirm the deletion. The app also
          removes its sign-in token from your iPhone. You can also email{" "}
          <a href="mailto:screenr@jubishop.com">screenr@jubishop.com</a> to
          delete your account.
        </p>
        <p>
          Deleting an account is permanent. It erases your sessions and push
          devices, API key, terms agreement, profile and photo, friendships,
          invitations, blocks, recommendations, your AI agent&rsquo;s
          recommendations with their reasons and your notes, watch statuses,
          reviews, top 10, Our picks, reactions, notifications, usage records,
          the reports you made, and reports about you or what you wrote. Your
          posts, reviews, and comments about titles are removed along with their
          conversations, as are the conversations on your recommendations and
          watch statuses. Your comments in other members&rsquo; conversations
          are erased; one that has replies becomes &ldquo;Comment removed&rdquo;
          so the replies remain. Where friends mentioned you, your name is
          removed from their text. If you used Sign in with Apple, Screenr also
          revokes its access with Apple.
        </p>
        <p>
          Screenr also deletes an account that never finishes setup. If you sign
          in but never create your profile, Screenr deletes the account, with
          your email address, and revokes any Sign in with Apple access, once 30
          days have passed since you first signed in and you&rsquo;re no longer
          signed in anywhere.
        </p>
        <p>
          Deleted information stays in Screenr&rsquo;s encrypted backups until
          they expire. Backups keep seven daily and four weekly copies, so this
          takes about a month.
        </p>

        <h2>Adults only</h2>
        <p>
          Screenr is for people 18 or older. Every member confirms they&rsquo;re
          18 or older when they agree to the Terms of Use, before using Screenr.
        </p>
        <p>
          Where the law requires it, the iPhone app asks Apple for your age
          category when it opens and doesn&rsquo;t let you in unless it shows
          you&rsquo;re 18 or older. The app checks it on your iPhone; Screenr
          never receives or keeps it.
        </p>

        <h2>Changes</h2>
        <p>
          When this policy changes, the new version will appear on this page
          with a new effective date.
        </p>

        <h2>Contact</h2>
        <p>
          Questions about your information or this policy:{" "}
          <a href="mailto:screenr@jubishop.com">screenr@jubishop.com</a>
        </p>

        <Link className="text-button" href="/">
          Back to Screenr →
        </Link>
      </article>
    </main>
  );
}
