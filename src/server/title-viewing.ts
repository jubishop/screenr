import type {
  AccessTitle,
  ReleaseTitle,
  Title,
  TitleViewing,
  ViewingAccess,
  ViewingTitle,
  WatchCategory,
} from "../shared";
import {
  getTitleAvailabilities,
  getTitleReleases,
  searchTitles,
} from "./catalog";
import { db, settleAll } from "./db";
import { serviceSettings, type ServiceSettings } from "./streaming-services";
import { comingSince, releaseCalendar } from "./title-release";
import {
  networkServices,
  sectionCategories,
  serviceNetworks,
  serviceProviders,
} from "./watch-sources";

// A title list stops starting provider requests this long after it begins.
const listRefreshMs = 3000;

// Find a title lists at most this many titles in each list, so its reads,
// response, and viewing-option refreshes stay bounded however much the
// circle has saved (docs/title-suggestions.md#implementation).
export const findListLimit = 50;

// The viewer's access to a title, which every title list with viewing
// options sends (docs/title-availability.md#viewing-access): `available`
// when its US options list a subscription or free option from one of
// `serviceIds`, the viewer's saved services, or, while `countFreeServices`
// is on, any free or ad-supported option, or when it is coming to one of
// them; `unmatched` when none holds; and `unknown` when its options could not
// be loaded. Clients show it and never decide it. myServicesFilter applies
// the same rule to stored rows before a list is capped, and both read the
// provider categories behind each viewing section.
function viewingAccess(
  title: ViewingTitle,
  { serviceIds, countFreeServices }: ServiceSettings,
): ViewingAccess {
  if (title.viewing.status === "unavailable") return "unknown";
  return matchingServices(title, serviceIds).length ||
    (countFreeServices &&
      title.viewing.sections.some(
        (section) => section.key === "free" && section.services.length,
      ))
    ? "available"
    : "unmatched";
}

// Only the given services that offer the title by subscription or free, then
// those it is coming to, each once, so a list that combines several people's
// services reveals none of their full lists.
function matchingServices(title: ViewingTitle, serviceIds: string[]) {
  const offered = (key: "subs" | "free") =>
    title.viewing.sections.find((section) => section.key === key)?.services ??
    [];
  return [
    ...new Set(
      [...offered("subs"), ...offered("free"), ...title.comingServices]
        .filter((service) => serviceIds.includes(service.id))
        .map((service) => service.id),
    ),
  ];
}

// The services a show is coming to: its premiere network's, while the
// premiere is ahead or recent (title-release.ts comingNetwork), unless TMDB
// already lists it under Subs. A title whose options could not be loaded has
// none, so its access stays unknown.
function comingServices(viewing: TitleViewing, network: number | null) {
  if (viewing.status === "unavailable") return [];
  const listed = new Set(
    viewing.sections
      .find((section) => section.key === "subs")
      ?.services.map((service) => service.id),
  );
  return networkServices(network).filter((service) => !listed.has(service.id));
}

// Adds each title's access for `services`, and the saved services that offer
// it or that it is coming to, which clients mark.
export function withAccess<T extends Title>(
  titles: ViewingTitle<T>[],
  services: ServiceSettings,
): AccessTitle<T>[] {
  return titles.map((title) => ({
    ...title,
    access: viewingAccess(title, services),
    matchingServiceIds: matchingServices(title, services.serviceIds),
  }));
}

// The My services condition of a title list query, for `title`, the alias of
// the title table: true without `services`, or, given the viewer's service
// settings, whose saved services' TMDB providers and networks it adds to
// `params`, false when the title's stored viewing options, current or stale,
// and its stored release would make its access `unmatched`. A title whose
// options are unknown stays in: the list's refresh may confirm them, and
// clients leave it out until then. A show coming to a saved service stays in
// whatever its options list, as withAccess finds it available.
export function myServicesFilter(
  title: string,
  services: ServiceSettings | null,
  params: unknown[],
) {
  if (!services) return "TRUE";
  const { serviceIds, countFreeServices } = services;
  const providers = `$${params.push(serviceProviders(serviceIds))}::bigint[]`;
  const networks = `$${params.push(serviceNetworks(serviceIds).map(String))}::text[]`;
  const since = `$${params.push(comingSince(releaseCalendar.today()))}::text`;
  const premiere = `${title}.release->>'premiere'`;
  const listed = (category: WatchCategory) =>
    `coalesce(a.availability->'providers'->'${category}','[]')`;
  // An option from one of the services, by subscription or free.
  const saved = (category: WatchCategory) =>
    `EXISTS (SELECT 1 FROM jsonb_array_elements(${listed(category)}) p
        WHERE (p->>'provider_id')::bigint=ANY(${providers}))`;
  // Any free option, while free services count.
  const free = (category: WatchCategory) =>
    countFreeServices
      ? `jsonb_array_length(${listed(category)})>0`
      : saved(category);
  const offers = [
    ...sectionCategories.subs.map(saved),
    ...sectionCategories.free.map(free),
  ].join("\n        OR ");
  // Stored premieres are calendar dates, YYYY-MM-DD, so they compare as text.
  return `((${title}.kind='tv' AND ${title}.release->>'network_id'=ANY(${networks})
      AND ${premiere} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND ${premiere}>=${since})
    OR NOT EXISTS (
    SELECT 1 FROM title_availability a WHERE a.title_id=${title}.id AND a.country='US'
      AND a.fetched_at IS NOT NULL AND NOT (${offers})))`;
}

// Adds each title's viewing options, release status, TMDB user score, and
// the services it is coming to, as every title list shows them.
export async function withViewingOptions<T extends Title>(
  titles: T[],
  refreshDeadline = Infinity,
): Promise<ViewingTitle<T>[]> {
  return (await viewingOptions(titles, refreshDeadline)).map(
    ({ title }) => title,
  );
}

// At home on Want to watch pages and Watch together
// (docs/want-to-watch.md#movies-only-in-theaters): `titles` with their viewing
// options, in their order, leaving out each movie only in theaters. Such a
// movie's release status says In theaters, and its US viewing options loaded
// and list no offer of any kind, rentals and purchases included. A movie
// whose options or release data could not be loaded stays, and so does one
// that `keep` accepts, such as a pick on Watch together.
export async function atHome<T extends Title>(
  titles: T[],
  keep: (title: T) => boolean = () => false,
): Promise<ViewingTitle<T>[]> {
  return (await viewingOptions(titles)).flatMap(({ title, theatersOnly }) =>
    theatersOnly && !keep(title) ? [] : [title],
  );
}

// Each title as withViewingOptions sends it, and whether it is only in
// theaters, as atHome reads it.
async function viewingOptions<T extends Title>(
  titles: T[],
  refreshDeadline = Infinity,
): Promise<{ title: ViewingTitle<T>; theatersOnly: boolean }[]> {
  // Read each cache for the whole list in one query. Stop starting provider
  // requests after three seconds. Existing cache entries remain readable;
  // unconfirmed titles remain visible as unknown. Each in-flight provider
  // request also has the catalog's two-second timeout. Availability and
  // release details refresh side by side within the same deadline.
  const ids = titles.map((title) => title.id);
  const deadline = Math.min(Date.now() + listRefreshMs, refreshDeadline);
  const [availability, statuses] = await settleAll([
    getTitleAvailabilities(ids, deadline),
    getTitleReleases(ids, deadline),
  ]);
  return titles.map((title, index) => {
    const { status, checked_at, sections, offered } = availability[index];
    const { release, tmdb_score, comingNetwork } = statuses[index];
    const viewing = { status, checked_at, sections };
    return {
      title: {
        ...title,
        viewing,
        release,
        tmdb_score,
        comingServices: comingServices(viewing, comingNetwork),
      },
      theatersOnly: release.in_theaters && status !== "unavailable" && !offered,
    };
  });
}

// An In theaters list (docs/want-to-watch.md#in-theaters): the movies among
// `titles` whose release status says In theaters, and those whose release
// data could not be loaded, in the list's order. Shows never count. Release
// data refreshes as for any title list, and no viewing options are read.
export async function inTheaters<T extends Title>(
  titles: T[],
): Promise<ReleaseTitle<T>[]> {
  const movies = titles.filter((title) => title.kind === "movie");
  const statuses = await getTitleReleases(
    movies.map((title) => title.id),
    Date.now() + listRefreshMs,
  );
  return movies
    .map((title, index) => {
      const { release, tmdb_score } = statuses[index];
      return { ...title, release, tmdb_score };
    })
    .filter(
      ({ release }) => release.in_theaters || release.status === "unavailable",
    );
}

// Find a title's search for `viewer`: TMDB's matches with their viewing
// options and the viewer's access to each.
export async function findTitles(query: string, viewer: string) {
  // Reserve the last two seconds for in-flight provider requests and leave a
  // margin before the browser's ten-second search deadline.
  const refreshDeadline = Date.now() + 7000;
  const [results, services] = await settleAll([
    searchTitles(query),
    serviceSettings(viewer),
  ]);
  if (results.length) {
    // The availability cache references a stored title. Search summaries create
    // only missing identities and never replace details or mark them fresh,
    // so a summary-only title fetches its details for its release status.
    // Until those details load, the summary's votes give its TMDB user score.
    // Any unique conflict means the title is stored: a concurrent insert of
    // the same new title can collide on (kind, tmdb_id) before the ID. The
    // TMDB number comes from the ID, `<kind>:<TMDB ID>`.
    await db.query(
      `INSERT INTO title(id,kind,tmdb_id,name,overview,poster_path,release_date,vote_average,vote_count,fetched_at)
      SELECT id,kind,split_part(id,':',2)::bigint,name,overview,poster_path,release_date,vote_average,vote_count,'epoch'::timestamptz
      FROM jsonb_to_recordset($1::jsonb) AS t(id text,kind text,name text,
        overview text,poster_path text,release_date text,vote_average double precision,vote_count integer)
      ON CONFLICT DO NOTHING`,
      [JSON.stringify(results)],
    );
  }
  // The listed score comes from the stored title, never the summary's votes.
  const titles = results.map(
    ({ vote_average: _average, vote_count: _count, ...title }) => title,
  );
  return withAccess(
    await withViewingOptions(titles, refreshDeadline),
    services,
  );
}
