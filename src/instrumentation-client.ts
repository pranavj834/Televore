import { leavePage } from "@/components/motion/transition";

// This runs before React. If the opening is being shown, its code is needed first: later,
// it would have to wait behind the pictures of the page. (If it can't be loaded, play.ts
// notices that, and goes on without it.)
if (window.televoreOpening) import("@/components/motion/opening/room").catch(() => {});

// Next.js calls this as soon as someone goes to another page, also with the browser's
// back button, and before it asks the server: that's when the transition starts.
export function onRouterTransitionStart(address: string) {
  leavePage(address);
}
