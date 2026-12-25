-- Lets seasons and episodes be recognized by their provider's ID instead of
-- their number, and be kept when the provider no longer lists them.
--
-- Only adds empty columns and replaces two indexes. No row is changed; the
-- existing seasons and episodes get their IDs from the catalog update, which
-- checks each one first (prisma/scripts/update-catalog.ts).

-- One transaction: if anything fails, the database stays exactly as it was.
BEGIN;

ALTER TABLE "Season" ADD COLUMN "externalId" TEXT, ADD COLUMN "removedAt" TIMESTAMP(3);
ALTER TABLE "Episode" ADD COLUMN "externalId" TEXT, ADD COLUMN "removedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Season_externalId_key" ON "Season"("externalId");
CREATE UNIQUE INDEX "Episode_externalId_key" ON "Episode"("externalId");

-- A number belongs to one current season or episode. Removed ones keep theirs,
-- for the diary, so a new one can have the same. (Prisma can't express this.)
DROP INDEX "Season_showId_seasonNumber_key";
DROP INDEX "Episode_seasonId_episodeNumber_key";
CREATE UNIQUE INDEX "Season_current_number_key" ON "Season"("showId", "seasonNumber") WHERE "removedAt" IS NULL;
CREATE UNIQUE INDEX "Episode_current_number_key" ON "Episode"("seasonId", "episodeNumber") WHERE "removedAt" IS NULL;

CREATE INDEX "Season_showId_seasonNumber_idx" ON "Season"("showId", "seasonNumber");
CREATE INDEX "Episode_seasonId_episodeNumber_idx" ON "Episode"("seasonId", "episodeNumber");

COMMIT;
