import type { Metadata } from "../../head";

export const metadata: Metadata = {
  title: "Catalog credits · Screenr",
  description: "Where Screenr’s movie, TV, and streaming details come from.",
};

export default function Credits() {
  return (
    <article className="document">
      <h1>Catalog credits</h1>
      <img src="/tmdb.svg" width="120" height="16" alt="TMDB" />
      <p>
        Streaming availability comes from{" "}
        <a href="https://www.justwatch.com/">JustWatch</a>, and movie and TV
        details and images from <a href="https://www.themoviedb.org/">TMDB</a>.
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </p>
    </article>
  );
}
