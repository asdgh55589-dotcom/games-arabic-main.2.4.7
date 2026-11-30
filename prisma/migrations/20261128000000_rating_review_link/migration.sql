-- Link an optional written review (ModComment) to a mod rating.
-- Additive only: nullable column + unique index + FK with SET NULL on rating deletion.
-- Existing comments keep ratingId NULL; no data backfill.

-- AlterTable
ALTER TABLE "ModComment" ADD COLUMN "ratingId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ModComment_ratingId_key" ON "ModComment"("ratingId");

-- AddForeignKey
ALTER TABLE "ModComment" ADD CONSTRAINT "ModComment_ratingId_fkey" FOREIGN KEY ("ratingId") REFERENCES "ModRating"("id") ON DELETE SET NULL ON UPDATE CASCADE;
