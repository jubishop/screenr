"use client";
import { Link } from "./pending-navigation";
import { useState } from "react";
import type { ScreenData } from "../server/screens";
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

// Watch together (docs/watch-together.md). At home lists every title both
// people want to watch but the movies only in theaters, their services
// first, with free options too unless the viewer's setting leaves them out.
// In theaters lists the shared movies in US theaters now.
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
            ? "Movies you both want to watch that are in US theaters now, newest shared first."
            : data.countFreeServices
              ? "Everything you both want to watch. Your services and free options first, then your other shared picks."
              : "Everything you both want to watch. Your services first, then your other shared picks."}
        </p>
      </div>
      <ListModeSwitch route={route} />
      {"mode" in data ? (
        <InTheatersList
          titles={data.titles}
          noun="shared movie"
          empty={{
            heading: "No shared movies in theaters.",
            message:
              "When you both want to watch a movie that is in US theaters now, it will appear here.",
          }}
          from="watch_together"
        />
      ) : (
        <AtHome
          data={data}
          route={route}
          filter={filter}
          setFilter={setFilter}
        />
      )}
    </>
  );
}

function AtHome({
  data: { titles, viewerHasServices, hasSharedTitles, countFreeServices },
  route,
  filter,
  setFilter,
}: {
  data: AtHomePage;
  route: ListRoute;
  filter: TitleKindFilter;
  setFilter: (filter: TitleKindFilter) => void;
}) {
  const visible = titles.filter(ofKind(filter));
  // Why no title shows: none of the selected type, every shared title a
  // movie only in theaters, or nothing shared.
  const empty = titles.length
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
      <p className="small muted watch-together-count">
        {visible.length} shared {visible.length === 1 ? "title" : "titles"}
      </p>
      {!viewerHasServices && <ServicesPrompt />}
      <section aria-label="Shared titles">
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
              "We could not confirm viewing options for these shared picks.",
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
              <h2>{heading}</h2>
              <p className="small muted">{description}</p>
              <div className="search-results">
                {matches.map((title) => (
                  <TitleCard
                    key={title.id}
                    title={title}
                    heading="h3"
                    shared
                    from="watch_together"
                  />
                ))}
              </div>
            </section>
          );
        })}
      </section>
      {visible.length > 0 && <ViewingAttribution />}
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
