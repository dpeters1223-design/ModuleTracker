"use server";

import type { AssetReferenceKind } from "@prisma/client";
import { changed } from "@/lib/changed";
import { emailList, logActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { isAllowedSourceName, SOURCE_MIME } from "@/lib/attachments";
import {
  DriveError,
  findOrCreateRootFolder,
  getDriveOwnerToken,
  getFileMeta,
  shareWithEditors,
} from "@/lib/google-drive";

// A brief's source files (Tom's .blend, an .fbx, a Python script) live in their own
// Drive folder, kept apart from the attachment images so a folder of binaries never
// gets mistaken for the media library.
const SOURCES_FOLDER = "ModuleTracker Asset Sources";

export type ReferenceResult = { error?: string };

async function findAsset(moduleId: string, assetId: string) {
  const row = await prisma.moduleAsset.findFirst({ where: { id: assetId, moduleId }, select: { name: true } });
  if (!row) throw new DriveError("That asset no longer exists.");
  return row.name;
}

/** Adds a reference link — a page, a paper, a file that lives somewhere else. */
export async function addReferenceLink(
  moduleId: string,
  assetId: string,
  input: { url: string; label: string; kind: AssetReferenceKind }
): Promise<ReferenceResult> {
  const user = await requireUser();
  const url = input.url.trim();
  const label = input.label.trim();
  if (!/^https?:\/\/\S+$/i.test(url)) return { error: "The link must start with http:// or https://." };
  if (url.length > 2000 || label.length > 200) return { error: "That link or label is too long." };
  const name = await findAsset(moduleId, assetId);
  const ref = await prisma.assetReference.create({
    data: {
      assetId,
      kind: input.kind === "source" ? "source" : "reference",
      url,
      label: label || null,
      addedById: user.id,
    },
  });
  await logActivity(user, {
    action: "asset.reference.add",
    summary: `Added a ${ref.kind === "source" ? "source" : "reference"} link to "${name}"`,
    entityType: "assetReference",
    entityId: ref.id,
    moduleId,
    after: ref,
  });
  changed();
  return {};
}

/**
 * First half of a source-file upload: the browser sends it straight to Drive, so it
 * needs a short-lived owner token and the sources folder.
 */
export async function prepareSourceUpload(
  moduleId: string,
  assetId: string
): Promise<ReferenceResult & { accessToken?: string; folderId?: string }> {
  try {
    await requireUser();
    await findAsset(moduleId, assetId);
    const token = await getDriveOwnerToken();
    const folder = await findOrCreateRootFolder(token, SOURCES_FOLDER);
    if (folder.created) {
      const owner = process.env.DRIVE_OWNER_EMAIL?.trim().toLowerCase();
      const people = emailList(process.env.SHARE_SCRIPTS_WITH).filter((e) => e !== owner);
      const failed = await shareWithEditors(token, folder.id, people);
      if (failed.length) console.warn(`[asset-sources] couldn't share the folder with ${failed.join(", ")}`);
    }
    return { accessToken: token, folderId: folder.id };
  } catch (e) {
    if (e instanceof DriveError) return { error: e.message };
    throw e;
  }
}

/** Second half: check the extension and record the file against the brief. */
export async function registerSourceFile(
  moduleId: string,
  assetId: string,
  fileId: string
): Promise<ReferenceResult> {
  try {
    const user = await requireUser();
    const name = await findAsset(moduleId, assetId);
    const meta = await getFileMeta(await getDriveOwnerToken(), fileId);
    if (!meta) return { error: "The uploaded file couldn't be found in Google Drive." };
    // Re-checked against Drive's own filename: the browser's accept filter can be
    // bypassed by calling this action directly.
    if (!isAllowedSourceName(meta.name)) {
      return { error: `${meta.name.split(".").pop() ?? "That kind of file"} files can't be added as a source file.` };
    }
    const ref = await prisma.assetReference.create({
      data: {
        assetId,
        kind: "source",
        label: meta.name.slice(0, 200),
        driveFileId: meta.id,
        // Never Drive's reported type: these download and must never render or run.
        mimeType: SOURCE_MIME,
        addedById: user.id,
      },
    });
    await logActivity(user, {
      action: "asset.source.add",
      summary: `Added source file "${meta.name}" to asset "${name}"`,
      entityType: "assetReference",
      entityId: ref.id,
      moduleId,
      after: ref,
    });
    changed();
    return {};
  } catch (e) {
    if (e instanceof DriveError) return { error: e.message };
    throw e;
  }
}

/** Marks one source file as the one an artist should open. */
export async function setCurrentSource(moduleId: string, assetId: string, referenceId: string): Promise<ReferenceResult> {
  const user = await requireUser();
  const name = await findAsset(moduleId, assetId);
  const ref = await prisma.assetReference.findFirst({ where: { id: referenceId, assetId } });
  if (!ref) return { error: "That file is no longer listed." };
  await prisma.$transaction([
    prisma.assetReference.updateMany({ where: { assetId, kind: "source" }, data: { isCurrent: false } }),
    prisma.assetReference.update({ where: { id: referenceId }, data: { isCurrent: true } }),
  ]);
  await logActivity(user, {
    action: "asset.source.current",
    summary: `Marked "${ref.label ?? "a file"}" as the current source file for "${name}"`,
    entityType: "assetReference",
    entityId: referenceId,
    moduleId,
  });
  changed();
  return {};
}

/** Removes a link or source file. A Drive file stays in Drive. */
export async function removeReference(moduleId: string, referenceId: string): Promise<ReferenceResult> {
  const user = await requireUser();
  const ref = await prisma.assetReference.findFirst({
    where: { id: referenceId, asset: { moduleId } },
    include: { asset: { select: { name: true } } },
  });
  if (!ref) return {};
  const { asset, ...row } = ref;
  await prisma.assetReference.delete({ where: { id: referenceId } });
  await logActivity(user, {
    action: "asset.reference.remove",
    summary: `Removed "${ref.label ?? ref.url ?? "a reference"}" from asset "${asset.name}"`,
    entityType: "assetReference",
    entityId: referenceId,
    moduleId,
    before: row,
  });
  changed();
  return {};
}
