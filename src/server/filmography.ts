import { AppError, db } from "./db";
import {
  currentDetails,
  detailsTimeout,
  fetchCatalog,
  isRecord,
  parseTitle,
} from "./catalog";
import { imagePath } from "./title-credits";
import { parseScore, tmdbScore } from "./title-score";
import type { Filmography, FilmographyTitle } from "../shared";

// The page that lists a person's movies and shows
// (docs/cast-and-crew.md#person-page-implementation), from one TMDB request
// for the person with every credit they have.

const knownForLimit = 8;
// Known for counts a movie part billed within the first ten of the cast, and
// a show acted in for at least this many episodes, so cameos stay out.
const leadingBilling = 10;
const regularEpisodes = 5;
// TMDB's TV genres for talk shows and news.
const talkAndNews = new Set<unknown>([10767, 10763]);
// The crew jobs that list a title, in the order a role names them.
const makerJobs = ["Creator", "Director"];
// A character that means the person appeared as themselves, such as "Self -
// Guest" or "Himself/Host", but not one such as "Self-Made Man".
const asThemselves =
  /^(self|himself|herself|themselves)(?![\p{L}\p{N}]|-\p{L})/iu;
// A character that is only a note, such as "(voice)", which names no part.
const onlyNotes = /^(\([^()]*\)\s*)+$/;

// A listed title, with everything the person did on it.
type Work = {
  title: Omit<FilmographyTitle, "role">;
  votes: number;
  jobs: Set<string>;
  characters: Set<string>;
  // Whether they are billed among the first in a movie.
  leading: boolean;
  episodes: number;
};

function invalidPerson(): never {
  throw new AppError("The catalog returned an invalid person.", 502);
}

// What the page shows, read from TMDB's person with `combined_credits`
// appended. A person or credit without the shape Screenr reads makes the
// whole answer invalid.
export function parseFilmography(raw: unknown, id: number): Filmography {
  if (
    !isRecord(raw) ||
    raw.id !== id ||
    typeof raw.name !== "string" ||
    !raw.name.trim() ||
    !isRecord(raw.combined_credits) ||
    !Array.isArray(raw.combined_credits.cast) ||
    !Array.isArray(raw.combined_credits.crew)
  )
    invalidPerson();
  const { cast, crew } = raw.combined_credits;
  const works = new Map<string, Work>();
  // The credited title, or undefined for one that the page leaves out.
  const workOf = (credit: Record<string, unknown>) => {
    const kind = credit.media_type;
    if (kind !== "movie" && kind !== "tv") invalidPerson();
    if (
      credit.adult === true ||
      (kind === "tv" &&
        Array.isArray(credit.genre_ids) &&
        credit.genre_ids.some((genre) => talkAndNews.has(genre)))
    )
      return undefined;
    const { overview: _overview, ...title } = parseTitle(credit, kind);
    const score = parseScore(credit);
    const work = works.get(title.id) ?? {
      title: { ...title, tmdb_score: tmdbScore(score) },
      votes: score.vote_count ?? 0,
      jobs: new Set(),
      characters: new Set(),
      leading: false,
      episodes: 0,
    };
    works.set(title.id, work);
    return work;
  };
  for (const credit of cast as unknown[]) {
    if (!isRecord(credit)) invalidPerson();
    const character = words(credit.character);
    if (character && asThemselves.test(character)) continue;
    const work = workOf(credit);
    if (!work) continue;
    if (character && !onlyNotes.test(character)) work.characters.add(character);
    if (typeof credit.order === "number" && credit.order < leadingBilling)
      work.leading = true;
    if (typeof credit.episode_count === "number")
      work.episodes += credit.episode_count;
  }
  for (const credit of crew as unknown[]) {
    if (!isRecord(credit) || typeof credit.job !== "string") invalidPerson();
    if (makerJobs.includes(credit.job)) workOf(credit)?.jobs.add(credit.job);
  }

  const listed = [...works.values()].sort(newestFirst);
  return {
    person: {
      id,
      name: raw.name.trim(),
      department: words(raw.known_for_department),
      biography: words(raw.biography)?.replace(/\r\n?/g, "\n") ?? null,
      photoPath: imagePath(raw.profile_path),
    },
    knownFor:
      listed.length > knownForLimit
        ? listed
            .filter(isKnownFor)
            .sort((a, b) => b.votes - a.votes)
            .slice(0, knownForLimit)
            .map(({ title: { id, name, poster_path } }) => ({
              id,
              name,
              poster_path,
            }))
        : [],
    titles: listed.map((work) => ({ ...work.title, role: role(work) })),
  };
}

// Text without the space around it, or null when there is none.
const words = (value: unknown) =>
  (typeof value === "string" && value.trim()) || null;

// What the person did on a title, such as "Director, as Mr. Skip".
function role({ jobs, characters }: Work) {
  const parts = makerJobs.filter((job) => jobs.has(job));
  if (characters.size) parts.push(`as ${[...characters].join(", ")}`);
  return parts.join(", ") || null;
}

// The newest release first, then titles without a date, whose empty date
// sorts last, then by name and ID.
function newestFirst({ title: a }: Work, { title: b }: Work) {
  if (a.release_date !== b.release_date)
    return a.release_date < b.release_date ? 1 : -1;
  return (
    a.name.localeCompare(b.name, "en") ||
    a.id.localeCompare(b.id, "en", { numeric: true })
  );
}

const isKnownFor = ({ title, jobs, leading, episodes }: Work) =>
  title.kind === "movie"
    ? leading || jobs.has("Director")
    : episodes >= regularEpisodes || jobs.has("Creator");

// The person's page, from the stored copy while it is current, and otherwise
// from one TMDB request, which `beforeFirst` can refuse for a person never
// stored. As for title details, a failed refresh shows the stored copy and
// waits five minutes, even when TMDB no longer has the person, so only a
// person never stored depends on TMDB.
export async function getFilmography(
  id: string,
  beforeFirst: () => void,
): Promise<Filmography> {
  const personId = /^[1-9]\d*$/.test(id) ? Number(id) : NaN;
  if (!Number.isSafeInteger(personId)) throw personNotFound();
  const stored = (
    await db.query<{ filmography: Filmography; current: boolean }>(
      `SELECT filmography,${currentDetails} FROM filmography WHERE person_id=$1`,
      [personId],
    )
  ).rows[0];
  if (stored?.current) return stored.filmography;
  if (!stored) beforeFirst();
  let fresh: Filmography;
  try {
    fresh = await fetchCatalog(
      "person",
      `/person/${personId}?append_to_response=combined_credits`,
      detailsTimeout(stored),
      (raw) => parseFilmography(raw, personId),
    );
  } catch (error) {
    if (stored) {
      await db.query(
        "UPDATE filmography SET retry_after=now()+interval '5 minutes' WHERE person_id=$1",
        [personId],
      );
      return stored.filmography;
    }
    throw error instanceof AppError && error.status === 404
      ? personNotFound()
      : error;
  }
  // The stored JSON answers this read too, so later reads, whose keys come in
  // the database's order, send the same body and version.
  return (
    await db.query<{ filmography: Filmography }>(
      `INSERT INTO filmography(person_id,filmography) VALUES($1,$2::jsonb)
      ON CONFLICT(person_id) DO UPDATE SET filmography=excluded.filmography,
        fetched_at=now(),retry_after=NULL
      RETURNING filmography`,
      [personId, JSON.stringify(fresh)],
    )
  ).rows[0].filmography;
}
const personNotFound = () => new AppError("Person not found.", 404);
