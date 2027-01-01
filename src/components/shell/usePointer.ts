import { useRef, type PointerEvent } from "react";

// What answers the pointer: pictures lean and shift with --mx and --my, and the
// rim of a piece of glass lights up at --gx and --gy (see styles/).
const LEANS = ".wall li, .mosaic li, .day.has, .hero";
const SHINES = ".find-box, .me";

// The onPointerMove for the frame around every page. It has to be React's, not a
// listener of our own: parts of a page arrive and are taken over by React later than
// the frame, and React only passes on what happens in those it has taken over. Styles
// set on the others would differ from what the server sent, which is an error.
export function usePointer() {
  const state = useRef({ frame: 0, target: null as Element | null, x: 0, y: 0, over: {} as Record<string, HTMLElement | null> });

  return (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    const now = state.current;
    Object.assign(now, { target: event.target, x: event.clientX, y: event.clientY });
    now.frame ||= requestAnimationFrame(() => {
      now.frame = 0;
      if (!matchMedia("(hover: hover)").matches || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const follow = (what: string, names: [string, string], place: (x: number, y: number, box: DOMRect) => [string, string]) => {
        const element = now.target?.closest<HTMLElement>(what) ?? null;
        const before = now.over[what];
        if (before && before !== element) names.forEach((name) => before.style.removeProperty(name));
        now.over[what] = element;
        if (!element) return;
        const box = element.getBoundingClientRect();
        place(now.x - box.left, now.y - box.top, box).forEach((value, i) => element.style.setProperty(names[i], value));
      };
      follow(LEANS, ["--mx", "--my"], (x, y, { width, height }) => [((x / width) * 2 - 1).toFixed(3), ((y / height) * 2 - 1).toFixed(3)]);
      follow(SHINES, ["--gx", "--gy"], (x, y) => [`${x}px`, `${y}px`]);
    });
  };
}
