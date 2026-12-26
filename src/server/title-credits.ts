import type { CreditedPerson } from "../shared";

// The people in a title page's cast and crew row
// (docs/cast-and-crew.md#cast-and-crew-row-implementation), read from the
// details Screenr already requests and stored with them: a movie's directors
// or a show's creators, then the top-billed cast.

const castLimit = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
type Listed = Record<string, unknown> & { id: number; name: string };
const isListed = (entry: unknown): entry is Listed =>
  isRecord(entry) &&
  Number.isSafeInteger(entry.id) &&
  Number(entry.id) > 0 &&
  typeof entry.name === "string" &&
  entry.name.trim() !== "";

// A TMDB image's path, or null for anything else.
export const imagePath = (value: unknown) =>
  typeof value === "string" && /^\/[a-zA-Z0-9._-]+$/.test(value) ? value : null;

const onlyNotes = /^(\([^()]*\)\s*)+$/;
// The part that a cast credit's character names, or null for one that names
// none: a missing or blank one, or only a note, such as "(voice)".
export function namedPart(character: unknown) {
  const part = typeof character === "string" ? character.trim() : "";
  return part && !onlyNotes.test(part) ? part : null;
}

// A movie's directors, or undefined when the crew doesn't say who they are.
function directors(crew: unknown): unknown[] | undefined {
  if (
    !Array.isArray(crew) ||
    !crew.every((entry) => isRecord(entry) && typeof entry.job === "string")
  )
    return undefined;
  return crew.filter((entry) => entry.job === "Director");
}

// The people in a details response: every director in a movie's appended
// `credits`, or everyone in a show's `created_by`, then the first of the cast
// in `credits`, in TMDB's order, which is by billing. Someone credited more
// than once is listed once, at their first place, with every role, including
// a part billed past the cast listed here. Undefined, which keeps the stored
// people, when a list or a person the row would show is missing or malformed.
export function parseCredits(
  raw: Record<string, unknown>,
  kind: "movie" | "tv",
): CreditedPerson[] | undefined {
  const { credits } = raw;
  if (!isRecord(credits) || !Array.isArray(credits.cast)) return undefined;
  const cast: unknown[] = credits.cast;
  const makers = kind === "movie" ? directors(credits.crew) : raw.created_by;
  if (!Array.isArray(makers)) return undefined;
  const listed: unknown[] = [...makers, ...cast.slice(0, castLimit)];
  if (!listed.every(isListed)) return undefined;

  const made = new Set(listed.slice(0, makers.length).map(({ id }) => id));
  const role = (id: number) => {
    const parts = cast
      .filter((entry) => isRecord(entry) && entry.id === id)
      .map((entry) => namedPart((entry as Record<string, unknown>).character))
      .filter((part) => part !== null);
    if (made.has(id)) parts.unshift(kind === "movie" ? "Director" : "Creator");
    return [...new Set(parts)].join(", ") || null;
  };
  const people = new Map<number, CreditedPerson>();
  for (const { id, name, profile_path } of listed)
    if (!people.has(id))
      people.set(id, {
        id,
        name: name.trim(),
        role: role(id),
        photoPath: imagePath(profile_path),
      });
  return [...people.values()];
}
