import type { RottenTomatoesId } from "../shared";

// A title's Rotten Tomatoes page (docs/title-catalog.md#rotten-tomatoes-link-implementation):
// the Wikidata item that TMDB's external IDs name records the page's path
// under Wikidata's Rotten Tomatoes ID property, P1258.

export const rottenTomatoesProperty = "P1258";

// P1258's format, from its format constraint (P1793) on 2026-12-10, for
// the two kinds of page a title links to: a movie's `m/` page and a show's
// series-level `tv/` page, without a season or episode.
const pagePaths = {
  movie: /^m\/[0-9A-Za-z_][-0-9A-Za-z_'.]*$/,
  tv: /^tv\/[-0-9a-z_']+$/,
} satisfies Record<"movie" | "tv", RegExp>;

// The value when it is a Rotten Tomatoes ID of the kind's page, or null.
export function rottenTomatoesId(
  kind: "movie" | "tv",
  value: unknown,
): RottenTomatoesId {
  return typeof value === "string" && pagePaths[kind].test(value)
    ? value
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The Wikidata item in a details response's appended `external_ids`, such as
// Q190050. Null when TMDB names none. Undefined when the part is missing or
// malformed, or the ID is not an item ID, which keeps the stored item.
export function parseWikidataId(
  raw: Record<string, unknown>,
): string | null | undefined {
  const ids = raw.external_ids;
  if (!isRecord(ids)) return undefined;
  const id = ids.wikidata_id;
  if (id === null || id === undefined || id === "") return null;
  return typeof id === "string" && /^Q[1-9][0-9]*$/.test(id) ? id : undefined;
}

// The Rotten Tomatoes ID among an item's P1258 statements, as Wikidata's
// REST API lists them: a preferred-rank value over a normal-rank one, then
// the first listed. Deprecated statements, statements without a value, and
// values that aren't the kind's page count as none, so an item without a
// usable value gives null. Throws when the answer lacks the statement list's
// shape, which keeps the stored ID.
export function parseRottenTomatoesId(
  data: unknown,
  kind: "movie" | "tv",
): RottenTomatoesId {
  if (!isRecord(data)) throw new Error("Invalid Wikidata statements");
  const statements = data[rottenTomatoesProperty];
  if (statements === undefined) return null;
  if (!Array.isArray(statements))
    throw new Error("Invalid Rotten Tomatoes statements");
  let normal: RottenTomatoesId = null;
  for (const statement of statements) {
    if (!isRecord(statement) || !isRecord(statement.value)) continue;
    const id =
      statement.value.type === "value"
        ? rottenTomatoesId(kind, statement.value.content)
        : null;
    if (!id) continue;
    if (statement.rank === "preferred") return id;
    if (statement.rank === "normal") normal ??= id;
  }
  return normal;
}
