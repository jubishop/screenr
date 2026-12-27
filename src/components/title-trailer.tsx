"use client";
import { useEffect, useRef, type RefObject } from "react";
import type { Trailer } from "../shared";
import { useInteractive } from "./client";
import { Icon, type IconName } from "./icons";
import { PosterArt } from "./poster";

// A poster that is one button. Its badge shows what pressing it does.
function PosterButton({
  path,
  name,
  label,
  badge,
  large = false,
  onPress,
}: {
  path: string | null;
  name: string;
  label: string;
  badge: IconName;
  large?: boolean;
  onPress: (button: HTMLButtonElement) => void;
}) {
  const interactive = useInteractive();
  return (
    <button
      type="button"
      className={large ? "poster large" : "poster"}
      aria-label={label}
      disabled={!interactive}
      onClick={(event) => onPress(event.currentTarget)}
    >
      <PosterArt path={path} name={name} sizes={large ? "180px" : "72px"} />
      <span className="play-badge">
        <Icon name={badge} />
      </span>
    </button>
  );
}

// A title page's poster when the title has a trailer: it opens the player
// and, while that is open, closes it.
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
  return (
    <PosterButton
      path={path}
      name={name}
      label={open ? "Close trailer" : "Play trailer"}
      badge={open ? "stop" : "play"}
      large
      onPress={(button) => {
        // Safari doesn't focus a button that is clicked, and closing removes
        // the player, which had the focus.
        if (open) button.focus();
        onOpen(!open);
      }}
    />
  );
}

// A title card's poster when the title has a trailer, which plays in a
// TrailerDialog. `onPlay` gets the button, for the focus to return to.
export function CardTrailerPoster({
  path,
  name,
  onPlay,
}: {
  path: string | null;
  name: string;
  onPlay: (button: HTMLButtonElement) => void;
}) {
  return (
    <PosterButton
      path={path}
      name={name}
      label={`Play trailer for ${name}`}
      badge="play"
      onPress={onPlay}
    />
  );
}

// The player, and beneath it another way to watch. Nothing loads from YouTube
// until this renders, once the viewer presses the poster.
function Player({
  name,
  trailer,
  frame,
}: {
  name: string;
  trailer: Trailer;
  frame?: RefObject<HTMLIFrameElement | null>;
}) {
  return (
    <div className="title-trailer">
      <iframe
        ref={frame}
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

// The player in a title page, which takes focus.
export function TrailerPlayer({
  name,
  trailer,
}: {
  name: string;
  trailer: Trailer;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => frame.current?.focus(), []);
  return <Player name={name} trailer={trailer} frame={frame} />;
}

// The player over a list, as large as the window allows. Close takes focus,
// not the player, whose own page would hear Escape. `onClosed` gets the dialog,
// which its caller then removes, stopping the sound.
export function TrailerDialog({
  name,
  trailer,
  onClosed,
}: {
  name: string;
  trailer: Trailer;
  onClosed: (dialog: HTMLDialogElement) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // The list beneath keeps its place.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      element.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="trailer-dialog"
      aria-label={`${name} trailer`}
      onClose={(event) => {
        // React's development mode closes and reopens it once at first.
        if (!event.currentTarget.open) onClosed(event.currentTarget);
      }}
    >
      <button
        type="button"
        className="text-button"
        onClick={() => dialog.current?.close()}
      >
        Close
      </button>
      <Player name={name} trailer={trailer} />
    </dialog>
  );
}
