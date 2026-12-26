"use client";
import { useId, useState } from "react";
import type { ScreenData } from "../server/screens";
import { memberPath } from "../member-routes";
import { Link } from "./pending-navigation";
import { Poster } from "./poster";
import { TitleCard } from "./title-card";
import { PersonPhoto } from "./title-credits";
import {
  ofKind,
  TitleKindButtons,
  type TitleKindFilter,
} from "./title-kind-filter";
import { TitleSynopsis } from "./title-synopsis";

// The page of someone in a title's cast and crew
// (docs/cast-and-crew.md#person-page-implementation): who they are, the
// posters of what they are known for, and every movie and show they acted in,
// directed, or created, newest first. A title opens its page without `from`,
// since no list of titles to save led there.
export function FilmographyView({
  data,
}: {
  // Null while a failed read hides the page. The filter and an opened bio
  // outlive it.
  data: Extract<ScreenData, { kind: "filmography" }> | null;
}) {
  const [kind, setKind] = useState<TitleKindFilter>("all");
  const [openBio, setOpenBio] = useState(false);
  const knownForId = useId();
  if (!data) return null;
  const { person, knownFor, titles } = data;
  const shown = titles.filter(ofKind(kind));
  return (
    <div className="filmography">
      <div className="filmography-header">
        <PersonPhoto person={person} sizes="105px" />
        <div className="filmography-heading">
          <h1>{person.name}</h1>
          {person.department && <p className="muted">{person.department}</p>}
        </div>
      </div>
      {person.biography && (
        <TitleSynopsis
          text={person.biography}
          more="More of the bio"
          open={openBio}
          onOpen={() => setOpenBio(true)}
        />
      )}
      {knownFor.length > 0 && (
        <section className="known-for">
          <h2 id={knownForId}>Known for</h2>
          <ul className="scroll-row known-for-row" aria-labelledby={knownForId}>
            {knownFor.map((title) => (
              <li key={title.id}>
                <Link
                  href={memberPath({ kind: "title", id: title.id })}
                  prefetch={false}
                >
                  <Poster
                    path={title.poster_path}
                    name={title.name}
                    sizes="98px"
                  />
                  <span className="known-for-name">{title.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2>All titles</h2>
        {titles.length > 0 ? (
          <>
            <TitleKindButtons value={kind} onChange={setKind} />
            {shown.length > 0 ? (
              <div className="search-results">
                {shown.map((title) => (
                  <TitleCard key={title.id} title={title} heading="h3" />
                ))}
              </div>
            ) : (
              <p className="empty">
                No {kind === "movie" ? "movies" : "TV shows"} on this list. Try
                All to see the other titles.
              </p>
            )}
          </>
        ) : (
          <p className="empty">
            There are no movies or shows to list that {person.name} acted in,
            directed, or created.
          </p>
        )}
      </section>
    </div>
  );
}
