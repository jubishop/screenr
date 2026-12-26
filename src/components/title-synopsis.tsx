"use client";
import { useLayoutEffect, useRef, useState } from "react";

// A title's synopsis or a person's bio, cut to three lines (titles.css). Where
// that hides any of it, More shows the rest in place, for good: `open` is the
// caller's, so it outlasts a failed read that hides the synopsis. Screen
// readers get the whole text either way.
export function TitleSynopsis({
  text,
  more: moreLabel = "More of the synopsis",
  open,
  onOpen,
}: {
  text: string;
  // What More reads as, which names the text it opens.
  more?: string;
  open: boolean;
  onOpen: () => void;
}) {
  const words = useRef<HTMLParagraphElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = words.current;
    if (open || !element) return;
    const measure = () => {
      // More shares the words' last line, so it leaves the line to them while
      // they show whether they need it.
      if (more.current) more.current.style.position = "absolute";
      setCut(element.scrollHeight > element.clientHeight + 1);
      if (more.current) more.current.style.position = "";
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(element);
    return () => sizes.disconnect();
  }, [open, text]);
  return (
    <div className={`synopsis${open ? "" : " short"}`}>
      <p ref={words} className="overview" tabIndex={-1}>
        {text}
      </p>
      {cut && !open && (
        <button
          type="button"
          ref={more}
          className="text-button"
          aria-label={moreLabel}
          onClick={() => {
            // More leaves the page, so focus moves to the words it shows.
            words.current?.focus({ preventScroll: true });
            onOpen();
          }}
        >
          More
        </button>
      )}
    </div>
  );
}
