-- Adds the Watchlist and interest preferences: two new, empty tables. No existing
-- table or row is changed.

-- One transaction: if anything fails, the database stays exactly as it was.
BEGIN;

CREATE TYPE "Interest" AS ENUM ('INTERESTED', 'NOT_INTERESTED');

CREATE TABLE "WatchlistItem" (
    "userId" TEXT NOT NULL,
    "showId" INTEGER NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchlistItem_pkey" PRIMARY KEY ("userId","showId")
);

CREATE TABLE "ShowInterest" (
    "userId" TEXT NOT NULL,
    "showId" INTEGER NOT NULL,
    "interest" "Interest" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShowInterest_pkey" PRIMARY KEY ("userId","showId")
);

CREATE INDEX "WatchlistItem_showId_idx" ON "WatchlistItem"("showId");
CREATE INDEX "ShowInterest_showId_idx" ON "ShowInterest"("showId");

-- Deleting an account deletes its rows; a show that someone saved can't be deleted.
ALTER TABLE "WatchlistItem" ADD CONSTRAINT "WatchlistItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WatchlistItem" ADD CONSTRAINT "WatchlistItem_showId_fkey" FOREIGN KEY ("showId") REFERENCES "Show"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShowInterest" ADD CONSTRAINT "ShowInterest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShowInterest" ADD CONSTRAINT "ShowInterest_showId_fkey" FOREIGN KEY ("showId") REFERENCES "Show"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
