import Image from "next/image";
import { useId } from "react";
import type { CreditedPerson } from "../shared";
import { memberPath } from "../member-routes";
import { initial } from "./initial";
import { Link } from "./pending-navigation";

// The cast and crew row (docs/cast-and-crew.md#cast-and-crew-row-implementation):
// a movie's directors or a show's creators, then the top-billed cast, in one
// row that scrolls sideways. Each person opens the page of their movies and
// shows. A title with nobody to show has no section.
export function TitleCredits({ people }: { people: CreditedPerson[] }) {
  const headingId = useId();
  if (!people.length) return null;
  return (
    <section className="title-credits">
      <h2 id={headingId}>Cast and crew</h2>
      <ul className="scroll-row credits-row" aria-labelledby={headingId}>
        {people.map((person) => (
          <li key={person.id}>
            <Link
              href={memberPath({ kind: "filmography", id: `${person.id}` })}
              prefetch={false}
            >
              <PersonPhoto person={person} sizes="80px" />
              <span className="credit-name">{person.name}</span>
              {person.role && (
                <>
                  {" "}
                  <span className="credit-role">{person.role}</span>
                </>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Someone's round photo, or their initial without one. Their name is beside
// it, so it reads as nothing.
export function PersonPhoto({
  person: { name, photoPath },
  sizes,
}: {
  person: Pick<CreditedPerson, "name" | "photoPath">;
  sizes: string;
}) {
  return (
    <span className="poster credit-photo">
      {photoPath ? (
        <Image
          src={`https://image.tmdb.org/t/p/h632${photoPath}`}
          alt=""
          fill
          sizes={sizes}
        />
      ) : (
        <span aria-hidden="true">{initial(name)}</span>
      )}
    </span>
  );
}
