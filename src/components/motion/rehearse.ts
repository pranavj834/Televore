// Draws the kinds of pages that there are once, before someone goes there.
//
// For each way of drawing something (a picture with round corners, glass, a shadow…), the
// browser builds a small program for the graphics card when it first needs it. It can't
// show anything meanwhile, not even the film between the pages: up to a third of a second.
// It keeps them on the disk, so this happens once for each kind of page in a new browser,
// and again after an update.
//
// So the pages are fetched while nobody does anything, and painted in a frame of their own,
// too faint to see. There are no scripts in it, and nothing in the app can come across it.
// As soon as someone does something, it's gone; it goes on when they rest again.

import { paletteOf } from "@/lib/design/colors";
import { isMoving } from "./transition";

const REST_MS = 1_500; // without anyone doing anything
const SHOWN_MS = 700; // for a page to be painted
const AGAIN = 7 * 24 * 60 * 60_000; // ms: the browser can have thrown them away
const KEY = "televore:rehearsed";
const FAINT = "0.003"; // as in transition.ts

const stamp = () => `${navigator.userAgent} ${Math.floor(Date.now() / AGAIN)}`;
// The Library's wall is only there once JavaScript has measured it: some tiles like its own,
// in two rows, as in Mosaic.tsx.
type Seen = { tall: string; photo: string; score: string }; // from the pages before
const WALL = [[0, 0, 0.667], [243.2, 0, 1.778], [890.7, 0, 0.667], [0, 441.3, 1.778], [647.4, 441.3, 0.667], [890.7, 441.3, 0.667]];
const COLORS = Object.entries(paletteOf({ hue: 200, chroma: 0.12 })).map(([name, value]) => `${name}:${value}`).join(";");
const tile = ([left, top, ratio]: number[], { tall, photo, score }: Seen) => `<li class="glass-block colored" style="${COLORS};--w:${364.2 * ratio}px;--ph:364.2px;--font:21px;--pad:16px;left:${left}px;top:${top}px;width:${364.2 * ratio + 0.5}px;height:441.8px"><canvas class="glow"></canvas><a href="/"><span class="pic ${ratio < 1 ? "tall" : "photo"}"><img alt="" src="${ratio < 1 ? tall : photo}" style="position:absolute;inset:0;width:100%;height:100%"></span><span class="words"><b>Televore</b><span>${score}</span></span></a></li>`;

function prepare(html: string): { html: string; next: string | undefined } {
  const page = new DOMParser().parseFromString(html, "text/html");
  // What came after the rest of the page: a script would put it in its place.
  for (const late of page.querySelectorAll('div[hidden][id^="S:"]')) {
    const place = page.getElementById(late.id.replace("S", "B"));
    while (place?.nextSibling && !(place.nextSibling instanceof Comment && place.nextSibling.data === "/$")) place.nextSibling.remove();
    place?.replaceWith(...late.childNodes);
  }
  const next = [...page.querySelectorAll("main a")].map((link) => link.getAttribute("href")!).find((path) => /^\/shows\/\d+$/.test(path));
  page.querySelectorAll("script, noscript, .opening, .melt, link[as=script]").forEach((element) => element.remove());
  page.querySelectorAll("img").forEach((image) => (image.loading = "eager"));
  return { html: `<!DOCTYPE html>${page.documentElement.outerHTML}`, next };
}

// What's drawn by scripts.
function complete(page: Document, seen: Seen) {
  const wall = page.querySelector<HTMLElement>(".mosaic:empty");
  if (wall) {
    wall.style.height = "883px";
    wall.innerHTML = WALL.map((place) => tile(place, seen)).join("");
  }
  for (const canvas of page.querySelectorAll<HTMLCanvasElement>(".glow")) {
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    canvas.width = canvas.height = 96;
    context.fillStyle = "#8a6";
    context.fillRect(0, 0, 96, 60);
    context.fillStyle = "#468";
    context.fillRect(0, 60, 96, 36);
  }
}

// `paths`: the pages in the menu. From those it finds a show, its season and an episode.
export function rehearse(paths: string[]): () => void {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  if (process.env.NODE_ENV !== "production" || connection?.saveData) return () => {};
  try {
    if (localStorage.getItem(KEY) === stamp()) return () => {};
  } catch {
    return () => {}; // it would be done over and over
  }
  const left = [...paths];
  let frame: HTMLIFrameElement | null = null;
  let timer: ReturnType<typeof setTimeout>;
  let asking: AbortController | null = null;
  const seen: Seen = { tall: "", photo: "", score: "" };
  let hasShow = false;

  const isResting = () => !document.hidden && !isMoving() && !document.querySelector("dialog[open]");
  const soon = (ms = REST_MS) => {
    clearTimeout(timer);
    timer = setTimeout(() => void next(), ms);
  };
  const clear = () => {
    asking?.abort();
    asking = null;
    frame?.remove();
    frame = null;
  };

  async function next() {
    if (!isResting()) return soon();
    const path = left[0];
    if (path === undefined) {
      stop();
      try {
        localStorage.setItem(KEY, stamp());
      } catch {}
      return;
    }
    const mine = (asking = new AbortController());
    const response = await fetch(path, { signal: mine.signal }).catch(() => null);
    const page = response?.ok ? prepare(await response.text().catch(() => "")) : null;
    if (mine.signal.aborted) return;
    if (page) {
      const box = (frame = document.createElement("iframe"));
      box.inert = true;
      box.ariaHidden = "true";
      box.tabIndex = -1;
      box.setAttribute("sandbox", "allow-same-origin"); // no scripts
      box.style.cssText = `position:fixed;inset:0;width:100%;height:100%;border:0;pointer-events:none;opacity:${FAINT}`;
      box.srcdoc = page.html;
      const loaded = new Promise((resolve) => (box.onload = resolve));
      document.body.append(box);
      await Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, 4_000))]);
      if (mine.signal.aborted || !box.contentDocument) return;
      const its = box.contentDocument;
      const pictureOf = (shape: string) => its.querySelector<HTMLImageElement>(`main .pic.${shape} img`)?.currentSrc.replaceAll("&", "&amp;") ?? "";
      seen.tall ||= pictureOf("tall");
      seen.photo ||= pictureOf("photo");
      seen.score ||= its.querySelector("main .score")?.outerHTML ?? "";
      complete(its, seen);
      await new Promise((resolve) => setTimeout(resolve, SHOWN_MS));
      if (mine.signal.aborted) return;
      if (!hasShow && page.next) {
        hasShow = true;
        left.push(page.next, `${page.next}/seasons/1`, `${page.next}/seasons/1/episodes/1`);
      }
    }
    left.shift();
    clear();
    soon(100);
  }

  // Moving the pointer only puts off the next page. Anything else can't wait for this one.
  const onInput = (event: Event) => {
    if (event.type !== "pointermove") clear();
    else if (asking) return;
    soon();
  };
  const INPUT = ["pointermove", "pointerdown", "keydown", "wheel", "scroll", "popstate"];
  INPUT.forEach((type) => addEventListener(type, onInput, { passive: true, capture: true }));
  function stop() {
    clearTimeout(timer);
    clear();
    INPUT.forEach((type) => removeEventListener(type, onInput, { capture: true }));
  }
  soon();
  return stop;
}
