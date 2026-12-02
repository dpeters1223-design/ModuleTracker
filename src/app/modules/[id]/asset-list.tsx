"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import type { AssetStatus } from "@prisma/client";
import { ASSET_TYPE_LABELS, ASSET_TYPES, isInHand } from "@/lib/assets";
import { fileKind, isImageMime } from "@/lib/attachments";
import { OwnerPicker } from "@/components/owner-picker";
import { AssetBriefPanel, type BriefReference } from "@/components/asset-brief-panel";
import {
  addAssetsFromScenes,
  createAsset,
  deleteAsset,
  setAssetStatus,
  updateAsset,
  type AssetInput,
  type AssetResult,
} from "./asset-actions";

/** A media-library item linked to this asset. One item can be linked to many assets. */
export type LinkedMedia = {
  id: string;
  name: string;
  mimeType: string | null;
  hasFile: boolean;
  url: string | null;
  /** Whether it is the current choice for THIS asset. */
  isCurrent: boolean;
};
export type AssetRow = AssetInput & {
  id: string;
  media: LinkedMedia[];
  brief: string;
  briefUpdatedAt: string | null;
  briefUpdatedBy: string | null;
  references: BriefReference[];
  /** Per-scene notes, keyed by scene id, for the scenes this asset appears in. */
  sceneNotes: Record<string, string | null>;
};
export type SceneOption = { id: string; label: string };

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 " +
  "focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200 " +
  "dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-800";
const btn = "rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const primaryBtn = `${btn} bg-brand text-white hover:bg-brand-hover dark:bg-gold dark:text-brand dark:hover:bg-gold-dark`;
const secondaryBtn = `${btn} border border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800`;
const linkBtn = "text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100";

/** The checklist tick: expected ↔ received. Unticking also clears "In Uptale". */
export function ReceivedCheckbox({
  moduleId,
  assetId,
  name,
  status,
}: {
  moduleId: string;
  assetId: string;
  name: string;
  status: string;
}) {
  const [pending, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(status);
  const received = isInHand(shown as AssetStatus);
  return (
    <input
      type="checkbox"
      aria-label={`${name}: received`}
      title={received ? "Received (untick if it hasn't arrived)" : "Tick when it's received"}
      checked={received}
      disabled={pending}
      onChange={(e) => {
        const next = e.target.checked ? "received" : "needed";
        startTransition(async () => {
          setShown(next);
          await setAssetStatus(moduleId, assetId, next);
        });
      }}
      className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-green-700 disabled:cursor-wait"
    />
  );
}

/** The optional second tick, once an asset is received: built into Uptale. */
function InUptaleCheckbox({ moduleId, assetId, name, status }: { moduleId: string; assetId: string; name: string; status: string }) {
  const [pending, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(status);
  return (
    <label className="inline-flex cursor-pointer items-center gap-1">
      <input
        type="checkbox"
        aria-label={`${name}: in Uptale`}
        checked={shown === "in_uptale"}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked ? "in_uptale" : "received";
          startTransition(async () => {
            setShown(next);
            await setAssetStatus(moduleId, assetId, next);
          });
        }}
        className="h-3.5 w-3.5 cursor-pointer accent-green-700"
      />
      In Uptale
    </label>
  );
}

function AssetForm({
  initial,
  scenes,
  owners,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: AssetInput;
  scenes: SceneOption[];
  owners: string[];
  submitLabel: string;
  onSubmit: (input: AssetInput) => Promise<AssetResult>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const set = (k: keyof AssetInput, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const toggleScene = (id: string) =>
    setForm((f) => ({
      ...f,
      sceneIds: f.sceneIds.includes(id) ? f.sceneIds.filter((s) => s !== id) : [...f.sceneIds, id],
    }));
  return (
    <form
      className="space-y-3 rounded-md border border-zinc-300 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-900/50"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const res = await onSubmit(form);
          if (res.errors?.length) setErrors(res.errors);
        });
      }}
    >
      {errors.length > 0 && (
        <ul role="alert" className="list-disc pl-5 text-sm text-red-700 dark:text-red-400">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <input
        className={inputCls}
        placeholder="Asset, e.g. Close-up photo of the sputter target"
        value={form.name}
        onChange={(e) => set("name", e.target.value)}
        autoFocus
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs text-zinc-500">
          Type
          <select className={inputCls} value={form.type} onChange={(e) => set("type", e.target.value)}>
            {ASSET_TYPES.map((t) => (
              <option key={t} value={t}>
                {ASSET_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-zinc-500">
          Who&apos;s providing it
          <OwnerPicker value={form.owner} onChange={(v) => set("owner", v)} owners={owners} />
        </label>
        <fieldset className="space-y-1 text-xs text-zinc-500 sm:col-span-3">
          <legend>Scenes it appears in {form.sceneIds.length === 0 && <span>— none yet</span>}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border border-zinc-300 p-2 dark:border-zinc-600">
            {scenes.length === 0 && <span>This module has no scenes yet.</span>}
            {scenes.map((s) => (
              <label key={s.id} className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-zinc-200">
                <input
                  type="checkbox"
                  checked={form.sceneIds.includes(s.id)}
                  onChange={() => toggleScene(s.id)}
                  className="h-4 w-4 cursor-pointer accent-green-700"
                />
                {s.label}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="space-y-1 text-xs text-zinc-500 sm:col-span-2">
          Link (optional: Drive, Box, a video…)
          <input className={inputCls} type="url" placeholder="https://" value={form.url} onChange={(e) => set("url", e.target.value)} />
        </label>
      </div>
      <textarea
        className={`${inputCls} min-h-16`}
        placeholder="Notes (optional)"
        value={form.notes}
        onChange={(e) => set("notes", e.target.value)}
      />
      <div className="flex gap-2">
        <button type="submit" className={primaryBtn} disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </button>
        <button type="button" className={secondaryBtn} onClick={onCancel} disabled={pending}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AssetLine({
  moduleId,
  asset,
  sceneCount,
  onEdit,
  onOpenBrief,
}: {
  moduleId: string;
  asset: AssetRow;
  /** How many scenes it appears in, so a shared asset says so on the line. */
  sceneCount: number;
  onEdit: () => void;
  onOpenBrief: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const briefed = Boolean(asset.brief.trim());
  return (
    <div className="flex flex-wrap items-start gap-3">
      <ReceivedCheckbox moduleId={moduleId} assetId={asset.id} name={asset.name} status={asset.status} />
      <div className="order-last min-w-0 flex-1 basis-full sm:order-none sm:basis-0">
        <button
          type="button"
          onClick={onOpenBrief}
          title={briefed ? "Open the brief" : "No brief yet — open to write one"}
          className={`text-left text-sm decoration-dotted decoration-zinc-400 underline-offset-4 hover:decoration-solid hover:decoration-zinc-900 dark:hover:decoration-zinc-100 ${
            asset.status === "in_uptale" ? "text-zinc-500 underline" : "font-medium underline"
          }`}
        >
          {asset.name}
          {!briefed && <span className="ml-2 align-middle text-[10px] font-normal tracking-wide text-amber-700 uppercase dark:text-amber-400">No brief</span>}
        </button>
        <p className="text-xs text-zinc-500">
          {sceneCount > 1 && <span title="Used in more than one scene">In {sceneCount} scenes · </span>}
          {[ASSET_TYPE_LABELS[asset.type as keyof typeof ASSET_TYPE_LABELS], asset.owner].filter(Boolean).join(" · ")}
          {isInHand(asset.status as AssetStatus) && (
            <>
              {" · "}
              <span className="font-medium text-green-800 dark:text-green-400">✓ Received</span>
              {" · "}
              <InUptaleCheckbox moduleId={moduleId} assetId={asset.id} name={asset.name} status={asset.status} />
            </>
          )}
          {asset.status === "requested" && <span className="text-amber-700 dark:text-amber-400"> · Requested</span>}
          {asset.url && (
            <>
              {" · "}
              <a href={asset.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100">
                Open link ↗
              </a>
            </>
          )}
        </p>
        {asset.notes && <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-400">{asset.notes}</p>}
        {asset.media.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2">
            {asset.media.map((m) => {
              const href = m.url ?? `/api/media/${m.id}`;
              const image = m.hasFile && isImageMime(m.mimeType ?? "");
              return (
                <li key={m.id} className="relative">
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`${m.name}${m.isCurrent ? " — the current file for this asset" : ""}`}
                    className={`block overflow-hidden rounded-md border ${
                      m.isCurrent
                        ? "border-green-600 ring-2 ring-green-600/40 dark:border-green-500"
                        : "border-teal/50 dark:border-teal/40"
                    }`}
                  >
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route
                      <img
                        src={`/api/media/${m.id}?thumb=1`}
                        alt={m.name}
                        loading="lazy"
                        className="h-16 w-16 object-cover"
                      />
                    ) : (
                      <span className="flex h-16 w-16 items-center justify-center bg-teal-light text-[10px] font-semibold tracking-wide text-brand uppercase dark:bg-teal/20 dark:text-teal-light">
                        {m.url ? "Link" : fileKind(m.mimeType ?? "")}
                      </span>
                    )}
                  </a>
                  {/* Marked on the thumbnail itself, so which version is current is
                      readable from the asset list without opening the brief. */}
                  {m.isCurrent && (
                    <span className="pointer-events-none absolute -top-1 -right-1 rounded-full bg-green-600 px-1 text-[9px] font-bold text-white">
                      ✓
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="ml-auto flex gap-3 sm:ml-0">
        {/* Files are added from the brief now — one place, so a file and the brief it
            belongs to can't end up in two lists that don't know about each other. */}
        <Link href={`/media?asset=${asset.id}`} className={linkBtn} title="Open the media library, pre-filled for this asset">
          Media library
        </Link>
        <button type="button" className={linkBtn} onClick={onEdit}>
          Edit
        </button>
        <button
          type="button"
          className={linkBtn}
          disabled={pending}
          onClick={() => {
            if (!confirm(`Delete asset "${asset.name}"?`)) return;
            startTransition(async () => {
              await deleteAsset(moduleId, asset.id);
            });
          }}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

/** The module's asset checklist, grouped by scene, with progress and "Add from scenes". */
export function AssetList({
  moduleId,
  assets,
  scenes,
  owners,
  fromScenes,
  mentionNames = [],
  openBriefFor,
}: {
  moduleId: string;
  assets: AssetRow[];
  scenes: SceneOption[];
  owners: string[];
  /** How many assets the scenes call for that aren't listed yet. */
  fromScenes: number;
  /** Team names the brief's "@" menu offers. */
  mentionNames?: string[];
  /** ?asset=<id> on the URL — an @mention links straight to that asset's brief. */
  openBriefFor?: string | null;
}) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [briefId, setBriefId] = useState<string | null>(
    openBriefFor && assets.some((a) => a.id === openBriefFor) ? openBriefFor : null
  );
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState("");

  const inHand = assets.filter((a) => isInHand(a.status as AssetStatus)).length;
  const built = assets.filter((a) => a.status === "in_uptale").length;
  // An asset appears under every scene it belongs to, so a shared one is listed more
  // than once on purpose — each scene's list is what that scene needs.
  const groups = [
    ...scenes.map((s) => ({ key: s.id, label: s.label, items: assets.filter((a) => a.sceneIds.includes(s.id)) })),
    { key: "none", label: "Not tied to a scene", items: assets.filter((a) => !a.sceneIds.some((id) => scenes.some((s) => s.id === id))) },
  ].filter((g) => g.items.length);
  const blank: AssetInput = { name: "", type: "image2d", sceneIds: [], owner: "", status: "needed", url: "", notes: "" };
  const briefAsset = assets.find((a) => a.id === briefId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {assets.length === 0 ? (
            "No assets listed yet."
          ) : (
            <>
              {inHand} of {assets.length} received · {built} in Uptale
            </>
          )}
          {note && <span className="ml-2 text-green-700 dark:text-green-400">{note}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {fromScenes > 0 && (
            <button
              type="button"
              className={secondaryBtn}
              disabled={pending}
              title="Adds a row for each 2D image, 2D video, 3D object and media asset the scenes mention that isn't listed yet"
              onClick={() =>
                startTransition(async () => {
                  const res = await addAssetsFromScenes(moduleId);
                  setNote(res.added ? `Added ${res.added} from the scenes.` : "");
                })
              }
            >
              {pending ? "Adding…" : `Add ${fromScenes} from scenes`}
            </button>
          )}
          {!adding && (
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => {
                setEditingId(null);
                setAdding(true);
              }}
            >
              + Add asset
            </button>
          )}
        </div>
      </div>

      {adding && (
        <AssetForm
          initial={blank}
          scenes={scenes}
          owners={owners}
          submitLabel="Add asset"
          onCancel={() => setAdding(false)}
          onSubmit={async (input) => {
            const res = await createAsset(moduleId, input);
            if (!res.errors?.length) setAdding(false);
            return res;
          }}
        />
      )}

      {groups.map((g) => (
        <section key={g.key} className="space-y-2">
          <h3 className="text-sm font-semibold">
            {g.label}{" "}
            <span className="text-xs font-normal text-zinc-500">
              {g.items.filter((a) => isInHand(a.status as AssetStatus)).length}/{g.items.length} received
            </span>
          </h3>
          <ul className="divide-y divide-zinc-300 rounded-lg border border-zinc-300 bg-white dark:divide-zinc-700 dark:border-zinc-700 dark:bg-zinc-950">
            {g.items.map((asset) => (
              <li
                key={asset.id}
                className={`px-3 py-2.5 ${isInHand(asset.status as AssetStatus) ? "bg-green-50/70 dark:bg-green-950/25" : ""}`}
              >
                {editingId === asset.id ? (
                  <AssetForm
                    initial={asset}
                    scenes={scenes}
                    owners={owners}
                    submitLabel="Save"
                    onCancel={() => setEditingId(null)}
                    onSubmit={async (input) => {
                      const res = await updateAsset(moduleId, asset.id, input);
                      if (!res.errors?.length) setEditingId(null);
                      return res;
                    }}
                  />
                ) : (
                  <AssetLine
                    moduleId={moduleId}
                    asset={asset}
                    sceneCount={asset.sceneIds.length}
                    onEdit={() => {
                      setAdding(false);
                      setEditingId(asset.id);
                    }}
                    onOpenBrief={() => setBriefId(asset.id)}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {briefAsset && (
        <AssetBriefPanel
          mentionNames={mentionNames}
          moduleId={moduleId}
          onClose={() => setBriefId(null)}
          asset={{
            id: briefAsset.id,
            name: briefAsset.name,
            type: briefAsset.type,
            owner: briefAsset.owner,
            status: briefAsset.status,
            notes: briefAsset.notes,
            brief: briefAsset.brief,
            briefUpdatedAt: briefAsset.briefUpdatedAt,
            briefUpdatedBy: briefAsset.briefUpdatedBy,
            references: briefAsset.references,
            media: briefAsset.media,
            scenes: scenes
              .filter((s) => briefAsset.sceneIds.includes(s.id))
              .map((s) => ({ id: s.id, label: s.label, note: briefAsset.sceneNotes[s.id] ?? null })),
          }}
        />
      )}
    </div>
  );
}
