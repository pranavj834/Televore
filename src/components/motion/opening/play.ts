// Shows the opening over the page, and always ends with just the page: also when it's
// skipped, takes too long to load, or can't be drawn here.

import { onceStill, stopTransition, warmUpSoon } from "../transition";
import { isJustModifier, LONGEST_WAIT, type Early } from "./early";
import { lightLetters } from "./letters";
import type { Room } from "./room";

const FADE_MS = 280; // where it's cut short
const SLOW_MS = 120; // a frame that takes this long,
const TOO_SLOW = 12; // this many times, isn't a film any more

const KEEP_MS = 120_000; // for playing it again

const WORD_GOES = 400; // as the room comes
const PICTURES_MS = 700; // to wait for those of the page, before it's painted without them

let isPlaying = false;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

// Paints the page behind the cover, while nothing moves. Not later than when the room is
// `ready`, though.
async function paintPage(cover: HTMLElement, app: HTMLElement, ready: Promise<unknown>, signal: AbortSignal) {
  let isReady = false;
  const soon = () => void (isReady = true);
  ready.then(soon, soon);
  // Pictures that come later would have to be painted later. But not at any price.
  const since = performance.now();
  const hasPictures = () => [...app.querySelectorAll("img")].every((image) => image.complete || image.getBoundingClientRect().top > innerHeight);
  while (!isReady && !signal.aborted && performance.now() - since < PICTURES_MS && !hasPictures()) await nextFrame();
  if (signal.aborted) return;
  // As long as it certainly can't be seen, the browser does this bit by bit.
  document.documentElement.dataset.opening = "";
  await ready.catch(() => {}); // whoever called this hears about it
  if (signal.aborted) return;
  // Now it's needed. An animation begins once what it belongs to is painted, if it could be
  // seen.
  cover.style.setProperty("--dark", "0.9999");
  await Promise.race([app.animate([{ opacity: 1 }, { opacity: 1 }], 1).ready.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 600))]);
  for (let i = 0; i < 4; i++) await nextFrame(); // and is on the screen, with nothing left to do
}

// The room stays for a while: to play it again without waiting, and because clearing it
// away takes long enough to be seen, if that's done just when the camera arrives.
let kept: { room: Room; canvas: HTMLCanvasElement; timer?: ReturnType<typeof setTimeout> } | null = null;
function clearAway() {
  clearTimeout(kept?.timer);
  kept?.room.dispose();
  kept = null;
}
function clearAwayLater() {
  if (!kept) return;
  clearTimeout(kept.timer);
  kept.timer = setTimeout(() => (window.requestIdleCallback ?? setTimeout)(() => isPlaying || onceStill(clearAway)), KEEP_MS);
}

export async function playOpening(early?: Early) {
  const root = document.documentElement;
  const cover = document.querySelector<HTMLElement>(".opening");
  const app = document.querySelector<HTMLElement>(".app");
  if (isPlaying || !cover || !app) return early?.end();
  isPlaying = true;
  stopTransition();
  const scroll = scrollY;
  const focused = document.activeElement;
  const prepared = early?.canvas;
  if (early) early.canvas = null;
  early?.end();
  const bar = innerWidth - root.clientWidth;
  root.dataset.moved = ""; // panels don't come up into place afterwards
  root.dataset.opening = early ? "waiting" : ""; // the page isn't painted yet
  app.inert = true;
  app.scrollTop = scroll;

  clearTimeout(kept?.timer);
  const canvas = kept?.canvas ?? prepared ?? document.createElement("canvas");
  canvas.ariaHidden = "true";
  cover.querySelector(".film")!.replaceChildren(canvas);

  const word = cover.querySelector("p")!;
  const letters = lightLetters(word);
  let frame = 0;
  let ended = false;
  const listening = new AbortController();
  const { signal } = listening;

  function end(isCut: boolean) {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    clearTimeout(late);
    listening.abort();
    app!.style.removeProperty("transform");
    app!.style.removeProperty("width");
    app!.inert = false;
    app!.scrollTop = 0;
    delete root.dataset.opening;
    scrollTo(0, scroll);
    if (!early && focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
    const clear = () => {
      cover!.classList.remove("ready", "leaving");
      letters.reset();
      cover!.style.removeProperty("--dark");
      canvas.remove();
      canvas.style.removeProperty("opacity");
      isPlaying = false;
      clearAwayLater();
      warmUpSoon();
    };
    if (!isCut) return clear();
    cover!.classList.add("leaving");
    cover!.animate([{ opacity: 1 }, { opacity: 0 }], FADE_MS).finished.then(clear, clear);
  }

  const late = setTimeout(() => end(true), LONGEST_WAIT);
  cover.addEventListener("click", () => end(true), { signal });
  addEventListener("keydown", (event) => {
    if (isJustModifier(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    end(true);
  }, { signal });
  addEventListener("popstate", () => end(true), { signal });
  addEventListener("resize", () => kept?.room.size(bar), { signal });
  canvas.addEventListener("webglcontextlost", () => end(true), { signal });

  try {
    const { buildRoom, END } = await import("./room");
    signal.throwIfAborted(); // skipped meanwhile
    const wasBuilt = !kept; // otherwise there was nothing to wait for
    if (!kept) {
      const building = buildRoom(canvas, cover, app, bar, signal, letters.show);
      const painting = early && paintPage(cover, app, building, signal);
      kept = { room: await building, canvas };
      await painting;
      signal.throwIfAborted();
      canvas.addEventListener("webglcontextlost", () => kept?.canvas === canvas && clearAway());
    }
    const { room } = kept;
    clearTimeout(late);
    room.size(bar);
    if (!wasBuilt) room.hang(); // posters that were late the last time. It's still dark.
    room.frame(0);
    if (wasBuilt) await letters.all();
    signal.throwIfAborted();
    cover.classList.add("ready");
    word.animate([{ opacity: 1 }, { opacity: 0 }], { duration: WORD_GOES, easing: "ease" });
    let [t, last, slow] = [0, 0, 0];
    const step = (time: number) => {
      const passed = last === 0 ? 0 : time - last;
      last = time;
      if (passed > SLOW_MS && passed < 1_000 && ++slow > TOO_SLOW) return end(true);
      t += Math.min(0.05, passed / 1000);
      room.frame(t);
      if (t >= END) return end(false);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  } catch (error) {
    if (!ended) console.warn("The opening can't be shown here:", error);
    end(true);
  }
}
