import Image from "next/image";
import { useId } from "react";
import type { CreditedPerson } from "../shared";
import { initial } from "./initial";

// The cast and crew row (docs/cast-and-crew.md#cast-and-crew-row-implementation):
// a movie's directors or a show's creators, then the top-billed cast, in one
// row that scrolls sideways. Each person opens their TMDB page in a new tab.
// A title with nobody to show has no section.
export function TitleCredits({ people }: { people: CreditedPerson[] }) {
  const headingId = useId();
  if (!people.length) return null;
  return (
    <section className="title-credits">
      <h2 id={headingId}>Cast and crew</h2>
      {/* The role keeps the list one for VoiceOver in Safari, which drops a
          list without markers. */}
      <ul
        role="list"
        className="scroll-row credits-row"
        aria-labelledby={headingId}
      >
        {people.map(({ id, name, role, photoPath }) => (
          <li key={id}>
            <a
              href={`https://www.themoviedb.org/person/${id}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="poster credit-photo">
                {photoPath ? (
                  <Image
                    src={`https://image.tmdb.org/t/p/h632${photoPath}`}
                    alt=""
                    fill
                    sizes="80px"
                  />
                ) : (
                  <span aria-hidden="true">{initial(name)}</span>
                )}
              </span>
              <span className="credit-name">{name}</span>
              {role && (
                <>
                  {" "}
                  <span className="credit-role">{role}</span>
                </>
              )}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
