-- Adds what people say about going on with a show: paused, dropped, or taken up again.
-- A new table, empty at first: no existing table or row is changed.

-- CreateEnum
CREATE TYPE "ViewingStatus" AS ENUM ('WATCHING', 'PAUSED', 'DROPPED');

-- CreateTable
CREATE TABLE "ShowStatus" (
    "userId" TEXT NOT NULL,
    "showId" INTEGER NOT NULL,
    "status" "ViewingStatus" NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShowStatus_pkey" PRIMARY KEY ("userId","showId")
);

-- CreateIndex
CREATE INDEX "ShowStatus_showId_idx" ON "ShowStatus"("showId");

-- AddForeignKey
ALTER TABLE "ShowStatus" ADD CONSTRAINT "ShowStatus_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShowStatus" ADD CONSTRAINT "ShowStatus_showId_fkey" FOREIGN KEY ("showId") REFERENCES "Show"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
