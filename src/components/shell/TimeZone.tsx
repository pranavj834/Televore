"use client";

import { useEffect } from "react";
import { TIME_ZONE } from "@/lib/personal/days";

// Tells the server which time zone they're in, for pages that start with today.
export default function TimeZone() {
  useEffect(() => {
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
    document.cookie = `${TIME_ZONE}=${zone}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
  }, []);
  return null;
}
