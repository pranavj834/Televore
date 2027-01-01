-- Shows can no longer be paused, only dropped and taken up again. That needs no status:
-- a row says when a show was dropped, and when it was taken up again, if it was.
--
-- What was dropped stays dropped, since the same moment. What was paused is being watched
-- again, where they were: nobody said that they dropped it. No other table is changed.

-- CreateTable
CREATE TABLE "DroppedShow" (
    "userId" TEXT NOT NULL,
    "showId" INTEGER NOT NULL,
    "droppedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resumedAt" TIMESTAMP(3),

    CONSTRAINT "DroppedShow_pkey" PRIMARY KEY ("userId","showId")
);

-- CreateIndex
CREATE INDEX "DroppedShow_showId_idx" ON "DroppedShow"("showId");

-- AddForeignKey
ALTER TABLE "DroppedShow" ADD CONSTRAINT "DroppedShow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DroppedShow" ADD CONSTRAINT "DroppedShow_showId_fkey" FOREIGN KEY ("showId") REFERENCES "Show"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "DroppedShow" ("userId", "showId", "droppedAt")
SELECT "userId", "showId", "changedAt" FROM "ShowStatus" WHERE "status" = 'DROPPED';

-- DropTable
DROP TABLE "ShowStatus";

-- DropEnum
DROP TYPE "ViewingStatus";
