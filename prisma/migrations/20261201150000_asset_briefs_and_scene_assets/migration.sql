-- An asset can appear in more than one scene, so the link becomes its own table.

CREATE TABLE "scene_assets" (
    "sceneId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,

    CONSTRAINT "scene_assets_pkey" PRIMARY KEY ("sceneId","assetId")
);

CREATE INDEX "scene_assets_assetId_idx" ON "scene_assets"("assetId");

ALTER TABLE "scene_assets" ADD CONSTRAINT "scene_assets_sceneId_fkey"
    FOREIGN KEY ("sceneId") REFERENCES "scenes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "scene_assets" ADD CONSTRAINT "scene_assets_assetId_fkey"
    FOREIGN KEY ("assetId") REFERENCES "module_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Carry the existing one-scene-per-asset links across before the column goes.
INSERT INTO "scene_assets" ("sceneId", "assetId", "order")
SELECT "sceneId", "id", "order" FROM "module_assets" WHERE "sceneId" IS NOT NULL;

ALTER TABLE "module_assets" DROP CONSTRAINT IF EXISTS "module_assets_sceneId_fkey";
ALTER TABLE "module_assets" DROP COLUMN "sceneId";

-- The brief itself.
ALTER TABLE "module_assets"
    ADD COLUMN "brief" TEXT,
    ADD COLUMN "briefUpdatedAt" TIMESTAMP(3),
    ADD COLUMN "briefUpdatedById" TEXT;

ALTER TABLE "module_assets" ADD CONSTRAINT "module_assets_briefUpdatedById_fkey"
    FOREIGN KEY ("briefUpdatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What a brief points at: references (inputs) and source files (the work itself).
CREATE TYPE "AssetReferenceKind" AS ENUM ('reference', 'source');

CREATE TABLE "asset_references" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" "AssetReferenceKind" NOT NULL DEFAULT 'reference',
    "label" TEXT,
    "url" TEXT,
    "driveFileId" TEXT,
    "mimeType" TEXT,
    "bytes" INTEGER,
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "addedById" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_references_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "asset_references_assetId_idx" ON "asset_references"("assetId");

ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_assetId_fkey"
    FOREIGN KEY ("assetId") REFERENCES "module_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_addedById_fkey"
    FOREIGN KEY ("addedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
