import { Link } from "./pending-navigation";
import type { AccessTitle } from "../shared";
import { useInteractive } from "./client";

// Where a title streams, then the services an upcoming show is coming to
// (docs/title-availability.md#viewing-access), marking `matchingServiceIds`,
// the saved services that the server found offer it or that it is coming to.
export function TitleServices({
  viewing,
  comingServices,
  matchingServiceIds: owned,
  shared = false,
}: Pick<AccessTitle, "viewing" | "comingServices" | "matchingServiceIds"> & {
  shared?: boolean;
}) {
  if (viewing.status === "unavailable")
    return <p className="small muted">Viewing options unknown.</p>;
  const names = (services: { id: string; name: string }[]) =>
    services.map((service, index) => (
      <span key={service.id}>
        {index > 0 && ", "}
        {owned.includes(service.id) ? (
          <strong>
            {service.name} <span className="service-match">✓</span>
          </strong>
        ) : (
          service.name
        )}
      </span>
    ));
  return (
    <div className="title-services small">
      {viewing.sections.map((section) => (
        <p key={section.key}>
          {section.key === "free" ? "Free on " : "On "}
          {names(section.services)}
        </p>
      ))}
      {comingServices.length > 0 && <p>Coming to {names(comingServices)}</p>}
      {owned.length > 0 && (
        <p className="service-match">
          {shared
            ? "Included in either person’s saved services"
            : "Included in your saved services"}
        </p>
      )}
      {viewing.sections.length === 0 && comingServices.length === 0 && (
        <p className="muted">No subscription or free options listed.</p>
      )}
      {viewing.status === "stale" && (
        <p className="muted">Older availability. Check title details.</p>
      )}
    </div>
  );
}

export function ViewingAttribution() {
  return (
    <p className="small muted viewing-attribution">
      US availability from{" "}
      <a
        href="https://www.justwatch.com/"
        target="_blank"
        rel="noopener noreferrer"
      >
        JustWatch
      </a>
      . Open a title for details.
    </p>
  );
}

// Shown above a list that matches the viewer's saved services when they have
// none: Watch together and profile title lists.
export function ServicesPrompt() {
  return (
    <p className="services-prompt">
      <Link href="/account#streaming-services" prefetch={false}>
        Save your streaming services to see what you can watch right now.
      </Link>
    </p>
  );
}

// Where My services keeps titles, as its messages name the place: on the
// viewer's saved services, or free as well unless the viewer's setting leaves
// other free services out. Until the screen loads, free services count, as
// they do by default.
export function myServicesPlace(countFreeServices: boolean | null) {
  return countFreeServices === false
    ? " on your services"
    : " on your services or free";
}

// What the list shows now, for the note beside My services. It says "Showing",
// not "Show", which beside a switch that is off could name what is off.
function myServicesNote(on: boolean, countFreeServices: boolean | null) {
  if (!on) return "Showing all titles.";
  return countFreeServices === false
    ? "Showing only titles on your saved services."
    : "Showing only titles that are free or on your saved services.";
}

// The My services filter on Find a title and profile title lists, off until
// the viewer turns it on. It narrows a list to titles whose `access` is
// `available`: on the viewer's saved services, or free while
// `countFreeServices` is on (docs/title-availability.md#viewing-access). The
// button waits for the page to be interactive.
export function MyServicesFilter({
  on,
  onChange,
  countFreeServices,
  disabled = false,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  countFreeServices: boolean | null;
  disabled?: boolean;
}) {
  const interactive = useInteractive();
  return (
    <div className="service-filter">
      <button
        type="button"
        className={on ? "primary" : "secondary"}
        aria-pressed={on}
        disabled={!interactive || disabled}
        onClick={() => onChange(!on)}
      >
        My services
      </button>
      <p className="small muted">
        {myServicesNote(on, countFreeServices)}{" "}
        <Link href="/account" prefetch={false}>
          Edit services
        </Link>
      </p>
    </div>
  );
}

// With My services on, how many titles it hides because their viewing
// options are unknown.
export function UnknownViewingNote({ count }: { count: number }) {
  if (!count) return null;
  return (
    <p className="small muted">
      {count} {count === 1 ? "title has" : "titles have"} unknown viewing
      options. Turn off My services to see {count === 1 ? "it" : "them"}.
    </p>
  );
}
