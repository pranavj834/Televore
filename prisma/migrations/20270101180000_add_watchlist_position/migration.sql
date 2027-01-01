-- Adds where a show stands on someone's Watchlist, for those who put theirs in an order
-- of their own. Empty for every show that's there: those stay in the order they were
-- saved in, the latest first. No existing value is changed.
ALTER TABLE "WatchlistItem" ADD COLUMN "position" INTEGER;
