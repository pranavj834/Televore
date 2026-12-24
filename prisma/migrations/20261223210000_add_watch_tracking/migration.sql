-- Adds watch tracking: EpisodeWatch ("I've seen this", without a date), and
-- WatchLog reshaped so that a date isn't required and ratings keep exactly the
-- number that was entered.
--
-- Accounts and the catalog are not touched.

-- Safety check: columns are replaced below, which is only safe while there are
-- no watch logs. If there are any, stop here and change nothing. It comes before
-- the transaction, because Prisma would otherwise hide this message.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "WatchLog") THEN
    RAISE EXCEPTION 'WatchLog has rows; this migration expects it to be empty';
  END IF;
END $$;

-- Everything below runs as one transaction: if any statement fails, PostgreSQL
-- rolls back all of the changes and the database stays exactly as it was. That
-- includes a log added since the check: "requestId" can't be added to it.
BEGIN;

-- DropIndex
DROP INDEX "WatchLog_userId_watchedAt_idx";

-- AlterTable (dropping "ratingValue" also drops its CHECK constraint)
ALTER TABLE "WatchLog" DROP COLUMN "notes",
DROP COLUMN "ratingValue",
DROP COLUMN "watchedAt",
ADD COLUMN     "finishedOn" DATE,
ADD COLUMN     "isRewatch" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rating" DECIMAL,
ADD COLUMN     "requestId" UUID NOT NULL,
ADD COLUMN     "review" TEXT;

-- CreateTable
CREATE TABLE "EpisodeWatch" (
    "userId" TEXT NOT NULL,
    "episodeId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EpisodeWatch_pkey" PRIMARY KEY ("userId","episodeId")
);

-- CreateIndex
CREATE INDEX "EpisodeWatch_episodeId_idx" ON "EpisodeWatch"("episodeId");

-- CreateIndex
CREATE INDEX "WatchLog_userId_finishedOn_idx" ON "WatchLog"("userId", "finishedOn");

-- CreateIndex
CREATE INDEX "WatchLog_showId_userId_idx" ON "WatchLog"("showId", "userId");

-- CreateIndex
CREATE INDEX "WatchLog_seasonId_userId_idx" ON "WatchLog"("seasonId", "userId");

-- CreateIndex
CREATE INDEX "WatchLog_episodeId_userId_idx" ON "WatchLog"("episodeId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "WatchLog_userId_requestId_key" ON "WatchLog"("userId", "requestId");

-- AddForeignKey
ALTER TABLE "EpisodeWatch" ADD CONSTRAINT "EpisodeWatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EpisodeWatch" ADD CONSTRAINT "EpisodeWatch_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "Episode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The rules below can't be expressed in schema.prisma. They are a last line of
-- defence (the app validates first, with friendlier messages).

-- Ratings go from 0 to 5, with any number of decimals. (PostgreSQL sorts "NaN"
-- above every number, so this refuses it too.)
ALTER TABLE "WatchLog" ADD CONSTRAINT "WatchLog_rating_check" CHECK (
  "rating" IS NULL OR ("rating" >= 0 AND "rating" <= 5)
);

-- A review has something in it, and at most 10,000 characters.
ALTER TABLE "WatchLog" ADD CONSTRAINT "WatchLog_review_check" CHECK (
  "review" IS NULL OR ("review" ~ '\S' AND char_length("review") <= 10000)
);

-- An entry says something: a date, a rating or a review. Having seen something,
-- without more, is an EpisodeWatch.
ALTER TABLE "WatchLog" ADD CONSTRAINT "WatchLog_not_empty_check" CHECK (
  "finishedOn" IS NOT NULL OR "rating" IS NOT NULL OR "review" IS NOT NULL
);

COMMIT;
