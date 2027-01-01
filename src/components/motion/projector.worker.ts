import { createProjector, type Order } from "./projector";

// Some browsers have such threads, but can't draw like this on them (Safari before 17).
function canDraw() {
  try {
    return new OffscreenCanvas(1, 1).getContext("webgl") !== null;
  } catch {
    return false;
  }
}
postMessage(canDraw());

// Then the first message brings the canvas.
let follow: ((order: Order) => void) | null = null;
addEventListener("message", ({ data }: MessageEvent<OffscreenCanvas | Order>) => {
  if (data instanceof OffscreenCanvas) follow = createProjector(data, (news) => postMessage(news));
  else follow?.(data);
});
