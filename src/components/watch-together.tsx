"use client";
import { Link } from "./pending-navigation";
import { useState } from "react";
import type { ScreenData } from "../server/screens";
import type { AccessTitle, ReleaseTitle } from "../shared";
import { memberPath } from "../member-routes";
import { TitleCard } from "./title-card";
import {
  ofKind,
  TitleKindButtons,
  type TitleKindFilter,
} from "./title-kind-filter";
import { ServicesPrompt, ViewingAttribution } from "./title-services";
import { Avatar } from "./avatar";
import { InTheatersList, ListModeSwitch, type ListRoute } from "./list-mode";

type Page = Extract<ScreenData, { kind: "watch-together" }>;
type AtHomePage = Exclude<Page, { mode: "theaters" }>;

// Watch together (docs/watch-together.md). Our picks, the titles either of
// the two saved for them both, lead each mode. At home then lists every title
// both want to watch but the movies only in theaters, their services first,
// with free options too unless the viewer's setting leaves them out. In
// theaters lists the picks and shared movies in US theaters now. A title in
// both shows only in Our picks.
export function WatchTogether({
  data,
  route,
}: {
  // Null while a failed read hides the page.
  data: Page | null;
  route: ListRoute;
}) {
  // The title-type filter outlives a failed read, as the iPhone app's does.
  const [filter, setFilter] = useState<TitleKindFilter>("all");
  if (!data) return null;
  // Who added a pick, or undefined for a title that isn't one. The viewer
  // leads the participants.
  const [viewer] = data.participants;
  const addedBy: AddedBy = ({ addedBy: id }) => {
    const adder = data.participants.find((person) => person.user_id === id);
    return adder && `Added by ${adder === viewer ? "you" : adder.display_name}`;
  };
  return (
    <>
      <div className="page-heading">
        <h1 className="page-title">Watch together</h1>
        <p className="participants">
          {data.participants.map((person, index) => (
            <span key={person.user_id}>
              {index > 0 && " & "}
              <span className="participant">
                <Avatar person={person} />
                <Link
                  href={memberPath({
                    kind: "profile",
                    username: person.username,
                  })}
                  prefetch={false}
                >
                  {person.display_name}
                </Link>
              </span>
            </span>
          ))}
        </p>
        <p>
          {"mode" in data
            ? "Movies in US theaters now that you saved for the two of you or both want to watch, newest first."
            : data.countFreeServices
              ? "Titles you saved for the two of you, then everything you both want to watch. Your services and free options first, then your other shared titles."
              : "Titles you saved for the two of you, then everything you both want to watch. Your services first, then your other shared titles."}
        </p>
      </div>
      <ListModeSwitch route={route} />
      {"mode" in data ? (
        <InTheaters data={data} addedBy={addedBy} />
      ) : (
        <AtHome
          data={data}
          addedBy={addedBy}
          route={route}
          filter={filter}
          setFilter={setFilter}
        />
      )}
    </>
  );
}

// The page's picks, and the shared titles that aren't among them.
function lists<
  Pick extends { id: string },
  Shared extends { id: string },
>(data: { picks?: Pick[]; titles: Shared[] }) {
  const picks = data.picks ?? [];
  const picked = new Set(picks.map((title) => title.id));
  return {
    picks,
    shared: data.titles.filter((title) => !picked.has(title.id)),
  };
}
type AddedBy = (title: { addedBy?: string }) => string | undefined;
// Shows in place of the shared titles when each one is among the picks.
const allPicks = {
  heading: "All in Our picks.",
  message:
    "Every title here that you both want to watch is one you saved for the two of you.",
};

function OurPicks({
  picks,
  addedBy,
}: {
  picks: ((AccessTitle | ReleaseTitle) & { addedBy: string })[];
  addedBy: AddedBy;
}) {
  if (!picks.length) return null;
  return (
    <section className="watch-section" aria-label="Our picks">
      <h2>Our picks</h2>
      <p className="small muted">
        Saved just for the two of you. Newest first.
      </p>
      <div className="search-results">
        {picks.map((title) => (
          <TitleCard
            key={title.id}
            title={title}
            heading="h3"
            shared
            from="watch_together"
            mark={addedBy(title)}
          />
        ))}
      </div>
    </section>
  );
}

// A pick whose release data could not be loaded joins the shared movies
// under Availability unknown.
function InTheaters({
  data,
  addedBy,
}: {
  data: Extract<Page, { mode: "theaters" }>;
  addedBy: AddedBy;
}) {
  const { picks, shared } = lists(data);
  return (
    <>
      <OurPicks
        picks={picks.filter((title) => title.release.in_theaters)}
        addedBy={addedBy}
      />
      <InTheatersList
        titles={[
          ...picks.filter((title) => !title.release.in_theaters),
          ...shared,
        ]}
        heading="Both want to watch"
        mark={addedBy}
        noun="shared movie"
        empty={
          data.titles.some((title) => title.release.in_theaters)
            ? allPicks
            : {
                heading: "No shared movies in theaters.",
                message:
                  "When you both want to watch a movie that is in US theaters now, it will appear here.",
              }
        }
        from="watch_together"
      />
    </>
  );
}

function AtHome({
  data,
  addedBy,
  route,
  filter,
  setFilter,
}: {
  data: AtHomePage;
  addedBy: AddedBy;
  route: ListRoute;
  filter: TitleKindFilter;
  setFilter: (filter: TitleKindFilter) => void;
}) {
  const { viewerHasServices, hasSharedTitles, countFreeServices } = data;
  const { picks, shared } = lists(data);
  const visiblePicks = picks.filter(ofKind(filter));
  const visible = shared.filter(ofKind(filter));
  // Why no shared title shows: every one of the selected type already a pick,
  // none of that type, every one a movie only in theaters, or nothing shared.
  const empty: {
    heading: string;
    message: string;
    link?: { href: string; label: string };
  } = data.titles.some(ofKind(filter))
    ? allPicks
    : data.titles.length
      ? {
          heading: `No shared ${filter === "movie" ? "movies" : "TV shows"} yet.`,
          message: "Try All to see your other shared choices.",
        }
      : hasSharedTitles
        ? {
            heading: "Only in theaters right now.",
            message:
              "The movies you both want to watch are in US theaters now, with no way to watch them at home yet.",
            link: {
              href: memberPath({ ...route, mode: "theaters" }),
              label: "See In theaters",
            },
          }
        : {
            heading: "No shared titles yet.",
            message:
              "When you both add a title to Want to watch, it will appear here.",
            link: { href: "/search", label: "Find a title" },
          };
  return (
    <>
      <TitleKindButtons value={filter} onChange={setFilter} />
      {!viewerHasServices && <ServicesPrompt />}
      <OurPicks picks={visiblePicks} addedBy={addedBy} />
      <section aria-label="Shared titles">
        {visible.length > 0 && <h2>Both want to watch</h2>}
        <p className="small muted watch-together-count">
          {visible.length} shared {visible.length === 1 ? "title" : "titles"}
        </p>
        {(
          [
            [
              "available",
              "Ready to watch",
              countFreeServices
                ? "On a service either of you has, or free. Newest shared matches first."
                : "On a service either of you has. Newest shared matches first.",
            ],
            [
              "unmatched",
              "Not on your services",
              countFreeServices
                ? "No listed options match your saved services or offer free viewing."
                : "No listed options match your saved services.",
            ],
            [
              "unknown",
              "Availability unknown",
              "We could not confirm viewing options for these shared titles.",
            ],
          ] as const
        ).map(([access, heading, description]) => {
          const matches = visible.filter((title) => title.access === access);
          if (!matches.length) return null;
          return (
            <section
              className="watch-section"
              aria-label={heading}
              key={access}
            >
              <h3>{heading}</h3>
              <p className="small muted">{description}</p>
              <div className="search-results">
                {matches.map((title) => (
                  <TitleCard
                    key={title.id}
                    title={title}
                    heading="h4"
                    shared
                    from="watch_together"
                  />
                ))}
              </div>
            </section>
          );
        })}
      </section>
      {visiblePicks.length + visible.length > 0 && <ViewingAttribution />}
      {visible.length === 0 && (
        <div className="empty-card">
          <h2>{empty.heading}</h2>
          <p>{empty.message}</p>
          {empty.link && (
            <Link href={empty.link.href} prefetch={false}>
              {empty.link.label}
            </Link>
          )}
        </div>
      )}
    </>
  );
}
