-- One media item can be used by many assets.
--
-- Additive on purpose: `media_items.assetId` is LEFT IN PLACE so the build that is
-- serving right now keeps working while this rolls out. A separate migration drops it
-- once the new code is deployed — the reverse order took the module pages down on
-- 2026-12-01.

CREATE TABLE "asset_media" (
    "assetId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_media_pkey" PRIMARY KEY ("assetId","mediaId")
);

CREATE INDEX "asset_media_mediaId_idx" ON "asset_media"("mediaId");

ALTER TABLE "asset_media" ADD CONSTRAINT "asset_media_assetId_fkey"
    FOREIGN KEY ("assetId") REFERENCES "module_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "asset_media" ADD CONSTRAINT "asset_media_mediaId_fkey"
    FOREIGN KEY ("mediaId") REFERENCES "media_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Carry every existing single link across, oldest first so `order` matches the order
-- things were added. Nothing is marked current: which edit supersedes which is a
-- judgement call for whoever owns the asset, not something to guess from timestamps.
INSERT INTO "asset_media" ("assetId", "mediaId", "order", "addedAt")
SELECT "assetId", "id", 0, "createdAt"
FROM "media_items"
WHERE "assetId" IS NOT NULL;
