// Shows the film between two pages, on a canvas and a thread of its own: see
// projector.worker.ts. The page's thread is busiest just then, preparing the next page,
// and every pause there would be a pause in the film. So all that comes from there is what
// to show, and all that goes back is how far it is. (Where a browser can't do that, this
// runs on the page's thread.)

import { ACROSS, across, blend, COVER, heatAt, meltAt, MELTED, pair, softened, step, TOGETHER, together, waiting, type Part, type Stage } from "./film";
import { createLiquid, type Block, type Liquid, type View } from "./liquid";

const CATCH_UP = 200; // ms for blocks to get from where they are into a film that changed
const LEAVE = 180; // ms to fade, if there's nothing to become
const SHOWS_AT = 0.8; // of the film: the page starts to appear,
const FADES_AT = 0.87; // and then the canvas fades

export type Order =
  | { do: "warm"; blocks: Block[]; view: View } // draw it once, too faint to see
  | { do: "start"; id: number; from: Block[] | null; isWithin: boolean; view: View; stage: Stage } // null: from what's shown
  | { do: "redirect"; isWithin: boolean } // on the way already, and now to somewhere else
  | { do: "again" } // the page that was arriving led on to another one
  | { do: "cover" } // the old page is gone: all of it has to be covered now
  | { do: "arrive"; to: Block[]; stage: Stage }
  | { do: "uncover" } // the page is appearing underneath
  | { do: "stop" };
export type News =
  | { is: "ready" } // it can be used
  | { is: "unable" } // there's no graphics card for it
  | { is: "warm" }
  | { is: "covered" | "appearing" | "over" | "too slow"; id: number };

type Run = {
  id: number;
  isWithin: boolean; // within a page: straight across
  phase: "cover" | "away" | "film" | "leave";
  since: number; // when it started
  covered: number; // how much of the page the canvas took over, to begin with
  from: Block[];
  parts: Part[];
  ms: number; // of the film
  turned: number; // and beyond it, while waiting
  caught: { blocks: Block[]; ms: number } | null; // where they were when the film changed
  warm: { soft: number; mixing: number; gloss: number };
  last: number;
  slow: number;
  isAppearing: boolean;
  next: Extract<Order, { do: "arrive" }> | null; // came before the old page was covered
  uncovered: number | null; // ms since the page began to appear, once it has
};

export function createProjector(canvas: HTMLCanvasElement | OffscreenCanvas, tell: (news: News) => void): (order: Order) => void {
  let liquid: Liquid | null = null;
  let run: Run | null = null;
  let frame = 0;
  let shown: Block[] = [];
  let now = { soft: 0.4, mixing: 0.6, gloss: 0, alpha: 0 };
  let middle: Stage = { x: 0, y: 0, far: 1, small: 1 };

  async function prepare() {
    liquid = await createLiquid(canvas);
    tell({ is: liquid ? "ready" : "unable" });
  }
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault(); // so that the browser gives it back
    liquid = null;
    tell({ is: "unable" });
    if (run) end("over");
  });
  canvas.addEventListener("webglcontextrestored", () => void prepare());
  void prepare();

  function draw(blocks: Block[]) {
    shown = blocks;
    liquid!.paint(blocks, now.soft, now.mixing, now.gloss, now.alpha);
  }

  function end(how: "over" | "too slow") {
    cancelAnimationFrame(frame);
    const { id } = run!;
    run = null;
    now.alpha = 0;
    liquid?.clear();
    tell({ is: how, id });
  }

  function tick(time: number) {
    if (!run) return;
    frame = requestAnimationFrame(tick);
    const passed = run.last === 0 ? 0 : time - run.last;
    run.last = time;

    if (run.phase === "cover") {
      if (passed === 0) run.since = time;
      now.alpha = Math.min(1, run.covered + (time - run.since) / COVER);
      draw(run.from);
      if (now.alpha < 1) return;
      run.phase = "away";
      tell({ is: "covered", id: run.id });
      if (run.next) arrive(run.next);
      return;
    }
    // A slow frame pauses the film instead of skipping it. If there are many, this isn't
    // for this device.
    if (passed > 70 && ++run.slow > 5) return end("too slow");
    const ms = Math.min(34, passed);
    if (run.phase === "away") wait(ms);
    else if (run.phase === "film") play(ms);
    else {
      run.ms += ms;
      now.alpha = Math.max(0, 1 - run.ms / LEAVE);
      if (now.alpha === 0) end("over");
      else draw(shown);
    }
  }

  function wait(ms: number) {
    const { isWithin, parts, warm, from } = run!;
    if (isWithin) {
      run!.turned += ms;
      const s = step(0, 260, run!.turned);
      heat(s * 0.6, 0, 0, warm, s);
      return draw(softened(from, s, run!.turned));
    }
    const ends = MELTED * TOGETHER;
    const next = run!.ms + ms;
    if (next > ends) run!.turned += next - ends;
    run!.ms = Math.min(ends, next);
    const t = run!.ms / TOGETHER;
    heat(heatAt(t), 13, 7 + 13 * meltAt(t), warm, t);
    draw(together(parts, t, (run!.turned / TOGETHER) * 5, middle));
  }

  function play(ms: number) {
    const { isWithin, parts, warm, caught } = run!;
    const long = isWithin ? ACROSS : TOGETHER;
    run!.ms += ms;
    // Nothing is uncovered before there's something underneath.
    if (run!.uncovered !== null) run!.uncovered += ms;
    if (run!.uncovered === null || run!.uncovered < (FADES_AT - SHOWS_AT) * long) run!.ms = Math.min(run!.ms, FADES_AT * long);
    const t = Math.min(1, run!.ms / long);
    let blocks = isWithin ? across(parts, t, middle) : together(parts, t, (run!.turned / TOGETHER) * 5, middle);
    if (caught) {
      caught.ms += ms;
      const by = step(0, CATCH_UP, caught.ms);
      blocks = blocks.map((block, i) => blend(caught.blocks[i], block, by));
      if (by === 1) run!.caught = null;
    }
    heat(heatAt(t), isWithin ? 7 : 13, isWithin ? 6 : 7 + 13 * meltAt(t), warm, t);
    now.alpha = 1 - step(FADES_AT, 1, t);
    if (t >= SHOWS_AT && !run!.isAppearing) {
      run!.isAppearing = true;
      tell({ is: "appearing", id: run!.id });
    }
    if (t < 1) draw(blocks);
    else end("over");
  }

  // How liquid it is. What it was when something else began cools off, or melts on.
  function heat(gloss: number, soft: number, mixing: number, warm: Run["warm"], t: number) {
    const left = 1 - step(0, 0.3, t);
    now.gloss = Math.max(gloss, warm.gloss * left);
    now.soft = Math.max(0.4 + gloss * soft * middle.small, warm.soft * left);
    now.mixing = Math.max(0.6 + gloss * mixing * middle.small, warm.mixing * left);
  }

  const from = (blocks: Block[]) => ({
    from: blocks, parts: waiting(blocks), ms: 0, turned: 0, caught: null, isAppearing: false, uncovered: null,
    warm: { soft: now.soft, mixing: now.mixing, gloss: now.gloss },
  });

  // The new page is there: from now on it's known where the blocks go.
  function arrive({ to, stage }: Extract<Order, { do: "arrive" }>) {
    middle = stage;
    if (to.length === 0) return void Object.assign(run!, { phase: "leave", ms: 0 });
    if (run!.isWithin) {
      // Straight from where they are.
      Object.assign(run!, from(shown), { parts: pair(shown, to) });
    } else {
      const placeOf = new Map(run!.from.map((block, i) => [block, shown[i]]));
      run!.parts = pair(run!.from, to);
      if (run!.ms > 0) run!.caught = { blocks: run!.parts.map((part) => placeOf.get(part.from) ?? part.from), ms: 0 };
    }
    run!.phase = "film";
  }

  return function follow(order) {
    if (order.do === "warm") {
      if (run || !liquid) return;
      liquid.fit(order.view);
      let left = 3;
      const next = () => {
        if (run || !liquid) return;
        if (left-- > 0) {
          liquid.paint(order.blocks, 6, 6, 0.5, 0.003);
          requestAnimationFrame(next);
          return;
        }
        liquid.clear();
        tell({ is: "warm" });
      };
      return next();
    }
    if (order.do === "start") {
      if (!liquid) return tell({ is: "over", id: order.id });
      cancelAnimationFrame(frame);
      liquid.fit(order.view);
      if (order.from) now = { soft: 0.4, mixing: 0.6, gloss: 0, alpha: 0 };
      middle = order.stage;
      run = { id: order.id, isWithin: order.isWithin, phase: "cover", since: 0, covered: now.alpha, last: 0, slow: 0, next: null, ...from(order.from ?? shown) };
      draw(run.from);
      frame = requestAnimationFrame(tick);
      return;
    }
    if (!run) return;
    switch (order.do) {
      case "redirect":
        run.isWithin &&= order.isWithin;
        run.next = null;
        return;
      case "again":
        Object.assign(run, { phase: "away", ...from(shown) });
        now.alpha = 1;
        return;
      case "cover":
        if (run.phase === "cover") run.phase = "away";
        now.alpha = 1;
        return;
      case "uncover":
        run.uncovered ??= 0;
        return;
      case "stop":
        return end("over");
      case "arrive":
        if (run.phase === "cover") run.next = order;
        else arrive(order);
    }
  };
}
