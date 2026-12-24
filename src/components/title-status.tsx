import {
  rottenTomatoesURL,
  type RottenTomatoesId,
  type TitleRelease,
  type TmdbScore,
} from "../shared";

// A title's US release status, such as "In theaters · Digital Dec 9", as the
// server derived it for today (docs/title-availability.md#release-status-implementation),
// with TMDB's user score beside it: the TMDB logo and a whole percentage,
// such as 73% (docs/title-catalog.md#tmdb-user-score-implementation). Title
// cards show the two together. A title page shows the release status in Where
// to watch, and the score above the synopsis, followed by a text link to the
// title's Rotten Tomatoes page, which opens in a new tab
// (docs/title-catalog.md#rotten-tomatoes-link-implementation). The text comes
// from the screen data, never the reader's clock, so server and hydration
// markup match. Nothing shows without a release label, a score, or a link,
// including when the release data could not be loaded.
export function TitleStatus({
  release,
  score,
  rottenTomatoes,
}: {
  release?: TitleRelease;
  score?: TmdbScore;
  rottenTomatoes?: RottenTomatoesId;
}) {
  const labels =
    release?.status === "ok"
      ? [
          ...(release.in_theaters ? ["In theaters"] : []),
          ...release.upcoming.map((date) => date.label),
        ]
      : [];
  const scored = typeof score === "number";
  if (!labels.length && !scored && !rottenTomatoes) return null;
  return (
    <div className="title-status">
      {labels.length > 0 && (
        <p className="release-status">{labels.join(" · ")}</p>
      )}
      {scored && (
        <p className="tmdb-score">
          <img src="/tmdb.svg" width="77" height="10" alt="TMDB" />
          {score}%
        </p>
      )}
      {rottenTomatoes && (
        <p className="rotten-tomatoes">
          <a
            href={rottenTomatoesURL(rottenTomatoes)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Rotten Tomatoes
          </a>
        </p>
      )}
    </div>
  );
}
