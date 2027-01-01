import { useRouter } from "next/navigation";
import { useRef, type FocusEvent, type PointerEvent } from "react";

const REST_MS = 80; // passing over a link isn't pointing at it
const FRESH_MS = 5_000;

const addressOf = (target: EventTarget) => {
  const link = (target as Element).closest?.<HTMLAnchorElement>("a[href]");
  return link && !link.target && link.origin === location.origin ? link.pathname + link.search : null;
};

// Asks for a page a moment before it's needed: when the pointer rests on a link to
// it, or presses it. Next.js keeps it for half a minute at most (staleTimes in
// next.config.ts), and forgets it as soon as something is changed here. For what
// changed elsewhere, one that was kept for longer than a few seconds is asked for again
// once it's shown: see `isOld`.
const asked = new Map<string, number>();
export function isOld(address: string) {
  const at = asked.get(address);
  asked.delete(address);
  return at !== undefined && performance.now() - at > FRESH_MS;
}

export function usePrefetch() {
  const router = useRouter();
  const rest = useRef<{ address: string | null; timer: ReturnType<typeof setTimeout> | undefined }>({ address: null, timer: undefined });

  const ask = (address: string | null) => {
    if (address === null || address === location.pathname + location.search) return;
    const at = asked.get(address);
    if (at !== undefined && performance.now() - at < FRESH_MS) return;
    if (at === undefined || performance.now() - at > 30_000) asked.set(address, performance.now());
    router.prefetch(address, { kind: "full" });
  };
  return {
    onPointerOver(event: PointerEvent) {
      if (event.pointerType !== "mouse") return;
      const address = addressOf(event.target);
      if (address === rest.current.address) return;
      clearTimeout(rest.current.timer);
      rest.current = { address, timer: address === null ? undefined : setTimeout(() => ask(address), REST_MS) };
    },
    onPointerDown: (event: PointerEvent) => event.button === 0 && ask(addressOf(event.target)),
    onFocus: (event: FocusEvent) => event.target.matches(":focus-visible") && ask(addressOf(event.target)),
  };
}
