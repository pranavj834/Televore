"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { use, useEffect, useLayoutEffect } from "react";
import { isOld } from "@/components/shell/usePrefetch";
import { arriveAtPage, onceStill, untilCovered } from "./transition";

// Tells the transition when the next page is there: this is updated together with it,
// and until the old page is covered, waiting here keeps that in its place. Next.js
// changes pages in a React transition, so nothing else is held up.
export default function PageTransition() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const route = `${pathname}?${query}`;
  const covering = untilCovered(route);
  if (covering) use(covering);
  useLayoutEffect(() => arriveAtPage(window.location.pathname + window.location.search, route), [route]);
  const router = useRouter();
  useEffect(() => {
    if (isOld(window.location.pathname + window.location.search)) return onceStill(() => router.refresh());
  }, [router, route]);
  return null;
}
