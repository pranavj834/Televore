-- AlterTable
ALTER TABLE "Episode" ADD COLUMN     "description" TEXT,
ADD COLUMN     "externalRating" DOUBLE PRECISION,
ADD COLUMN     "imageUrl" TEXT;

-- AlterTable
ALTER TABLE "Season" ADD COLUMN     "description" TEXT,
ADD COLUMN     "endDate" DATE,
ADD COLUMN     "posterUrl" TEXT,
ADD COLUMN     "premiereDate" DATE;

-- AlterTable
ALTER TABLE "Show" ADD COLUMN     "averageRuntimeMinutes" INTEGER,
ADD COLUMN     "endDate" DATE,
ADD COLUMN     "externalRating" DOUBLE PRECISION,
ADD COLUMN     "language" TEXT,
ADD COLUMN     "premiereDate" DATE,
ADD COLUMN     "status" TEXT;

-- CreateTable
CREATE TABLE "Genre" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Genre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShowGenre" (
    "showId" INTEGER NOT NULL,
    "genreId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShowGenre_pkey" PRIMARY KEY ("showId","genreId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Genre_name_key" ON "Genre"("name");

-- CreateIndex
CREATE INDEX "ShowGenre_genreId_idx" ON "ShowGenre"("genreId");

-- AddForeignKey
ALTER TABLE "ShowGenre" ADD CONSTRAINT "ShowGenre_showId_fkey" FOREIGN KEY ("showId") REFERENCES "Show"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShowGenre" ADD CONSTRAINT "ShowGenre_genreId_fkey" FOREIGN KEY ("genreId") REFERENCES "Genre"("id") ON DELETE CASCADE ON UPDATE CASCADE;
