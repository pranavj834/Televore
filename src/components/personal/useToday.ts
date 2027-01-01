"use client";

import { useSyncExternalStore } from "react";
import { localToday, type Day } from "@/lib/personal/days";

// Today for whoever is looking. Null while the server draws the page: it can't
// know their time zone.
export const useToday = (): Day | null => useSyncExternalStore(() => () => {}, () => localToday(), () => null);
