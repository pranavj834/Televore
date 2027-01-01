import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Place } from "@/lib/personal/order";

const DRAG_PX = 4; // less than this is an unsteady hand
const EDGE_PX = 90; // from the top or bottom of the window: the page scrolls along
const GLIDE = { duration: 380, easing: "cubic-bezier(0.3, 0.9, 0.25, 1)" };
const REPEAT_MS = 150; // at least between two places, while an arrow key is held down

type Drag = { id: number; at: number; to: number; y: number; scroll: number; pointer: number; rows: { element: HTMLElement; top: number; height: number }[]; isMoving: boolean; frame: number; stop: () => void };

// A list whose items can be put in another order with a handle on each: by dragging it, or
// with the arrow keys, one place up or down. `ids` are the ones that are shown, and `move` has
// to put them in their new order right away; they glide to their places then. That's also
// for other ways to move them: call `remember` first. The items need data-show.
export function useReorder(ids: number[], move: (id: number, place: Place, how: "drag" | "key") => void) {
  const list = useRef<HTMLUListElement>(null);
  const before = useRef<{ tops: Map<number, number>; focused: HTMLElement | null; isKey: boolean } | null>(null);
  const drag = useRef<Drag | null>(null);
  const lastKey = useRef(0);

  const rows = () => [...(list.current?.children ?? [])] as HTMLElement[];
  const idOf = (element: HTMLElement) => Number(element.dataset.show);

  // Before they change: where each of them is now, to let it glide from there.
  function remember(isKey = false) {
    const focused = document.activeElement instanceof HTMLElement && list.current?.contains(document.activeElement) ? document.activeElement : null;
    const its = { tops: new Map(rows().map((row) => [idOf(row), row.getBoundingClientRect().top + scrollY])), focused, isKey };
    before.current = its;
    setTimeout(() => before.current === its && glide(), 500); // in case nothing changes after all
  }

  function glide() {
    const was = before.current;
    before.current = null;
    if (!was) return;
    for (const row of rows()) for (const name of ["transform", "transition", "z-index"]) row.style.removeProperty(name);
    const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const row of rows()) {
      delete row.dataset.dragged;
      const top = was.tops.get(idOf(row));
      const by = top === undefined ? 0 : top - (row.getBoundingClientRect().top + scrollY);
      if (!isCalm && Math.abs(by) > 1) row.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], GLIDE);
    }
    // An element that's put elsewhere in the page loses the focus.
    if (document.activeElement === document.body) was.focused?.focus({ preventScroll: true });
    if (was.isKey) was.focused?.closest("li")?.scrollIntoView({ block: "nearest" });
  }
  const order = ids.join();
  useLayoutEffect(glide, [order]);

  useLayoutEffect(() => () => drag.current?.stop(), []);

  function follow(y: number) {
    const its = drag.current!;
    const { rows, at } = its;
    const { element, top, height } = rows[at];
    const last = rows[rows.length - 1];
    const by = Math.min(last.top + last.height - top - height, Math.max(rows[0].top - top, y - its.y + scrollY - its.scroll));
    element.style.transform = `translateY(${by}px)`;
    // It takes the place of another one once it covers half of it.
    its.to = at;
    rows.forEach((row, i) => {
      if (i === at) return;
      const half = row.top + row.height / 2;
      const isPassed = i < at ? top + by < half : top + by + height > half;
      if (isPassed) its.to += i < at ? -1 : 1;
      row.element.style.transform = isPassed ? `translateY(${i < at ? height : -height}px)` : "";
    });
  }

  function begin() {
    const its = drag.current!;
    its.isMoving = true;
    for (const { element } of its.rows) element.style.transition = "transform 0.2s ease-out";
    const { element } = its.rows[its.at];
    Object.assign(element.style, { transition: "none", zIndex: "2" });
    element.dataset.dragged = "";
  }

  function finish(isDone: boolean) {
    const its = drag.current;
    if (!its) return;
    its.stop();
    if (!its.isMoving) return;
    remember();
    const isStill = its.rows.every(({ element }) => element.isConnected);
    if (!isDone || !isStill || its.to === its.at) return glide();
    const next = idOf(its.rows[its.to].element);
    move(its.id, its.to < its.at ? { before: next } : { after: next }, "drag");
  }

  const handle = (id: number) => ({
    "data-move": id,
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0 || drag.current) return;
      const all = rows();
      const at = all.findIndex((row) => idOf(row) === id);
      let y = event.clientY;
      const scrollAlong = () => {
        const its = drag.current!;
        its.frame = requestAnimationFrame(scrollAlong);
        if (!its.isMoving) return;
        const by = y < EDGE_PX ? y - EDGE_PX : y > innerHeight - EDGE_PX ? y - innerHeight + EDGE_PX : 0;
        if (by === 0) return;
        scrollBy({ top: by / 6, behavior: "instant" });
        follow(y);
      };
      const onMove = (moved: globalThis.PointerEvent) => {
        if (moved.pointerId !== event.pointerId) return;
        y = moved.clientY;
        if (!drag.current!.isMoving && Math.abs(y - event.clientY) >= DRAG_PX) begin();
        if (drag.current!.isMoving) follow(y);
      };
      const onUp = (ended: globalThis.PointerEvent) => ended.pointerId === event.pointerId && finish(true);
      const onCancel = () => finish(false);
      const onKey = (pressed: globalThis.KeyboardEvent) => {
        if (pressed.key !== "Escape") return;
        pressed.preventDefault();
        pressed.stopPropagation(); // only this, and nothing else that's open
        finish(false);
      };
      addEventListener("pointermove", onMove);
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", onCancel);
      addEventListener("blur", onCancel);
      addEventListener("keydown", onKey, true);
      event.currentTarget.setPointerCapture(event.pointerId); // also outside of the window
      drag.current = {
        id, at, to: at, y, scroll: scrollY, pointer: event.pointerId, isMoving: false,
        rows: all.map((element) => ({ element, top: element.offsetTop, height: element.offsetHeight })),
        frame: requestAnimationFrame(scrollAlong),
        stop() {
          cancelAnimationFrame(this.frame);
          removeEventListener("pointermove", onMove);
          removeEventListener("pointerup", onUp);
          removeEventListener("pointercancel", onCancel);
          removeEventListener("blur", onCancel);
          removeEventListener("keydown", onKey, true);
          drag.current = null;
        },
      };
    },
    onKeyDown(event: KeyboardEvent) {
      if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault(); // the page doesn't scroll
      const isUp = event.key === "ArrowUp";
      const next = ids[ids.indexOf(id) + (isUp ? -1 : 1)];
      if (next === undefined || drag.current || (event.repeat && event.timeStamp - lastKey.current < REPEAT_MS)) return;
      lastKey.current = event.timeStamp;
      remember(true);
      move(id, isUp ? { before: next } : { after: next }, "key");
    },
  });

  return { list, handle, remember };
}
