import { Link } from "./pending-navigation";
import type { ReactNode } from "react";
import type {
  AccessTitle,
  FilmographyTitle,
  ReleaseTitle,
  Title,
} from "../shared";
import { memberPath, type TitleOrigin } from "../member-routes";
import { Poster } from "./poster";
import { TitleServices } from "./title-services";
import { TitleStatus } from "./title-status";
import { Icon } from "./icons";

// The kind and release year, such as "TV show · 2022", or only the kind when
// the release date is unknown.
export function titleDetails(title: Pick<Title, "kind" | "release_date">) {
  const kind = title.kind === "movie" ? "Movie" : "TV show";
  const year = title.release_date.slice(0, 4);
  return year ? `${kind} · ${year}` : kind;
}

// One row in a title list, such as search results or Watch together. The
// heading level follows the list's place in the page outline. `from` tells
// the title page where a Want to watch save started, for usage telemetry.
// `mark` notes the title's place in the list, such as a Caught up show on a
// Watching page. Children, such as Friends recommend's recommenders and
// action, follow the link beneath its text, wherever larger text puts that
// (.title-card-extra in titles.css), `menu`, a More actions menu, sits in the
// card's upper right corner, and `poster`, a button that plays the title's
// trailer, covers the space the link keeps for one, all outside the link,
// which can't hold controls. A card with either of the last two has children.
// Titles in an In theaters list carry no viewing options, so their cards show
// none, and past recommendations carry no release status either. A title on a
// person's page carries what they did on it, and no release status or
// synopsis.
export function TitleCard({
  title,
  heading: Heading,
  from,
  mark,
  menu,
  poster,
  children,
}: {
  title: AccessTitle | ReleaseTitle | FilmographyTitle | Title;
  heading: "h2" | "h3" | "h4";
  from?: TitleOrigin;
  mark?: string;
  menu?: ReactNode;
  poster?: ReactNode;
  children?: ReactNode;
}) {
  const link = (
    <Link
      className="search-result"
      href={memberPath({ kind: "title", id: title.id, from })}
      prefetch={false}
    >
      {poster ? (
        <div className="poster" />
      ) : (
        <Poster path={title.poster_path} name={title.name} />
      )}
      <div>
        <Heading>{title.name}</Heading>
        <p className="muted">{titleDetails(title)}</p>
        {mark && <p className="title-mark">{mark}</p>}
        {"role" in title && title.role && <p className="muted">{title.role}</p>}
        {"release" in title && <TitleStatus release={title.release} />}
        {"overview" in title && title.overview && (
          <p className="small overview">{title.overview}</p>
        )}
        {"viewing" in title && (
          <TitleServices
            viewing={title.viewing}
            comingServices={title.comingServices}
            matchingServiceIds={title.matchingServiceIds}
          />
        )}
      </div>
      <Icon name="chevron" />
    </Link>
  );
  return children ? (
    <div className="title-card">
      {link}
      {poster}
      {menu}
      <div className="title-card-extra">
        <div>
          <Heading
            className="name-space"
            data-name={title.name}
            aria-hidden="true"
          />
          {children}
        </div>
      </div>
    </div>
  ) : (
    link
  );
}
