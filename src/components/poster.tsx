import Image from "next/image";
import { initial } from "./initial";

export function Poster({
  path,
  name,
  large = false,
  sizes = large ? "180px" : "72px",
}: {
  path: string | null;
  name: string;
  large?: boolean;
  sizes?: string;
}) {
  return (
    <div className={`poster ${large ? "large" : ""}`}>
      <PosterArt path={path} name={name} sizes={sizes} />
    </div>
  );
}

// A poster's picture, or the title's initial without one, inside an element
// with the `poster` class.
export function PosterArt({
  path,
  name,
  sizes,
}: {
  path: string | null;
  name: string;
  sizes: string;
}) {
  return path ? (
    <Image
      src={`https://image.tmdb.org/t/p/w342${path}`}
      alt={`${name} poster`}
      fill
      sizes={sizes}
    />
  ) : (
    <span aria-hidden="true">{initial(name)}</span>
  );
}
