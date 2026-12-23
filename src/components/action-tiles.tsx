"use client";
import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ActionButton } from "./action-button";
import { Icon, type IconName } from "./icons";

// A row of equal tiles, each a button or a link with an icon above a short
// label. Where any label doesn't fit its tile on one line, at any width or
// text size, `data-stacked` turns them all into full-width rows with the icon
// beside the label (style.css), so no label is cut off.
export function ActionTiles({ children }: { children: ReactNode }) {
  const tiles = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = tiles.current!;
    const labels = [...row.querySelectorAll<HTMLElement>(".tile-label")];
    const fit = () => {
      delete row.dataset.stacked;
      if (
        labels.some(
          (label) => label.offsetWidth > label.parentElement!.clientWidth,
        )
      )
        row.dataset.stacked = "";
    };
    fit();
    // Stacking changes the row's own height, which the observer would report
    // as a loop if it happened in its callback.
    let frame = 0;
    const sizes = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    for (const element of [row, ...labels]) sizes.observe(element);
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
