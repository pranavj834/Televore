// The colored ground behind the pages. When the page changes, the new one fades in over the
// old one, so that the colors and the curve cross over. Where it's known which colors come
// next, they start coming at once, before the page is there.
//
// The ground fills the screen, and painting it takes long enough to hold up the film
// between the pages. So the real one keeps the old colors meanwhile, and only layers on
// top of it change, by opacity. Once all is still, it takes on the new colors under them.

const FADE = { duration: 620, delay: 120, easing: "ease-in-out", fill: "both" } as const;
const PLAIN: Record<string, string> = { "/": "home", "/watchlist": "watchlist", "/diary": "diary", "/library": "library" };

type Layer = { element: HTMLElement; look: string | null; shown: Animation | null };
let coming: Layer | null = null; // for the page they're going to
let there: Layer | null = null; // for the page that's there
let kept = ""; // the old color, which the real ground still has
let curve = ""; // of the page they left
const layers = new Set<HTMLElement>();

const sidebar = () => document.querySelector<HTMLElement>(".side");
const own = () => document.querySelector<HTMLElement>(".app > .ground:not([data-look])");
const lookNow = () => document.querySelector<HTMLElement>(".app")?.dataset.page;

function lay(ground: HTMLElement, look: string): HTMLElement {
  const element = ground.cloneNode(true) as HTMLElement;
  for (const part of [element, ...element.querySelectorAll<SVGElement>("svg, path")]) part.removeAttribute("style");
  element.dataset.look = look;
  ([...layers].at(-1) ?? ground).after(element);
  layers.add(element);
  return element;
}
function drop(element: HTMLElement) {
  element.remove();
  layers.delete(element);
}

function keep(ground: HTMLElement) {
  if (kept !== "") return; // it has even older ones, under the layers
  const [svg, path] = [ground.querySelector("svg")!, ground.querySelector("path")!];
  kept = getComputedStyle(ground).backgroundColor;
  const [{ fill }, { transform }] = [getComputedStyle(path), getComputedStyle(svg)];
  ground.style.cssText = `background: ${kept}; transition: none`;
  path.style.cssText = `fill: ${fill}; transition: none`;
  svg.style.transform = transform;
}
function letGo() {
  const ground = own();
  kept = "";
  if (!ground) return;
  // At once, not in steps: nobody sees it under the layers.
  const parts = [ground, ...ground.querySelectorAll<SVGElement>("svg, path")];
  for (const part of parts) part.style.cssText = "transition: none";
  ground.getAnimations({ subtree: true }); // has the browser work out the styles
  for (const part of parts) part.removeAttribute("style");
}

// Once the film is over and the new colors are there, the real ground takes over.
export function settleGround() {
  if (coming || document.documentElement.classList.contains("melting")) return;
  if (there && there.shown?.playState !== "finished") return;
  there = null;
  if (kept !== "") letGo();
  const done = [...layers];
  // Not before it's painted.
  requestAnimationFrame(() => requestAnimationFrame(() => done.forEach(drop)));
}

const fadeIn = (layer: Layer, delay: number) => {
  layer.shown = layer.element.animate([{ opacity: 0 }, { opacity: 1 }], { ...FADE, delay });
  layer.shown.finished.then(settleGround, () => {});
};

// The colors that were coming aren't needed after all.
function sendBack() {
  if (!coming) return;
  const { element } = coming;
  coming = null;
  element.animate([{ opacity: getComputedStyle(element).opacity }, { opacity: 0 }], { duration: 300, fill: "both" }).onfinish = () => {
    drop(element);
    settleGround();
  };
}

// They stay on the page after all.
export const stayOnGround = sendBack;

export function leaveGround(path: string) {
  const ground = own();
  if (!ground) return;
  const top = there?.element ?? ground;
  sidebar()?.style.setProperty("--was", getComputedStyle(top).backgroundColor); // see shell.css
  curve = getComputedStyle(top.querySelector("path")!).fill;
  keep(ground);
  const look = PLAIN[path];
  if (coming && coming.look === look) return;
  sendBack();
  if (look === undefined || look === lookNow()) return;
  coming = { element: lay(ground, look), look, shown: null };
  fadeIn(coming, FADE.delay);
}

// The new page is there. Returns how to let its colors come, if they weren't known before.
export function arriveGround(): () => void {
  const ground = own();
  if (!ground || kept === "") return () => {};
  if (coming && coming.look === lookNow()) {
    there = coming;
    coming = null;
    settleGround(); // the colors can have been there for long already
    return () => {};
  }
  sendBack();
  const layer: Layer = { element: lay(ground, lookNow() ?? "home"), look: null, shown: null };
  layer.element.style.opacity = "0";
  there = layer;
  // The menu keeps the old colors as long: the list of shows gets its own with the shows.
  const menu = sidebar();
  menu?.toggleAttribute("data-held", true);
  menu?.style.setProperty("--g", menu.style.getPropertyValue("--was"));
  menu?.style.setProperty("--c", curve);
  let gone = false;
  return () => {
    if (gone) return;
    gone = true;
    menu?.removeAttribute("data-held");
    menu?.style.removeProperty("--g");
    menu?.style.removeProperty("--c");
    layer.element.style.removeProperty("opacity");
    fadeIn(layer, 0);
  };
}

export function clearGround() {
  coming = there = null;
  if (kept !== "") letGo();
  [...layers].forEach(drop);
}
