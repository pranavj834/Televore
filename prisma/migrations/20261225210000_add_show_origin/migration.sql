-- Where a show comes from, which tells apart shows with the same title. Only
-- adds two empty columns; the catalog update fills them in.
ALTER TABLE "Show" ADD COLUMN "country" TEXT, ADD COLUMN "network" TEXT;
