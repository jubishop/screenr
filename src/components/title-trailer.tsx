"use client";
import { useEffect, useRef } from "react";
import type { Trailer } from "../shared";
import { useInteractive } from "./client";
import { Icon } from "./icons";
import { PosterArt } from "./poster";

// A title page's poster when the title has a trailer: one button that opens
// the player and, while it is open, closes it. Its badge says which.
export function TrailerPoster({
  path,
  name,
  open,
  onOpen,
}: {
  path: string | null;
  name: string;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const interactive = useInteractive();
  return (
    <button
      type="button"
      className="poster large"
      aria-label={open ? "Close trailer" : "Play trailer"}
      disabled={!interactive}
      onClick={(event) => {
        // Safari doesn't focus a button that is clicked, and closing removes
        // the player, which had the focus.
        if (open) event.currentTarget.focus();
        onOpen(!open);
      }}
    >
      <PosterArt path={path} name={name} sizes="180px" />
      <span className="play-badge">
        <Icon name={open ? "stop" : "play"} />
      </span>
    </button>
  );
}

// Nothing loads from YouTube until this renders, once the viewer presses the
// poster.
export function TrailerPlayer({
  name,
  trailer,
}: {
  name: string;
  trailer: Trailer;
}) {
  const player = useRef<HTMLIFrameElement>(null);
  useEffect(() => player.current?.focus(), []);
  return (
    <div className="title-trailer">
      <iframe
        ref={player}
        className="trailer-player"
        src={`https://www.youtube.com/embed/${trailer.key}?autoplay=1&playsinline=1`}
        title={`${name} trailer: ${trailer.name}`}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
      />
      <p>
        <a
          href={`https://www.youtube.com/watch?v=${trailer.key}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Watch on YouTube
        </a>{" "}
        <span className="small muted">
          If the trailer cannot play here, watch it on YouTube.
        </span>
      </p>
    </div>
  );
}
