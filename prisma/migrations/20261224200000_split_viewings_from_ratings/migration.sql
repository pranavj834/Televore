-- Tells viewings apart from ratings and reviews on their own. Until now, an
-- entry counted as a viewing if it had a date; now a viewing can be without one.
--
-- No entry is deleted, and nothing already in one is changed. Accounts, marks
-- and the catalog are not touched.

-- One transaction: if anything fails, the database stays exactly as it was.
BEGIN;

ALTER TABLE "WatchLog" ADD COLUMN "isViewing" BOOLEAN;

-- What the entries meant when they were saved. (An undated rewatch couldn't be
-- saved so far; if there is one, someone said they watched it.)
UPDATE "WatchLog" SET "isViewing" = ("finishedOn" IS NOT NULL OR "isRewatch");

-- No default: whoever adds an entry has to say which it is.
ALTER TABLE "WatchLog" ALTER COLUMN "isViewing" SET NOT NULL;

-- As in the last migration, these are a last line of defence, and can't be
-- expressed in schema.prisma.

-- Only a viewing has a date, or can be a rewatch.
ALTER TABLE "WatchLog" ADD CONSTRAINT "WatchLog_viewing_check" CHECK (
  "isViewing" OR ("finishedOn" IS NULL AND NOT "isRewatch")
);

-- A viewing says enough by itself. Anything else needs a rating or a review.
ALTER TABLE "WatchLog" DROP CONSTRAINT "WatchLog_not_empty_check";
ALTER TABLE "WatchLog" ADD CONSTRAINT "WatchLog_not_empty_check" CHECK (
  "isViewing" OR "rating" IS NOT NULL OR "review" IS NOT NULL
);

COMMIT;
