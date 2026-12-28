import { AppStoreButton, guides } from "./shell";

export default function Landing() {
  return (
    <>
      <section className="container hero" aria-labelledby="hero-title">
        <div>
          <p className="eyebrow">TV and movies with friends</p>
          <h1 id="hero-title">
            Your next great watch
            <br />
            <em>starts with a friend.</em>
          </h1>
          <p className="lead">
            See what your friends are watching, what they recommend, and what
            they thought. Keep your own top 10, and talk about every show and
            movie with the people you know.
          </p>
          <div className="actions">
            <AppStoreButton />
            <a className="text-link" href={guides}>
              Take a guided tour <span aria-hidden="true">↗</span>
            </a>
          </div>
          <p className="hero-note">
            For iPhone · Joining takes an invitation from someone already on
            Screenr
          </p>
        </div>
        <div className="stage">
          <p className="stage-note">
            What your friends are watching, all in one place.
          </p>
          <div className="stage-phones">
            <img
              src="/images/feed.webp"
              width="640"
              height="1392"
              alt="The Circle feed: Theo is watching Ted Lasso, another member wants to watch it with a reply from Priya, and Priya finished and reviewed The Princess Bride."
            />
            <img
              src="/images/title.webp"
              width="640"
              height="1392"
              alt="The Ted Lasso title page with Recommend to friends, Add to top 10, a Want to watch status, Rate or review, Recommended by Priya, and where to watch it in the United States."
            />
          </div>
          <p className="stage-label">
            <span aria-hidden="true">✳</span>
            <span>
              Recommendations from people you know.
              <br />
              Conversations that stay among friends.
            </span>
          </p>
        </div>
      </section>
      <div className="strip">
        <div className="container">
          <p>Recommendations from people you know</p>
          <p>Shared with friends, not strangers</p>
          <p>Invite-only, with no ads</p>
        </div>
      </div>
    </>
  );
}
