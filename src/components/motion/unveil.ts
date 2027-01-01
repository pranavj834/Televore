// Has the new page painted bit by bit, while it can't be seen yet. All of it at once takes
// the graphics process so long that it misses frames of the film, which needs it too.

const STEPS = 12; // at most, one for each frame
const LATER = "data-later"; // see motion.css

let hidden: Element[][] = [];
let frame = 0;

// The parts of the page that are on the screen, neither too large nor too many, from the
// top down. And then everything below.
function partsOf(page: HTMLElement): Element[][] {
  const whole = innerWidth * innerHeight;
  const sizeOf = (element: Element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return Math.max(0, Math.min(right, innerWidth) - Math.max(left, 0)) * Math.max(0, Math.min(bottom, innerHeight) - Math.max(top, 0));
  };
  const parts: { element: Element; size: number }[] = [];
  const below: Element[] = [];
  const open = (element: Element) => {
    for (const child of element.children) {
      const size = sizeOf(child);
      if (size === 0) below.push(child);
      else if (size > whole / STEPS && child.childElementCount > 1 && !(child instanceof SVGElement)) open(child);
      else parts.push({ element: child, size });
    }
  };
  open(page);
  const steps: Element[][] = [];
  let room = 0;
  for (const { element, size } of parts) {
    if (room <= 0) {
      steps.push([]);
      room = whole / STEPS;
    }
    steps.at(-1)!.push(element);
    room -= size;
  }
  return below.length > 0 ? [...steps, below] : steps;
}

const show = (elements: Element[]) => elements.forEach((element) => element.removeAttribute(LATER));

// Before the page is painted for the first time.
export function unveil(page: HTMLElement) {
  unveilAll();
  hidden = partsOf(page);
  hidden.flat().forEach((element) => element.setAttribute(LATER, ""));
  const next = () => {
    const step = hidden.shift();
    if (!step) return;
    show(step);
    frame = requestAnimationFrame(next);
  };
  // What holds the parts is painted first.
  frame = requestAnimationFrame(() => (frame = requestAnimationFrame(next)));
}

export function unveilAll() {
  cancelAnimationFrame(frame);
  hidden.forEach(show);
  hidden = [];
}
