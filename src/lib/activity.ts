import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { moduleTitle } from "@/lib/script-template";
import { appUrl, postToSlackLater, slackEscape } from "@/lib/slack";

// Change history. Every data change records who did what, and a before/after copy
// so it can be undone. Undo kinds come from the action name:
//   *.create / *.add / *.start / *.import / *.link  → undo deletes what was made
//   *.delete / *.remove / *.unlink                  → undo recreates it from `before`
//   anything else (edit, status, phase…)            → undo restores `before`
// plus two whole-module specials: discovery.update and module.delete.

type Actor = { id: string; email: string };

type EntityType =
  | "task"
  | "taskAttachment"
  | "taskComment"
  | "moduleAsset"
  | "assetReference"
  | "documentLink"
  | "moduleVersion"
  | "changeOrder"
  | "module"
  | "playthroughFeedback"
  | "mediaItem"
  | "mediaAlbum"
  | "mediaAlbumItem"
  | "mediaReview"
  | "featureRequest"
  | "dependencyNode"
  | "dependencyEdge";

export type LogInput = {
  action: string;
  summary: string;
  entityType: EntityType;
  entityId?: string | null;
  moduleId?: string | null;
  /** Needed only when the module no longer exists (e.g. it was just deleted). */
  moduleLabel?: string | null;
  before?: unknown;
  after?: unknown;
  /** false: skip the Slack post for watched people (the caller posts its own message). */
  slack?: boolean;
};

/** Plain JSON copy (Dates become ISO strings; Prisma accepts those back). */
const json = (v: unknown) =>
  v === undefined || v === null ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

export async function logActivity(actor: Actor, input: LogInput) {
  const [user, mod] = await Promise.all([
    prisma.user.findUnique({ where: { id: actor.id }, select: { name: true } }),
    input.moduleId && !input.moduleLabel
      ? prisma.module.findUnique({ where: { id: input.moduleId }, select: { number: true, name: true } })
      : null,
  ]);
  await prisma.activityLog.create({
    data: {
      actorId: actor.id,
      actorEmail: actor.email,
      actorName: user?.name ?? null,
      action: input.action,
      summary: input.summary,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      moduleId: input.moduleId ?? null,
      moduleLabel: input.moduleLabel ?? (mod ? moduleTitle(mod) : null),
      before: json(input.before),
      after: json(input.after),
    },
  });

  // Everything someone in NOTIFY_ABOUT (Tom) does in the app goes to Slack.
  if (input.slack !== false && emailList(process.env.NOTIFY_ABOUT).includes(actor.email.toLowerCase())) {
    const label = input.moduleLabel ?? (mod ? moduleTitle(mod) : null);
    const where = label
      ? mod && input.moduleId
        ? ` · <${appUrl(`/modules/${input.moduleId}`)}|${slackEscape(label)}>`
        : ` · ${slackEscape(label)}`
      : "";
    postToSlackLater(async () => `:pencil2: *${slackEscape(user?.name ?? actor.email)}*${where}: ${slackEscape(input.summary)}`);
  }
}

type UndoKind = "create" | "delete" | "update" | "discovery" | "moduleDelete" | "bulkCreate" | "none";

export function undoKind(action: string): UndoKind {
  if (action === "undo") return "none";
  // script.draft.promote swaps two DocumentLink rows at once (the promoted draft
  // and the script it replaces) — no single-row undo can express that. And a
  // draft's own row can later BECOME the live script via promote, so undoing its
  // original "create" (which deletes by bare id, no type check) could delete the
  // live script out from under the module. Not undoable, either one.
  if (action === "script.draft.promote" || action === "script.draft.start" || action === "script.draft.link") {
    return "none";
  }
  if (action === "discovery.update") return "discovery";
  if (action === "module.delete") return "moduleDelete";
  if (action === "assets.fromScenes") return "bulkCreate";
  const verb = action.split(".").pop()!;
  if (["create", "add", "start", "import", "link"].includes(verb)) return "create";
  if (["delete", "remove", "unlink"].includes(verb)) return "delete";
  return "update";
}

type Row = Record<string, unknown> & { id: string };

/** The Prisma model for an entity type, loosely typed for generic undo. */
function model(tx: Prisma.TransactionClient, type: string) {
  const m = {
    task: tx.task,
    taskAttachment: tx.taskAttachment,
    taskComment: tx.taskComment,
    moduleAsset: tx.moduleAsset,
    assetReference: tx.assetReference,
    documentLink: tx.documentLink,
    moduleVersion: tx.moduleVersion,
    changeOrder: tx.changeOrder,
    module: tx.module,
    playthroughFeedback: tx.playthroughFeedback,
    mediaItem: tx.mediaItem,
    mediaAlbum: tx.mediaAlbum,
    mediaAlbumItem: tx.mediaAlbumItem,
    mediaReview: tx.mediaReview,
  }[type];
  if (!m) throw new Error(`Can't undo changes to ${type}.`);
  return m as unknown as {
    findUnique(a: object): Promise<unknown>;
    create(a: object): Promise<unknown>;
    update(a: object): Promise<unknown>;
    deleteMany(a: object): Promise<{ count: number }>;
    createMany(a: object): Promise<unknown>;
  };
}

/** Recreate a document link, dropping its `addedById` if that user is gone. */
async function recreateLinks(tx: Prisma.TransactionClient, links: Row[]) {
  if (!links.length) return;
  const users = new Set((await tx.user.findMany({ select: { id: true } })).map((u) => u.id));
  await tx.documentLink.createMany({
    data: links.map((l) => ({ ...l, addedById: users.has(l.addedById as string) ? l.addedById : null })) as never,
  });
}

/**
 * Reverses one logged change and records the undo. Returns an error message
 * (for the person clicking Undo) instead of throwing when it can't be undone.
 */
export async function undoActivity(actor: Actor, id: string): Promise<{ error?: string }> {
  const entry = await prisma.activityLog.findUnique({ where: { id } });
  if (!entry) return { error: "That change isn't in the history anymore." };
  if (entry.undoneAt) return { error: "That change was already undone." };
  const kind = undoKind(entry.action);
  if (kind === "none") return { error: "An undo can't itself be undone." };

  // Asset snapshots logged before an asset could appear in several scenes still carry
  // the `sceneId` column the join table replaced, so Prisma would reject them going back in.
  const dropSceneId = <T extends Row | null>(row: T): T => {
    if (!row || !("sceneId" in row)) return row;
    const { sceneId: _gone, ...rest } = row;
    void _gone;
    return rest as T;
  };
  const isAsset = entry.entityType === "moduleAsset";
  const before = (isAsset ? dropSceneId(entry.before as Row | null) : entry.before) as Row | null;
  const after = entry.after as Row | null;
  try {
    await prisma.$transaction(async (tx) => {
      const m = model(tx, entry.entityType);
      if (kind === "bulkCreate") {
        // e.g. "Added 5 assets from the scenes": remove the rows it made.
        await m.deleteMany({ where: { id: { in: (after?.ids as string[] | undefined) ?? [] } } });
      } else if (kind === "create") {
        await m.deleteMany({ where: { id: after?.id ?? entry.entityId } });
      } else if (kind === "delete") {
        if (!before) throw new Error("No saved copy to restore.");
        if (entry.entityType === "documentLink") await recreateLinks(tx, [before]);
        else if (
          (entry.entityType === "task" || entry.entityType === "moduleAsset") &&
          (Array.isArray(before.subtasks) || Array.isArray(before.attachments))
        ) {
          // A deleted task's or asset's copy carries its sub-tasks and images: restore it, then them.
          const { subtasks, attachments, ...task } = before;
          await m.create({ data: task });
          if ((subtasks as Row[] | undefined)?.length) await m.createMany({ data: subtasks });
          if ((attachments as Row[] | undefined)?.length) {
            await tx.taskAttachment.createMany({ data: attachments as never });
          }
        } else if (entry.entityType === "mediaAlbum" && Array.isArray(before.items)) {
          // A deleted album's copy carries its pinned items: the album, then the pins.
          const { items, ...album } = before;
          await m.create({ data: album });
          if ((items as Row[]).length) await tx.mediaAlbumItem.createMany({ data: items as never });
        } else await m.create({ data: before });
      } else if (kind === "update") {
        if (!before) throw new Error("No saved copy to restore.");
        const { id: rowId, ...fields } = before;
        if (!(await m.findUnique({ where: { id: rowId ?? entry.entityId } }))) {
          throw new Error("It has been deleted since, so there's nothing to change back.");
        }
        await m.update({ where: { id: rowId ?? entry.entityId }, data: fields });
      } else if (kind === "discovery") {
        const { module: modBefore, scenes } = before as unknown as { module: Row; scenes: Row[] };
        const { id: modId, ...modFields } = modBefore;
        if (!(await tx.module.findUnique({ where: { id: modId } }))) {
          throw new Error("The module has been deleted since.");
        }
        await tx.module.update({ where: { id: modId }, data: modFields as never });
        await tx.scene.deleteMany({ where: { moduleId: modId, id: { notIn: scenes.map((s) => s.id) } } });
        for (const s of scenes) {
          const { id: sceneId, ...sceneFields } = s;
          await tx.scene.upsert({ where: { id: sceneId }, create: s as never, update: sceneFields as never });
        }
      } else if (kind === "moduleDelete") {
        const t = before as unknown as {
          module: Row;
          scenes: Row[];
          tasks: Row[];
          documentLinks: Row[];
          versions: Row[];
          changeOrders: Row[];
          taskAttachments?: Row[];
          assets?: Row[];
        };
        await tx.module.create({ data: t.module as never });
        if (t.scenes.length) await tx.scene.createMany({ data: t.scenes as never });
        if (t.tasks.length) await tx.task.createMany({ data: t.tasks as never });
        if (t.assets?.length) await tx.moduleAsset.createMany({ data: t.assets.map(dropSceneId) as never });
        if (t.taskAttachments?.length) await tx.taskAttachment.createMany({ data: t.taskAttachments as never });
        if (t.versions.length) await tx.moduleVersion.createMany({ data: t.versions as never });
        if (t.changeOrders.length) await tx.changeOrder.createMany({ data: t.changeOrders as never });
        await recreateLinks(tx, t.documentLinks);
      }
      await tx.activityLog.update({ where: { id }, data: { undoneAt: new Date(), undoneBy: actor.email } });
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: /Unique constraint/i.test(msg) ? "It already exists again, so there's nothing to restore." : msg };
  }

  await logActivity(actor, {
    action: "undo",
    summary: `Undid: ${entry.summary}`,
    entityType: entry.entityType as EntityType,
    entityId: entry.entityId,
    moduleId: entry.moduleId,
    moduleLabel: entry.moduleLabel,
  });
  return {};
}

/** Emails from a comma-separated env var, lowercased. */
export const emailList = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
