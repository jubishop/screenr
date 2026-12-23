import { useLayoutEffect, type RefObject } from "react";

// Places an open panel, which its `container` holds beneath its button. From
// the button's start, it shifts left when it would pass the viewport's right
// edge, as the button can sit anywhere on a phone's wrapped action line; a
// panel whose styles align it to the button's `end` stays there. A button can
// sit low on the screen too, so the panel opens upward when it would pass the
// bottom, above a phone's navigation bar, and fits above the button, and
// otherwise scrolls into view. Its scroll margins hold the phone's header and
// bar heights. `shown` names what the panel shows, or is null or false while
// it's closed, and each change places it again.
export function usePanelPosition(
  panel: RefObject<HTMLElement | null>,
  container: RefObject<HTMLElement | null>,
  shown: string | boolean | null,
  align: "start" | "end" = "start",
) {
  useLayoutEffect(() => {
    const element = panel.current;
    if (!shown || !element || !container.current) return;
    const start = align === "start";
    Object.assign(element.style, {
      left: start ? "0px" : "",
      top: "",
      bottom: "",
    });
    const { left, right, bottom, height } = element.getBoundingClientRect();
    const limit = document.documentElement.clientWidth - 16;
    if (start && right > limit)
      element.style.left = `${Math.max(limit - right, 16 - left)}px`;
    const margins = getComputedStyle(element);
    const floor =
      document.documentElement.clientHeight -
      parseFloat(margins.scrollMarginBottom);
    const room =
      container.current.getBoundingClientRect().top -
      parseFloat(margins.scrollMarginTop);
    if (bottom > floor && room >= height + 6)
      Object.assign(element.style, {
        top: "auto",
        bottom: "calc(100% + 6px)",
      });
    else element.scrollIntoView({ block: "nearest" });
  }, [panel, container, shown, align]);
}
