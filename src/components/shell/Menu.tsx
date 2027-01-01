"use client";

import { useEffect, useId, useRef, type ReactNode, type ToggleEvent } from "react";

const GAP = 8;

// A button that opens a small panel next to it. It's a popover: the browser shows it
// above everything, so a band or block that cuts off what's inside it can't cut this,
// and closes it with Escape or a click elsewhere. Choosing something closes it too.
export default function Menu({ label, className, button, width, height, children }: {
  label?: string; // where the button has no words
  className: string; // of the button
  button: ReactNode;
  width: number;
  height: number; // about: it opens upwards where that doesn't fit below
  children: ReactNode;
}) {
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const place = ({ newState }: ToggleEvent) => {
    if (newState !== "open") return;
    const { left, right, top, bottom } = opener.current!.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const isUp = bottom + 2 * GAP + height > clientHeight && top > clientHeight - bottom;
    const { style } = panel.current!;
    style.width = `${Math.min(width, clientWidth - 24)}px`;
    // Under the button, on whichever side has the room.
    const start = left + width <= clientWidth - 12 ? left : right - width;
    style.left = `${Math.max(12, start)}px`;
    style.top = isUp ? "auto" : `${bottom + GAP}px`;
    style.bottom = isUp ? `${clientHeight - top + GAP}px` : "auto";
    style.maxHeight = `${(isUp ? top : clientHeight - bottom) - 2 * GAP}px`;
  };

  // It stands still while the page scrolls, away from its button.
  useEffect(() => {
    const close = ({ target }: Event) => {
      const { current } = panel;
      if (current?.matches(":popover-open") && !current.contains(target as Node)) current.hidePopover();
    };
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", close, { capture: true });
  }, []);

  return (
    <>
      <button ref={opener} type="button" popoverTarget={id} aria-label={label} title={label && "More"} className={className}>{button}</button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        className="drop menu"
        onBeforeToggle={place}
        onClick={(event) => (event.target as Element).closest("a, button") && panel.current!.hidePopover()}
      >
        {children}
      </div>
    </>
  );
}
