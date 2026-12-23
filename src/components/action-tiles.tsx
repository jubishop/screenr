"use client";
import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ActionButton } from "./action-button";
import { Icon, type IconName } from "./icons";

// A row of three equal tiles, each a button or a link with an icon above a
// short label. Where any label doesn't fit its tile on one line, at any width
// or text size, they all become full-width rows with the icon beside the label
// (style.css), so no label is cut off. The styles need the widest label's
// width, which only the page can measure.
export function ActionTiles({ children }: { children: ReactNode }) {
  const tiles = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = tiles.current!;
    const labels = [...row.querySelectorAll<HTMLElement>(".tile-label")];
    const wrap = (value: string) => {
      for (const label of labels) label.style.whiteSpace = value;
    };
    const measure = () => {
      wrap("nowrap");
      const widths = labels.map((label) => label.getBoundingClientRect().width);
      wrap("");
      row.style.setProperty("--tile-label", `${Math.max(...widths)}px`);
    };
    measure();
    // A label's box changes with its words and text size. Measuring in the
    // observer's callback could change it again, which reports a loop.
    let frame = 0;
    const sizes = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    for (const label of labels) sizes.observe(label);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
    };
  }, []);
  return (
    <div ref={tiles} className="action-tiles">
      {children}
    </div>
  );
}

// What a tile shows, inside a button or link with the `tile` class.
export function TileFace({
  icon,
  label,
  filled = false,
}: {
  icon: IconName;
  label: string;
  filled?: boolean;
}) {
  return (
    <>
      <Icon name={icon} filled={filled} />
      <span className="tile-label">{label}</span>
    </>
  );
}

// A tile that acts in place. A `chosen` one, such as Recommended, fills its
// icon and sits on the pressed background.
export function ActionTile({
  icon,
  label,
  chosen = false,
  ...props
}: Omit<ComponentProps<typeof ActionButton>, "children" | "className"> & {
  icon: IconName;
  label: string;
  chosen?: boolean;
}) {
  return (
    <ActionButton
      type="button"
      {...props}
      className={`secondary tile${chosen ? " chosen" : ""}`}
    >
      <TileFace icon={icon} label={label} filled={chosen} />
    </ActionButton>
  );
}
