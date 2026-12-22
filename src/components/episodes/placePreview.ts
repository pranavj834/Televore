// Decides where an episode preview goes so that it stays fully on screen. It
// floats beside the episode when there is room (left first, since episode
// lists are on the right of the page), and otherwise below or above it. On
// narrow screens it becomes a sheet along the bottom edge, as there is no room
// near the episode for something that size.

export type Box = { top: number; bottom: number; left: number; right: number };
export type Size = { width: number; height: number };
export type Placement = {
  side: "left" | "right" | "below" | "above" | "sheet";
  left: number;
  top: number;
};

// Below this width, previews appear as a sheet.
export const SHEET_BELOW_WIDTH = 640;

// Keeps `value` between `min` and `max`; `min` wins if they cross, so that a
// preview bigger than the screen starts at its top-left edge.
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function placePreview(
  anchor: Box,
  preview: Size,
  viewport: Size,
  { gap = 12, margin = 12 } = {},
): Placement {
  const maxLeft = viewport.width - margin - preview.width;
  const maxTop = viewport.height - margin - preview.height;
  if (viewport.width < SHEET_BELOW_WIDTH) {
    return {
      side: "sheet",
      left: clamp((viewport.width - preview.width) / 2, margin, maxLeft),
      top: clamp(maxTop, margin, maxTop),
    };
  }

  const besideTop = clamp((anchor.top + anchor.bottom - preview.height) / 2, margin, maxTop);

  if (anchor.left - gap - preview.width >= margin) {
    return { side: "left", left: anchor.left - gap - preview.width, top: besideTop };
  }
  if (anchor.right + gap + preview.width <= viewport.width - margin) {
    return { side: "right", left: anchor.right + gap, top: besideTop };
  }

  const left = clamp(anchor.left, margin, maxLeft);
  const roomBelow = viewport.height - margin - (anchor.bottom + gap);
  const roomAbove = anchor.top - gap - margin;
  if (preview.height <= roomBelow || roomBelow >= roomAbove) {
    return { side: "below", left, top: clamp(anchor.bottom + gap, margin, maxTop) };
  }
  return { side: "above", left, top: clamp(anchor.top - gap - preview.height, margin, maxTop) };
}
