import type { ContentRating } from "../shared";

// A title's US content rating (docs/title-catalog.md#content-rating-implementation):
// an MPA rating for a movie and a TV Parental Guidelines rating for a show,
// read from the details Screenr already requests and stored with them. No
// other country's rating stands in.

// TMDB's US lists, /certification/movie/list and /certification/tv/list, on
// 2026-12-10, without NR, which shows nothing. A movie accepts only the movie
// list and a show only the TV list.
export const contentRatings = {
  movie: ["G", "PG", "PG-13", "R", "NC-17"],
  tv: ["TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"],
} as const satisfies Record<"movie" | "tv", readonly string[]>;

// The value, trimmed, when it is on the kind's list, or null.
export function contentRating(
  kind: "movie" | "tv",
  value: unknown,
): ContentRating {
  const rating = typeof value === "string" ? value.trim() : "";
  return (contentRatings[kind] as readonly string[]).includes(rating)
    ? rating
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The rating in a details response: a movie's from its appended
// `release_dates`, a show's from its appended `content_ratings`. Undefined
// when that part, its results, or a movie's US release list is missing or
// malformed, which keeps the stored rating. A well-formed part without a
// usable US rating gives null.
export function parseContentRating(
  raw: Record<string, unknown>,
  kind: "movie" | "tv",
): ContentRating | undefined {
  const part = raw[kind === "movie" ? "release_dates" : "content_ratings"];
  if (!isRecord(part) || !Array.isArray(part.results)) return undefined;
  const us = part.results.find(
    (result) => isRecord(result) && result.iso_3166_1 === "US",
  ) as Record<string, unknown> | undefined;
  if (us === undefined) return null;
  if (kind === "tv") return contentRating(kind, us.rating);
  if (!Array.isArray(us.release_dates)) return undefined;
  // The first certification that isn't blank from a theatrical release
  // (TMDB type 3), else a limited one (type 2), else any other type.
  const certified = us.release_dates.filter(
    (release): release is Record<string, unknown> =>
      isRecord(release) &&
      typeof release.certification === "string" &&
      release.certification.trim() !== "",
  );
  const chosen =
    certified.find((release) => release.type === 3) ??
    certified.find((release) => release.type === 2) ??
    certified[0];
  return contentRating(kind, chosen?.certification);
}
