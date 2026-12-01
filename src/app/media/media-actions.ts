"use server";

import { changed } from "@/lib/changed";
import { emailList, logActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { isAllowedMime, storedSourceMime } from "@/lib/attachments";
import { cleanTags } from "@/lib/media";
import {
  DriveError,
  findOrCreateRootFolder,
  getDriveOwnerToken,
  getFileMeta,
  shareWithEditors,
} from "@/lib/google-drive";

// Library files live in their own folder in the Drive owner's account, shared with
// SHARE_SCRIPTS_WITH like the scripts and attachments. The app serves them through
// /api/media/[id], so only signed-in people can see them.
const MEDIA_FOLDER = "ModuleTracker Media";

export type MediaResult = { errors?: string[] };

/**
 * First half of an upload: the browser sends the file straight to Drive (Vercel caps
 * request bodies at ~4.5 MB), so hand it a short-lived, drive.file-scoped owner token
 * and the library folder, created and shared on first use.
 */
export async function prepareMediaUpload(): Promise<MediaResult & { accessToken?: string; folderId?: string }> {
  try {
    await requireUser();
    const token = await getDriveOwnerToken();
    const folder = await findOrCreateRootFolder(token, MEDIA_FOLDER);
    if (folder.created) {
      const owner = process.env.DRIVE_OWNER_EMAIL?.trim().toLowerCase();
      const people = emailList(process.env.SHARE_SCRIPTS_WITH).filter((e) => e !== owner);
      const failed = await shareWithEditors(token, folder.id, people);
      if (failed.length) console.warn(`[media] couldn't share the folder with ${failed.join(", ")}`);
    }
    return { accessToken: token, folderId: folder.id };
  } catch (e) {
    if (e instanceof DriveError) return { errors: [e.message] };
    throw e;
  }
}

export type MediaInput = {
  name: string;
  description: string;
  tags: string[];
  moduleId: string;
  sceneId: string;
  assetId: string;
};

/**
 * An item tied to an asset belongs to that asset's own module — the picker in the UI
 * only ever offers assets from the module already chosen, but this is the one place
 * that's actually enforced, so a stale or tampered moduleId can't disagree with the
 * asset it's supposedly attached to. An assetId that no longer exists is dropped
 * rather than left dangling.
 */
async function resolveAssetLink(input: MediaInput): Promise<{ moduleId: string | null; assetId: string | null }> {
  if (!input.assetId) return { moduleId: input.moduleId || null, assetId: null };
  const asset = await prisma.moduleAsset.findUnique({ where: { id: input.assetId }, select: { moduleId: true } });
  if (!asset) return { moduleId: input.moduleId || null, assetId: null };
  return { moduleId: asset.moduleId, assetId: input.assetId };
}

/**
 * Links an item to an asset without disturbing the links it already has. `createMany`
 * with `skipDuplicates` rather than a plain create, because attaching something twice
 * is a double-click, not an error worth showing anyone.
 */
async function linkToAsset(mediaId: string, assetId: string | null) {
  if (!assetId) return;
  const last = await prisma.assetMedia.findFirst({
    where: { assetId },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  await prisma.assetMedia.createMany({
    data: [{ assetId, mediaId, order: (last?.order ?? 0) + 1 }],
    skipDuplicates: true,
  });
}

/**
 * Creates a bare asset ("Needed", type Other) so it can be linked to a media item
 * on the spot, instead of sending the user over to the module's asset list first.
 */
export async function createQuickAsset(moduleId: string, name: string): Promise<MediaResult & { id?: string }> {
  const user = await requireUser();
  const trimmed = name.trim().slice(0, 200);
  if (!trimmed) return { errors: ["Give the asset a name."] };
  const mod = await prisma.module.findUnique({ where: { id: moduleId }, select: { id: true } });
  if (!mod) return { errors: ["That module no longer exists."] };

  const last = await prisma.moduleAsset.findFirst({ where: { moduleId }, orderBy: { order: "desc" }, select: { order: true } });
  const asset = await prisma.moduleAsset.create({ data: { moduleId, name: trimmed, order: (last?.order ?? 0) + 1 } });
  await logActivity(user, {
    action: "asset.create",
    summary: `Added asset "${asset.name}"`,
    entityType: "moduleAsset",
    entityId: asset.id,
    moduleId,
    after: asset,
  });
  changed();
  return { id: asset.id };
}

/** Second half: check what Drive actually received, then add it to the library. */
export async function registerMedia(
  fileId: string,
  thumbFileId: string | null,
  input: MediaInput
): Promise<MediaResult & { id?: string }> {
  try {
    const user = await requireUser();
    const meta = await getFileMeta(await getDriveOwnerToken(), fileId);
    if (!meta) return { errors: ["The uploaded file couldn't be found in Google Drive."] };
    if (!isAllowedMime(meta.mimeType)) {
      return { errors: [`${meta.mimeType || "That kind of file"} can't be added to the library.`] };
    }
    const { moduleId, assetId } = await resolveAssetLink(input);
    const item = await prisma.mediaItem.create({
      data: {
        name: (input.name.trim() || meta.name).slice(0, 200),
        description: input.description.trim() || null,
        tags: cleanTags(input.tags),
        driveFileId: meta.id,
        mimeType: meta.mimeType,
        thumbFileId,
        moduleId,
        sceneId: input.sceneId || null,
        addedById: user.id,
      },
    });
    await linkToAsset(item.id, assetId);
    await logActivity(user, {
      action: "mediaItem.add",
      summary: `Added "${item.name}" to the media library`,
      entityType: "mediaItem",
      entityId: item.id,
      moduleId: item.moduleId,
      after: item,
    });
    changed();
    return { id: item.id };
  } catch (e) {
    if (e instanceof DriveError) return { errors: [e.message] };
    throw e;
  }
}

/**
 * Uploads straight onto an asset from its brief, which is where the person building it
 * works. Unlike the library's own form this takes ANY file type — a .blend, an .fbx, a
 * zip of textures — because the whole point is that Tom's working file stays with the
 * asset instead of living in an email thread.
 *
 * That is safe because of how it comes back out: anything that isn't a vetted image is
 * stored as octet-stream, and /api/media/[id] then serves it with Content-Disposition:
 * attachment, nosniff and a sandbox CSP. An .html or .svg downloads and can never run
 * from our own domain.
 */
export async function registerAssetFile(
  assetId: string,
  fileId: string,
  thumbFileId: string | null
): Promise<MediaResult & { id?: string }> {
  try {
    const user = await requireUser();
    const asset = await prisma.moduleAsset.findUnique({
      where: { id: assetId },
      select: { id: true, name: true, moduleId: true },
    });
    if (!asset) return { errors: ["That asset no longer exists."] };
    const meta = await getFileMeta(await getDriveOwnerToken(), fileId);
    if (!meta) return { errors: ["The uploaded file couldn't be found in Google Drive."] };

    const item = await prisma.mediaItem.create({
      data: {
        name: meta.name.slice(0, 200),
        mimeType: storedSourceMime(meta.mimeType ?? ""),
        driveFileId: meta.id,
        thumbFileId,
        moduleId: asset.moduleId,
        addedById: user.id,
      },
    });
    await linkToAsset(item.id, asset.id);
    await logActivity(user, {
      action: "mediaItem.add",
      summary: `Added "${item.name}" to the asset "${asset.name}"`,
      entityType: "mediaItem",
      entityId: item.id,
      moduleId: asset.moduleId,
      after: item,
    });
    changed();
    return { id: item.id };
  } catch (e) {
    if (e instanceof DriveError) return { errors: [e.message] };
    throw e;
  }
}

/** Adds a link to media held somewhere else, rather than a file of our own. */
export async function addMediaLink(url: string, input: MediaInput): Promise<MediaResult & { id?: string }> {
  const user = await requireUser();
  const link = url.trim();
  if (!/^https:\/\//i.test(link)) return { errors: ["The link must start with https://"] };
  if (!input.name.trim()) return { errors: ["Give it a name."] };

  const { moduleId, assetId } = await resolveAssetLink(input);
  const item = await prisma.mediaItem.create({
    data: {
      name: input.name.trim().slice(0, 200),
      description: input.description.trim() || null,
      tags: cleanTags(input.tags),
      url: link,
      moduleId,
      sceneId: input.sceneId || null,
      addedById: user.id,
    },
  });
  await linkToAsset(item.id, assetId);
  await logActivity(user, {
    action: "mediaItem.add",
    summary: `Linked "${item.name}" in the media library`,
    entityType: "mediaItem",
    entityId: item.id,
    moduleId: item.moduleId,
    after: item,
  });
  changed();
  return { id: item.id };
}

/**
 * Renames, re-tags or re-files a library item. The asset picker here only ever ADDS a
 * link: an item can serve several assets, so saving the form must never be the thing
 * that quietly drops one. Removing a link is `unlinkAssetMedia`, asked for explicitly.
 */
export async function updateMedia(id: string, input: MediaInput): Promise<MediaResult> {
  const user = await requireUser();
  const before = await prisma.mediaItem.findUnique({ where: { id } });
  if (!before) return { errors: ["That item is no longer in the library."] };
  if (!input.name.trim()) return { errors: ["Give it a name."] };

  const { moduleId, assetId } = await resolveAssetLink(input);
  const after = await prisma.mediaItem.update({
    where: { id },
    data: {
      name: input.name.trim().slice(0, 200),
      description: input.description.trim() || null,
      tags: cleanTags(input.tags),
      moduleId,
      sceneId: input.sceneId || null,
    },
  });
  await linkToAsset(id, assetId);
  await logActivity(user, {
    action: "mediaItem.edit",
    summary: `Edited "${after.name}" in the media library`,
    entityType: "mediaItem",
    entityId: id,
    moduleId: after.moduleId,
    before,
    after,
  });
  changed();
  return {};
}

/**
 * Links an item already in the library to an asset, instead of uploading a new file or
 * editing the item by hand. ADDS the link — the reusable pieces of the UI kit (the white
 * circle outline, an arrow, a callout box) are used by many assets at once, and this
 * used to reassign the single foreign key, silently unlinking whatever it was on before.
 *
 * The item's module is only filled in when it has none: an item shared across modules
 * can't belong to one of them, so attaching it mustn't drag it out of the others.
 */
export async function attachExistingMedia(mediaId: string, assetId: string): Promise<MediaResult> {
  const user = await requireUser();
  const [before, asset] = await Promise.all([
    prisma.mediaItem.findUnique({ where: { id: mediaId } }),
    prisma.moduleAsset.findUnique({ where: { id: assetId }, select: { id: true, name: true, moduleId: true } }),
  ]);
  if (!before) return { errors: ["That item is no longer in the library."] };
  if (!asset) return { errors: ["That asset no longer exists."] };

  await linkToAsset(mediaId, asset.id);
  const after = before.moduleId
    ? before
    : await prisma.mediaItem.update({ where: { id: mediaId }, data: { moduleId: asset.moduleId } });
  await logActivity(user, {
    action: "mediaItem.edit",
    summary: `Linked "${after.name}" to the asset "${asset.name}"`,
    entityType: "mediaItem",
    entityId: mediaId,
    moduleId: after.moduleId,
    before,
    after,
  });
  changed();
  return {};
}

/** Takes one asset's link off an item. The item, and its other links, stay. */
export async function unlinkAssetMedia(mediaId: string, assetId: string): Promise<MediaResult> {
  const user = await requireUser();
  const [item, asset] = await Promise.all([
    prisma.mediaItem.findUnique({ where: { id: mediaId }, select: { name: true, moduleId: true } }),
    prisma.moduleAsset.findUnique({ where: { id: assetId }, select: { name: true } }),
  ]);
  if (!item || !asset) return {};
  await prisma.assetMedia.deleteMany({ where: { mediaId, assetId } });
  await logActivity(user, {
    action: "mediaItem.edit",
    summary: `Unlinked "${item.name}" from the asset "${asset.name}"`,
    entityType: "mediaItem",
    entityId: mediaId,
    moduleId: item.moduleId,
  });
  changed();
  return {};
}

/**
 * Marks one of an asset's files as the one to use. Scoped to the asset, not the item:
 * the same shared graphic can be the current choice here and superseded next door.
 * Marking a second one simply moves the flag — the previous version stays listed, so
 * the history of what an asset has been through isn't thrown away to change the answer.
 */
export async function setCurrentAssetMedia(assetId: string, mediaId: string): Promise<MediaResult> {
  const user = await requireUser();
  const [link, asset] = await Promise.all([
    prisma.assetMedia.findUnique({
      where: { assetId_mediaId: { assetId, mediaId } },
      select: { media: { select: { name: true } } },
    }),
    prisma.moduleAsset.findUnique({ where: { id: assetId }, select: { name: true, moduleId: true } }),
  ]);
  if (!link || !asset) return { errors: ["That file is no longer linked to this asset."] };

  await prisma.$transaction([
    prisma.assetMedia.updateMany({ where: { assetId }, data: { isCurrent: false } }),
    prisma.assetMedia.update({ where: { assetId_mediaId: { assetId, mediaId } }, data: { isCurrent: true } }),
  ]);
  await logActivity(user, {
    action: "asset.media.current",
    summary: `Marked "${link.media.name}" as the current file for "${asset.name}"`,
    entityType: "mediaItem",
    entityId: mediaId,
    moduleId: asset.moduleId,
  });
  changed();
  return {};
}

/** Removes an item. The Drive file stays, so an undo can restore the row. */
export async function removeMedia(id: string): Promise<MediaResult> {
  const user = await requireUser();
  const before = await prisma.mediaItem.findUnique({ where: { id } });
  if (!before) return {};
  await prisma.mediaItem.delete({ where: { id } });
  await logActivity(user, {
    action: "mediaItem.remove",
    summary: `Removed "${before.name}" from the media library`,
    entityType: "mediaItem",
    entityId: id,
    moduleId: before.moduleId,
    before,
  });
  changed();
  return {};
}
