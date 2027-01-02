import { MAX, type Block, type RGB } from "./liquid";

// The blocks a page is made of, and the boxes that round several of them together.
const BLOCKS = ".pane, .about-ep, .two > .sheet, .peek, .wall li, .stripe, .over li, .cal > .sheet, .day.has, .mosaic li, .hero, .tile, .show > .sheet, .found > .sheet, .settings > .sheet, .duo > *, .none";
const BOXES = ".panes, .two, .stripes, .cal, .mosaic, .eps, .duo";
const INK = "#1d1022";

// Any CSS color as three numbers.
const known = new Map<string, RGB>();
let dot: CanvasRenderingContext2D | null = null;
function toRgb(color: string): RGB {
  let rgb = known.get(color);
  if (!rgb) {
    if (!dot) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      dot = canvas.getContext("2d", { willReadFrequently: true })!;
    }
    dot.clearRect(0, 0, 1, 1);
    dot.fillStyle = INK;
    dot.fillStyle = color;
    dot.fillRect(0, 0, 1, 1);
    rgb = Array.from(dot.getImageData(0, 0, 1, 1).data.slice(0, 3), (value) => value / 255) as RGB;
    if (known.size > 2000) known.clear();
    known.set(color, rgb);
  }
  return rgb;
}

// Every block that can be seen now: where it is, its color, its corners, and how far
// the curve cuts into its sides. The largest come first.
export function blocksOf(page: HTMLElement): Block[] {
  const all: Block[] = [];
  const radiusOf = (element: Element) => parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
  for (const element of page.querySelectorAll<HTMLElement>(BLOCKS)) {
    const seen = element.matches(".wall li") ? (element.querySelector(".pic") ?? element) : element;
    const box = seen.getBoundingClientRect();
    if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.top > innerHeight) continue;
    const style = getComputedStyle(element);
    const curve = parseFloat(style.getPropertyValue("--A")) || 0;
    let { right, bottom } = box;
    let [wl, wr, flip] = [0, 0, false];
    const isFirst = element.previousElementSibling === null;
    if (element.matches(".pane")) {
      flip = true;
      if (!isFirst) wl = curve;
      if (element.nextElementSibling) {
        bottom -= curve;
        wr = curve;
      }
    } else if (element.matches(innerWidth > 1180 ? ".two > .sheet, .cal > .sheet, .duo > *" : ".never")) {
      if (isFirst) {
        right -= curve;
        wr = curve;
      } else wl = curve;
    }
    const own = radiusOf(seen);
    const group = element.closest(BOXES);
    const around = group?.getBoundingClientRect();
    const shared = group ? radiusOf(group) : 0;
    const corner = (dx: number, dy: number) => (Math.abs(dx) < 2 && Math.abs(dy) < 2 ? shared : own);
    const { left, top } = box;
    const color = element.matches(".sheet, .tile, .about-ep") ? style.backgroundColor : style.getPropertyValue("--melt").trim() || style.getPropertyValue("--b").trim() || INK;
    all.push({
      id: element.dataset.show ?? element.dataset.pane,
      flip,
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      w: (right - left) / 2,
      h: (bottom - top) / 2,
      wl,
      wr,
      k: around
        ? [corner(left - around.left, top - around.top), corner(box.right - around.right, top - around.top), corner(box.right - around.right, box.bottom - around.bottom), corner(left - around.left, box.bottom - around.bottom)]
        : [own, own, own, own],
      c: toRgb(color),
    });
  }
  return all.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX);
}
