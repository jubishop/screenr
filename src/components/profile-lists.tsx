"use client";
import { Link } from "./pending-navigation";
import { useState } from "react";
import type { AccessTitle, Person } from "../shared";
import type { ScreenData } from "../server/screens";
import type { WatchingStatus } from "../server/profile-lists";
import { memberPath } from "../member-routes";
import { TitleCard } from "./title-card";
import {
  ofKind,
  TitleKindButtons,
  type TitleKindFilter,
} from "./title-kind-filter";
import {
  MyServicesFilter,
  myServicesPlace,
  ServicesPrompt,
  UnknownViewingNote,
  ViewingAttribution,
} from "./title-services";
import { Avatar } from "./avatar";
import { InTheatersList, ListModeSwitch, type ListRoute } from "./list-mode";

// A profile's title lists (docs/want-to-watch.md): the owner's Want to watch,
// Watching, and Recommends pages. Each lists every title in its status,
// newest first, marking the viewer's matching services, with the title-type
// and My services filters. Want to watch also switches to In theaters, the
// owner's movies in US theaters now. Selecting a title opens its page, where
// the viewer changes their own choices.

type WantToWatchPage = Extract<ScreenData, { kind: "want-to-watch" }>;
type WatchingPage = Extract<ScreenData, { kind: "watching" }>;
type RecommendsPage = Extract<ScreenData, { kind: "recommends" }>;

export function WantToWatch({
  data,
  user,
  route,
}: {
  // Null while a failed read hides the page.
  data: WantToWatchPage | null;
  user: Person;
  route: ListRoute;
}) {
  const filters = useListFilters();
  if (!data) return null;
  const { owner } = data;
  const own = owner.user_id === user.user_id;
  const wants = own ? "you want" : `${owner.display_name} wants`;
  return (
    <>
      <ListHeading
        name="Want to watch"
        owner={owner}
        introduction={
          "mode" in data
            ? `Movies ${wants} to watch that are in US theaters now, newest first.`
            : `Titles ${wants} to watch, newest first.`
        }
      />
      <ListModeSwitch route={route} />
      {"mode" in data ? (
        <InTheatersList
          titles={data.titles}
          noun="movie"
          empty={
            !data.hasWantToWatch
              ? {
                  heading: "No Want to watch titles yet.",
                  message: own
                    ? "When you add movies to Want to watch, the ones in US theaters now appear here."
                    : `When ${owner.display_name} adds movies to Want to watch, the ones in US theaters now appear here.`,
                  findTitle: own,
                }
              : {
                  heading: "Nothing in theaters right now.",
                  message: own
                    ? "None of your Want to watch movies are in US theaters now."
                    : `None of ${owner.display_name}’s Want to watch movies are in US theaters now.`,
                }
          }
        />
      ) : (
        <TitleList
          label="Want to watch titles"
          titles={data.titles}
          hasTitles={data.hasWantToWatch}
          viewerHasServices={data.viewerHasServices}
          countFreeServices={data.countFreeServices}
          none={{
            heading: "No Want to watch titles yet.",
            message: own
              ? "When you add titles to Want to watch, they appear here."
              : `When ${owner.display_name} adds titles to Want to watch, they appear here.`,
            findTitle: own,
          }}
          theatersOnly={{
            heading: "Only in theaters right now.",
            message: own
              ? "Your Want to watch movies are in US theaters now, with no way to watch them at home yet."
              : `${owner.display_name}’s Want to watch movies are in US theaters now, with no way to watch them at home yet.`,
            inTheaters: memberPath({ ...route, mode: "theaters" }),
          }}
          filters={filters}
        />
      )}
    </>
  );
}

// Watching titles and Caught up shows together, each Caught up show marked.
export function Watching({
  data,
  user,
}: {
  data: WatchingPage | null;
  user: Person;
}) {
  const filters = useListFilters();
  if (!data) return null;
  const { owner } = data;
  const own = owner.user_id === user.user_id;
  return (
    <>
      <ListHeading
        name="Watching"
        owner={owner}
        introduction={`Titles ${own ? "you’re" : `${owner.display_name} is`} watching or caught up on, newest first.`}
      />
      <TitleList
        label="Watching titles"
        titles={data.titles}
        hasTitles={data.hasWatching}
        viewerHasServices={data.viewerHasServices}
        countFreeServices={data.countFreeServices}
        none={{
          heading: "No Watching titles yet.",
          message: own
            ? "When you mark a title Watching or Caught up, it appears here."
            : `When ${owner.display_name} marks a title Watching or Caught up, it appears here.`,
          findTitle: own,
        }}
        filters={filters}
      />
    </>
  );
}

export function Recommends({
  data,
  user,
}: {
  data: RecommendsPage | null;
  user: Person;
}) {
  const filters = useListFilters();
  if (!data) return null;
  const { owner } = data;
  const own = owner.user_id === user.user_id;
  return (
    <>
      <ListHeading
        name="Recommends"
        owner={owner}
        introduction={`Titles ${own ? "you recommend" : `${owner.display_name} recommends`}, newest first.`}
      />
      <TitleList
        label="Recommended titles"
        titles={data.titles}
        hasTitles={data.hasRecommends}
        viewerHasServices={data.viewerHasServices}
        countFreeServices={data.countFreeServices}
        none={{
          heading: "No recommended titles yet.",
          message: own
            ? "When you recommend a title, it appears here."
            : `When ${owner.display_name} recommends a title, it appears here.`,
          findTitle: own,
        }}
        filters={filters}
      />
    </>
  );
}

// A list's title-type and My services filters. Each visit starts them at All
// and off, and they outlive a failed read that hides the list, as the iPhone
// app's filter does.
function useListFilters() {
  const [kind, setKind] = useState<TitleKindFilter>("all");
  const [myServices, setMyServices] = useState(false);
  return { kind, setKind, myServices, setMyServices };
}
type ListFilters = ReturnType<typeof useListFilters>;

function ListHeading({
  name,
  owner,
  introduction,
}: {
  name: string;
  owner: Person;
  introduction: string;
}) {
  return (
    <div className="page-heading">
      <h1 className="page-title">{name}</h1>
      <p className="participants">
        <span className="participant">
          <Avatar person={owner} />
          <Link
            href={memberPath({ kind: "profile", username: owner.username })}
            prefetch={false}
          >
            {owner.display_name}
          </Link>
        </span>
      </p>
      <p>{introduction}</p>
    </div>
  );
}

// Every title in one list, in the server's order, narrowed by the filters.
// My services keeps the titles the viewer can watch on their services, or
// free while their setting counts free services, as Find a title's filter
// does, and a note counts those it hides because their viewing options are
// unknown. `none` says the owner has no titles in the list, and
// `theatersOnly`, on Want to watch At home, that every one is a movie only in
// theaters, linking to In theaters.
function TitleList({
  label,
  titles,
  hasTitles,
  viewerHasServices,
  countFreeServices,
  none,
  theatersOnly,
  filters: { kind, setKind, myServices, setMyServices },
}: {
  label: string;
  titles: (AccessTitle & { status?: WatchingStatus })[];
  hasTitles: boolean;
  viewerHasServices: boolean;
  countFreeServices: boolean;
  none: { heading: string; message: string; findTitle: boolean };
  theatersOnly?: { heading: string; message: string; inTheaters: string };
  filters: ListFilters;
}) {
  const ofType = titles.filter(ofKind(kind));
  const shown = myServices
    ? ofType.filter((title) => title.access === "available")
    : ofType;
  const unknown = ofType.filter((title) => title.access === "unknown").length;
  const kindName = { all: "titles", movie: "movies", tv: "TV shows" }[kind];
  const where = myServices ? myServicesPlace(countFreeServices) : "";
  const empty = !hasTitles
    ? none
    : !titles.length && theatersOnly
      ? theatersOnly
      : !ofType.length
        ? {
            heading: `No ${kindName} on this list.`,
            message: "Try All to see the other titles.",
          }
        : !shown.length
          ? {
              heading: `No ${kindName}${where}.`,
              message: `Turn off My services to see all ${kindName}.`,
            }
          : null;
  return (
    <>
      <MyServicesFilter
        on={myServices}
        onChange={setMyServices}
        countFreeServices={countFreeServices}
      />
      <TitleKindButtons value={kind} onChange={setKind} />
      <p className="small muted watch-together-count">
        {shown.length} {shown.length === 1 ? "title" : "titles"}
        {where}
      </p>
      {myServices && <UnknownViewingNote count={unknown} />}
      {!viewerHasServices && <ServicesPrompt />}
      {shown.length > 0 && (
        <section className="search-results" aria-label={label}>
          {shown.map((title) => (
            <TitleCard
              key={title.id}
              title={title}
              heading="h2"
              mark={title.status === "caught_up" ? "Caught up" : undefined}
            />
          ))}
        </section>
      )}
      {empty && (
        <div className="empty-card">
          <h2>{empty.heading}</h2>
          <p>{empty.message}</p>
          {"findTitle" in empty && empty.findTitle && (
            <Link href="/search" prefetch={false}>
              Find a title
            </Link>
          )}
          {"inTheaters" in empty && (
            <Link href={empty.inTheaters} prefetch={false}>
              See In theaters
            </Link>
          )}
        </div>
      )}
      {shown.length > 0 && <ViewingAttribution />}
    </>
  );
}
