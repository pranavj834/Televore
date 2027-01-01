import type { Prisma } from "@/generated/prisma/client";

// Those without a position first: see WatchlistItem in schema.prisma.
export const WATCHLIST_ORDER = [{ position: { sort: "asc", nulls: "first" } }, { addedAt: "desc" }, { showId: "desc" }] satisfies Prisma.WatchlistItemOrderByWithRelationInput[];
