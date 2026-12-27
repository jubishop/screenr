import { useEffect, type RefObject } from "react";

// Closes an open panel when the reader presses outside its `container`, which
// holds its button too, or moves into a frame, such as a trailer's player, by
// pressing it or by keyboard. Only the frame's own page hears that press, and
// every key after it, so this page goes by its window losing focus to the
// frame, which Firefox names the active element just after.
export function useCloseOutside(
  container: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const pressed = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) close();
    };
    const blurred = () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) close();
      });
    document.addEventListener("pointerdown", pressed);
    window.addEventListener("blur", blurred);
    return () => {
      document.removeEventListener("pointerdown", pressed);
      window.removeEventListener("blur", blurred);
    };
  }, [container, open, close]);
}
