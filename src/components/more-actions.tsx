"use client";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { ActionButton } from "./action-button";
import { Icon } from "./icons";
import { usePanelPosition } from "./panel-position";

export type MenuAction = {
  id: string;
  label: string;
  // A choice the reader turns on and off, and whether it is on.
  checked?: boolean;
  // Styled apart from the other actions, such as Delete.
  destructive?: boolean;
  // Ignores presses, such as while its request is pending.
  unavailable?: boolean;
  onSelect: () => void;
};

// The More actions menu of a profile, a feed entry, or a For you card. Enter,
// Space, or the arrow keys open it and focus an item. Arrow keys, Home, and End
// move between items. Escape or a choice returns to the button, and the choice
// may then move focus on, such as to the form it opens; moving focus elsewhere
// or pressing outside closes it.
export function MoreActions({
  label,
  items,
  disabled,
  unavailable = false,
  buttonRef,
}: {
  label: string;
  items: MenuAction[];
  // `disabled` before hydration; `unavailable` while a request holds the
  // whole menu, when the button keeps focus but does not open.
  disabled: boolean;
  unavailable?: boolean;
  // Lets the page return focus to the button, such as after a confirmation.
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const start = useRef(0);
  const container = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const buttonId = useId();
  const menuId = useId();
  const checkable = items.some((item) => item.checked !== undefined);
  const entries = () =>
    Array.from(
      menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ??
        [],
    );
  useEffect(() => {
    if (!open) return;
    entries().at(start.current)?.focus();
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  usePanelPosition(menu, container, open, "end");
  if (open && (disabled || unavailable)) setOpen(false);
  function show(index: number) {
    start.current = index;
    setOpen(true);
  }
  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }
  return (
    <div
      className="more-actions"
      ref={container}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !container.current?.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          close();
        }
      }}
    >
      <ActionButton
        ref={buttonRef}
        id={buttonId}
        type="button"
        className="icon-button more-button"
        aria-label={label}
        title="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        unavailable={unavailable}
        onClick={() => (open ? setOpen(false) : show(0))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          if (!unavailable) show(event.key === "ArrowDown" ? 0 : -1);
        }}
      >
        <Icon name="more" />
      </ActionButton>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-labelledby={buttonId}
          className="action-menu"
          onKeyDown={(event) => {
            const list = entries();
            const index = list.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            const target =
              event.key === "ArrowDown"
                ? (index + 1) % list.length
                : event.key === "ArrowUp"
                  ? (index - 1 + list.length) % list.length
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? list.length - 1
                      : null;
            if (target === null) return;
            event.preventDefault();
            list[target].focus();
          }}
        >
          {items.map((item) => (
            <ActionButton
              key={item.id}
              type="button"
              role={
                item.checked === undefined ? "menuitem" : "menuitemcheckbox"
              }
              aria-checked={item.checked}
              className={item.destructive ? "destructive" : undefined}
              tabIndex={-1}
              unavailable={item.unavailable ?? false}
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              {checkable && (
                <span className="menu-check" aria-hidden="true">
                  {item.checked ? "✓" : ""}
                </span>
              )}
              {item.label}
            </ActionButton>
          ))}
        </div>
      )}
    </div>
  );
}
