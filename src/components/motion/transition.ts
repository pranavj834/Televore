// Changing pages: the blocks of the old page shrink and melt into one shape, which
// splits into the blocks of the new page. (From the prototype: melt.js.)
//
// There, the new page was always at hand. Here it comes from the server, so the first
// half of the film starts with the click, and doesn't wait: see instrumentation-client.ts.
// If the page takes longer than that half, the melted shape goes on turning until it's
// there. The film itself never takes longer because of it, or shorter.
//
// The film is drawn on a canvas and a thread of its own (see projector.ts), so that it
// goes on smoothly however busy the page is. This is the page's side: it says what to
// draw, and puts the next page there. Of the page itself, only the opacity of <main>
// changes, which React has taken over long before anyone can click a link. The browser
// does that as an animation, which doesn't need the page's thread either.

import { blocksOf } from "./blocks";
import { COVER, step, TOGETHER, ACROSS, type Stage } from "./film";
import { arriveGround, clearGround, leaveGround, settleGround, stayOnGround } from "./ground";
import { unveil, unveilAll } from "./unveil";
import { createProjector, type News, type Order } from "./projector";

const FAINT = 0.003; // not quite 0: the browser then draws the new page already
const APPEAR = 0.08; // how much of the film the new page takes to appear
const LONG = 700; // ms of waiting before it's said that the page is loading,
const LONGER = 3_700; // that it takes longer than usual,
const LONGEST = 20_000; // and before whatever is there is shown

type Run = {
  id: number;
  isWithin: boolean; // within a page: straight across
  isLocal: boolean; // nothing to wait for: `swap` changes the page
  isKnown: boolean; // where the blocks go
  swap: (() => void) | null;
  timers: ReturnType<typeof setTimeout>[];
};

let canvas: HTMLCanvasElement | null = null;
let page: HTMLElement | null = null;
let order: ((order: Order) => void) | null = null; // to the projector
let isReady = false; // it is
let run: Run | null = null;
let lastId = 0;
let fade: Animation | null = null;
let tooSlow = 0; // films this device couldn't keep up with
let here: string | null = null; // the address of the page that's there
let route = ""; // the same, as React has it
let watcher: MutationObserver | null = null;
let measuring = 0;
let letGroundGo = () => {};
let gate: { promise: Promise<void>; open: () => void } | null = null;
let back: { address: string; timer: ReturnType<typeof setTimeout> } | null = null; // see goBack
let heldAt: number | null = null; // where the page that's going away is scrolled to
let holding = 0;
let isBack = false; // it was Back or Forward
let returning: number | null = null; // where the page that's there was, when coming back to it
// And where the others were, by their entry in the browser's history: a page can be there
// twice. (Where a browser doesn't tell them apart, by address.)
const scrolls = new Map<string, number>();
const entryNow = () => (window as { navigation?: { currentEntry?: { key: string } } }).navigation?.currentEntry?.key;
let entry = "";

// --- What the frame around the pages shows of it ---

export type Status = { going: string | null; wait: 0 | 1 | 2 }; // where to, and how long it's taking
const STILL: Status = { going: null, wait: 0 };
let status = STILL;
const listeners = new Set<() => void>();
export const statusNow = () => status;
export const statusOnServer = () => STILL;
export function onStatus(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function say(next: Status) {
  if (next.going === status.going && next.wait === status.wait) return;
  status = next;
  listeners.forEach((listener) => listener());
}

// --- Starting and ending ---

const root = () => document.documentElement;
const isCalm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const view = () => ({ width: innerWidth, height: innerHeight });

function stage(): Stage {
  const { left, right } = page!.getBoundingClientRect();
  const x = (left + parseFloat(getComputedStyle(page!).paddingLeft) + right - 32) / 2;
  return { x, y: innerHeight * 0.52, far: Math.hypot(innerWidth, innerHeight) / 2, small: Math.min(1, innerWidth / 900) };
}

// Changes the opacity of the page, along `curve`, which goes from 0 to 1.
function fadePage(to: number, ms: number, curve: (t: number) => number) {
  const now = Number(getComputedStyle(page!).opacity);
  fade?.cancel();
  page!.style.opacity = String(to);
  const steps = Array.from({ length: 9 }, (_, i) => ({ opacity: now + (to - now) * curve(i / 8) }));
  fade = page!.animate(steps, { duration: ms });
  return fade;
}

// At FAINT it can't be seen, but is painted.
function hidePage(opacity: 0 | typeof FAINT) {
  fade?.cancel();
  fade = null;
  page!.style.opacity = String(opacity);
}

function openGate() {
  gate?.open();
  gate = null;
}

function canMelt() {
  return canvas !== null && page !== null && isReady && !isCalm() && !document.hidden && tooSlow < 2 && root().dataset.opening === undefined;
}

function start(isWithin: boolean, swap: (() => void) | null): boolean {
  if (!canMelt()) return false;
  const from = run ? null : blocksOf(page!); // or from wherever they are now
  if (from?.length === 0) return false;
  forget();
  const id = ++lastId;
  run = { id, isWithin, isLocal: swap !== null, isKnown: false, swap, timers: [setTimeout(finish, LONGEST)] };
  if (swap === null) {
    run.timers.push(setTimeout(() => {
      letGroundGo();
      if (status.going !== null) say({ going: status.going, wait: 1 });
    }, LONG), setTimeout(() => status.going !== null && say({ going: status.going, wait: 2 }), LONGER));
  }
  canvas!.hidden = false;
  order!({ do: "start", id, from, isWithin, view: view(), stage: stage() });
  root().classList.remove("covered");
  root().classList.add("melting");
  root().dataset.moved = ""; // panels don't come up into place besides
  page!.style.pointerEvents = "";
  fadePage(FAINT, COVER, (t) => t * t);
  return true;
}

// Nothing of the last film is waited for any more.
function forget() {
  run?.timers.forEach(clearTimeout);
  watcher?.disconnect();
  watcher = null;
  cancelAnimationFrame(measuring);
  unveilAll();
}

function finish() {
  forget();
  const swap = run?.swap;
  run = null;
  order?.({ do: "stop" });
  if (canvas) canvas.hidden = true;
  fade?.cancel();
  fade = null;
  letScroll();
  if (page) for (const name of ["opacity", "pointer-events"]) page.style.removeProperty(name);
  root().classList.remove("melting", "covered");
  openGate();
  letGroundGo();
  letGroundGo = () => {};
  settleGround();
  say(STILL);
  swap?.();
  [...ends].forEach((listener) => listener());
}

// How far the film is.
function hear(news: News) {
  if (news.is === "ready" || news.is === "unable") {
    isReady = news.is === "ready";
    if (isReady) warmUpSoon();
    return;
  }
  if (news.is === "warm") {
    if (!run && canvas) canvas.hidden = true;
    if (canvas) canvas.dataset.ready = "";
    return;
  }
  if (news.id !== run?.id) return; // one that was given up
  if (news.is === "covered") {
    // The old page is done with, unless it's only going to change. At exactly 0 it isn't
    // painted any more, which it would be now: `covered` changes how it looks.
    if (!run.isLocal && !run.isKnown) hidePage(0);
    root().classList.add("covered");
    const { swap } = run;
    run.swap = null;
    swap?.();
    openGate();
    if (swap) measureSoon();
  } else if (news.is === "appearing") {
    unveilAll();
    page!.style.pointerEvents = "auto"; // it can be seen, so it can be used
    const id = run.id;
    const appears = fadePage(1, APPEAR * (run.isWithin ? ACROSS : TOGETHER), (t) => step(0, 1, t));
    // The canvas stays until the browser has really started on this.
    const uncover = () => run?.id === id && order!({ do: "uncover" });
    appears.ready.then(uncover, uncover);
  } else {
    if (news.is === "too slow") tooSlow++;
    finish();
  }
}

// What unfolds when a page opens has done so already, such as the episode that's up next.
function settlePage() {
  for (const animation of page!.getAnimations({ subtree: true })) {
    if (animation instanceof CSSAnimation && Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
  }
}

// The new page is there. Once everything has its place, it's known where the blocks go.
function measureSoon() {
  cancelAnimationFrame(measuring);
  measuring = requestAnimationFrame(() => {
    if (!run) return;
    settlePage();
    scrollBack();
    returning = null;
    const to = blocksOf(page!);
    run.isKnown = true;
    run.timers.forEach(clearTimeout);
    run.timers = [setTimeout(finish, LONGEST)];
    order!({ do: "arrive", to, stage: stage() });
    if (to.length === 0) fadePage(1, 180, (t) => t); // nothing to become
    letGroundGo();
    letGroundGo = () => {};
    say(STILL);
  });
}

// --- What the app calls ---

const addressOf = (url: URL) => url.pathname + url.search;
// The same page with other content: another month, order or letter. A search of the catalog
// is a new page; one of their own Diary or Library only narrows down what's there.
function isSamePage(a: string, b: URL) {
  const from = new URL(a, b);
  return from.pathname === b.pathname && (b.pathname !== "/shows" || from.searchParams.get("q") === b.searchParams.get("q"));
}

// For what changes while someone is typing: a film for every few letters would only be in
// the way. `go` has to ask for the page at once.
let isQuiet = false;
export function withoutFilm(go: () => void) {
  isQuiet = true;
  go();
  isQuiet = false;
}

// Someone is going to another page: before anything is asked of the server.
export function leavePage(address: string) {
  const url = new URL(address, location.href);
  if (isQuiet || here === null || url.origin !== location.origin || addressOf(url) === back?.address) return;
  if (addressOf(url) === here) {
    // Back to where they still are: the shape becomes that page again.
    if (run && !run.isLocal && !run.isKnown) {
      if (page!.style.opacity === "0") hidePage(FAINT);
      measureSoon();
    }
    stayOnGround();
    say(STILL);
    return;
  }
  if (!run || run.isLocal || run.isKnown) scrolls.set(entry, scrollY);
  const isWithin = isSamePage(here, url);
  if (!isWithin && !isCalm()) leaveGround(url.pathname);
  if (run && !run.isLocal && !run.isKnown) {
    cancelAnimationFrame(measuring);
    run.isWithin &&= isWithin; // on the way already, and now to somewhere else
    order!({ do: "redirect", isWithin });
    say({ going: addressOf(url), wait: status.wait });
    return;
  }
  run?.swap?.();
  if (run) run.swap = null;
  if (!start(isWithin, null)) {
    if (run) finish();
    delete root().dataset.moved;
  } else {
    let open = () => {};
    const promise = new Promise<void>((resolve) => (open = resolve));
    gate = { promise, open };
    setTimeout(open, 3 * COVER); // whatever happens, the page isn't kept from appearing
  }
  say({ going: addressOf(url), wait: 0 });
}

// Back and Forward. If React still has that page, it puts it there at once, while the browser
// is telling about it (`popstate`): in full view, before anything is covered. Told a moment
// later, it waits like for any other page. The browser scrolls right away, though.
function goBack(event: PopStateEvent) {
  const address = addressOf(new URL(location.href));
  if (!event.isTrusted || here === null || address === here) return;
  isBack = true;
  clearTimeout(back?.timer);
  back = null;
  leavePage(address);
  if (!gate) return; // nothing to wait for
  event.stopImmediatePropagation();
  if (heldAt === null) {
    heldAt = scrollY;
    holding = requestAnimationFrame(holdScroll);
  }
  const tell = () => {
    dispatchEvent(new PopStateEvent("popstate", { state: event.state }));
    back = null;
  };
  back = { address, timer: setTimeout(tell) };
}

// Until it's covered, the old page stays where it was on the screen. Asking where it is has
// the browser scroll now, if it was about to: otherwise it would after this, and show that.
function holdScroll() {
  page!.getBoundingClientRect();
  const by = `translateY(${scrollY - heldAt!}px)`;
  if (page!.style.transform !== by) page!.style.transform = by;
  holding = requestAnimationFrame(holdScroll);
}
function letScroll() {
  if (heldAt === null) return;
  cancelAnimationFrame(holding);
  page!.getBoundingClientRect();
  heldAt = null;
  page!.style.removeProperty("transform");
}
// The old page can have been too short for the browser to scroll that far, and so can the
// new one, until it has everything: this is done twice. (Safari can also lose its place as
// the pages change.)
function scrollBack() {
  if (returning !== null) scrollTo({ top: returning, behavior: "instant" });
}

// While the canvas takes over from the old page, that has to stay. React waits for this
// before it puts the new one there; it takes a moment to prepare that anyway. Only then:
// waiting while the old page is drawn again would hide what waits, and hold up nothing.
export const untilCovered = (nextRoute: string) => (nextRoute === route ? null : (gate?.promise ?? null));

// The new page is there. (Not painted yet.)
export function arriveAtPage(address: string, itsRoute: string) {
  route = itsRoute;
  const isFirst = here === null;
  const isWithin = here !== null && isSamePage(here, new URL(address, location.href));
  if (address === here) return;
  here = address;
  entry = entryNow() ?? address;
  if (isFirst || !page) return;
  returning = isBack ? (scrolls.get(entry) ?? scrollY) : null;
  letScroll();
  // A new page starts at its top. Next.js leaves it a little further down, if the last one
  // was scrolled and this one is short.
  if (!isBack && !isWithin && location.hash === "") scrollTo({ top: 0, behavior: "instant" });
  isBack = false;
  scrollBack();
  letGroundGo();
  letGroundGo = arriveGround();
  if (!run) {
    letGroundGo();
    say(STILL);
    return;
  }
  if (run.isKnown) {
    // It led on to another one.
    run.isKnown = false;
    order!({ do: "again" });
  } else order!({ do: "cover" });
  root().classList.add("covered");
  hidePage(FAINT);
  page.style.pointerEvents = "";
  // The part that takes longest can still be coming: see LoadingShows.
  watcher?.disconnect();
  const isComing = () => page!.querySelector("[data-coming]") !== null;
  unveil(page);
  if (!isComing()) return measureSoon();
  watcher = new MutationObserver(() => {
    if (isComing()) return;
    watcher?.disconnect();
    unveil(page!);
    measureSoon();
  });
  watcher.observe(page, { childList: true, subtree: true });
}

// Changes the page itself, such as to another season: `swap` has to do it at once.
export function changeWithin(swap: () => void) {
  if (run && !run.isLocal) return swap(); // it's going away
  run?.swap?.();
  if (run) run.swap = null;
  if (start(true, swap)) return;
  if (run) finish();
  swap();
}

// Draws it once, too faint to see, so that the first change doesn't have to prepare anything.
function warmUp() {
  if (run || !canMelt()) return;
  canvas!.hidden = false;
  order!({ do: "warm", blocks: blocksOf(page!), view: view() });
  page!.animate([{ opacity: 0.999 }, { opacity: 0.999 }], 50);
}

// Work that would only get in the way now. Returns how to call it off.
export function onceStill(then: () => void): () => void {
  if (!run) {
    then();
    return () => {};
  }
  const unlisten = onEnd(() => {
    unlisten();
    then();
  });
  return unlisten;
}
const ends = new Set<() => void>();
function onEnd(listener: () => void) {
  ends.add(listener);
  return () => void ends.delete(listener);
}

export const isMoving = () => run !== null || root().dataset.opening !== undefined;
export const stopTransition = () => run && finish();

export function warmUpSoon(): () => void {
  const later = window.requestIdleCallback ?? ((then: () => void) => window.setTimeout(then, 300));
  const cancel = window.cancelIdleCallback ?? window.clearTimeout;
  const warm = later(() => {
    if (order || !canvas) return warmUp();
    order = projectorFor(canvas); // and once it's ready, it says so
  }, { timeout: 2_000 });
  return () => cancel(warm);
}

// The canvas can be given away only once, also when React sets up everything twice.
const projectors = new WeakMap<HTMLCanvasElement, (order: Order) => void>();
function projectorFor(itsCanvas: HTMLCanvasElement) {
  const its = projectors.get(itsCanvas);
  if (its) return its;
  const tell = (news: News) => canvas === itsCanvas && hear(news);
  let follow: ((order: Order) => void) | null = null;
  const drawHere = () => void (follow = createProjector(itsCanvas, (news) => queueMicrotask(() => tell(news))));
  if ("transferControlToOffscreen" in itsCanvas && typeof Worker === "function") {
    const worker = new Worker(new URL("./projector.worker.ts", import.meta.url), { type: "module" });
    // It's asked first: a canvas that was given away can't be drawn on here any more.
    worker.onmessage = ({ data: canDraw }: MessageEvent<boolean>) => {
      if (!canDraw) {
        worker.terminate();
        return drawHere();
      }
      worker.onmessage = ({ data }: MessageEvent<News>) => tell(data);
      const offscreen = itsCanvas.transferControlToOffscreen();
      worker.postMessage(offscreen, [offscreen]);
      follow = (order) => worker.postMessage(order);
    };
    worker.onerror = () => {
      if (follow === null) return drawHere(); // it couldn't even be loaded
      tell({ is: "unable" });
      if (canvas === itsCanvas) stopTransition();
    };
  } else drawHere();
  const send = (order: Order) => follow?.(order);
  projectors.set(itsCanvas, send);
  return send;
}

// Takes the canvas and the <main> that it works with. Returns how to stop.
export function setUp(itsCanvas: HTMLCanvasElement, itsPage: HTMLElement): () => void {
  if (canvas !== itsCanvas) isReady = false;
  canvas = itsCanvas;
  page = itsPage;
  // During the opening that would only get in the way: it's done afterwards (see play.ts).
  order = root().dataset.opening === undefined ? projectorFor(itsCanvas) : null;
  window.addEventListener("popstate", goBack, { capture: true }); // before Next.js
  const onHidden = () => document.hidden && stopTransition(); // no frames there
  document.addEventListener("visibilitychange", onHidden);
  window.addEventListener("pagehide", stopTransition);
  window.addEventListener("resize", stopTransition);
  return () => {
    stopTransition();
    clearGround();
    clearTimeout(back?.timer);
    back = null;
    window.removeEventListener("popstate", goBack, { capture: true });
    document.removeEventListener("visibilitychange", onHidden);
    window.removeEventListener("pagehide", stopTransition);
    window.removeEventListener("resize", stopTransition);
  };
}
