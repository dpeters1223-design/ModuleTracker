"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import {
  ACCEPT_ATTR,
  MAX_UPLOAD_BYTES,
  fileKind,
  formatBytes,
  isAllowedMime,
  isImageMime,
} from "@/lib/attachments";
import {
  addMediaLink,
  attachExistingMedia,
  createQuickAsset,
  prepareMediaUpload,
  registerMedia,
  removeMedia,
  unlinkAssetMedia,
  updateMedia,
  type MediaInput,
} from "./media-actions";
import { setAlbumPin, setMediaReview } from "./album-actions";
import type { MediaReviewStatus } from "@prisma/client";
import { TagsInput } from "@/components/tags-input";
import type { GridView } from "@/components/view-toggle";

export type MediaRow = {
  id: string;
  name: string;
  description: string | null;
  tags: string[];
  mimeType: string | null;
  url: string | null;
  hasFile: boolean;
  addedBy: string | null;
  when: string;
  moduleId: string | null;
  moduleLabel: string | null;
  sceneId: string | null;
  /** Every asset this item is used by — the reusable pieces serve a great many. */
  assetIds: string[];
  /**
   * An older version: every asset using it has since marked a different file current.
   * Hidden from the library's default grid, and badged when shown.
   */
  isSuperseded?: boolean;
  /** Albums this item already belongs to (by tag or by pin). Omitted where it's not worth computing. */
  albumsIn?: { id: string; name: string }[];
  /** This item's review state within the album it's being shown inside (see `album`). */
  review?: { status: MediaReviewStatus; note: string | null } | null;
};

export type ModuleOption = { id: string; label: string };
export type AssetOption = { id: string; moduleId: string; name: string };
export type AlbumOption = { id: string; name: string };
/** Kept as an alias so existing imports of `MediaView` don't need to change. */
export type MediaView = GridView;
/** Set on a tile shown inside an album, so it can say how the item got there. */
export type AlbumContext = { id: string; pinned: boolean; needsReview?: boolean };

const REVIEW_STATUS_LABELS: Record<MediaReviewStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  changes_requested: "Needs changes",
};

/** The Approved / Needs changes control shown on a tile inside a review album. */
function ReviewControl({ albumId, item }: { albumId: string; item: MediaRow }) {
  const current = item.review?.status ?? "pending";
  const [status, setStatus] = useState<MediaReviewStatus>(current);
  const [note, setNote] = useState(item.review?.note ?? "");
  const [editingNote, setEditingNote] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  const save = (nextStatus: MediaReviewStatus, nextNote: string) => {
    startTransition(async () => {
      const res = await setMediaReview(albumId, item.id, nextStatus, nextNote);
      if (res.errors?.length) return setErrors(res.errors);
      setErrors([]);
      setEditingNote(false);
    });
  };

  const badgeCls: Record<MediaReviewStatus, string> = {
    pending: "border-zinc-300 text-zinc-600 dark:border-zinc-600 dark:text-zinc-300",
    approved: "border-green-300 text-green-700 dark:border-green-800 dark:text-green-400",
    changes_requested: "border-amber-300 text-amber-800 dark:border-amber-800 dark:text-amber-400",
  };

  return (
    <div className="space-y-1">
      <select
        aria-label={`Review status for "${item.name}"`}
        className={`w-full rounded border bg-white px-1.5 py-1 text-xs font-medium dark:bg-zinc-900 ${badgeCls[status]}`}
        value={status}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value as MediaReviewStatus;
          setStatus(next);
          if (next === "changes_requested") {
            setEditingNote(true);
            return; // wait for the required note before saving
          }
          save(next, note);
        }}
      >
        {(Object.keys(REVIEW_STATUS_LABELS) as MediaReviewStatus[]).map((s) => (
          <option key={s} value={s}>
            {REVIEW_STATUS_LABELS[s]}
          </option>
        ))}
      </select>
      {item.review?.note && !editingNote && (
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          “{item.review.note}”{" "}
          <button type="button" className="text-zinc-500 underline hover:text-zinc-900 dark:hover:text-zinc-100" onClick={() => setEditingNote(true)}>
            Edit
          </button>
        </p>
      )}
      {editingNote && (
        <div className="space-y-1">
          {errors.length > 0 && <p className="text-xs text-red-700 dark:text-red-400">{errors[0]}</p>}
          <textarea
            aria-label={`Note on "${item.name}"`}
            className="w-full rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs dark:border-zinc-600 dark:bg-zinc-900"
            placeholder="What needs to change? (mention @Name to ping them)"
            value={note}
            autoFocus
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2">
            <button
              type="button"
              className="text-xs font-medium text-brand hover:underline dark:text-gold"
              disabled={pending}
              onClick={() => save(status, note)}
            >
              Save
            </button>
            <button
              type="button"
              className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              disabled={pending}
              onClick={() => {
                setEditingNote(false);
                setStatus(current);
                setNote(item.review?.note ?? "");
                setErrors([]);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 " +
  "focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200 " +
  "dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-800";
const btn = "rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const primaryBtn = `${btn} bg-brand text-white hover:bg-brand-hover dark:bg-gold dark:text-brand dark:hover:bg-gold-dark`;
const secondaryBtn = `${btn} border border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800`;

const THUMB_SIDE = 480; // px; a grid tile never needs the full-size photo

/** A small copy of an image, uploaded alongside the original so the grid loads fast. */
async function makeThumb(file: File): Promise<File | null> {
  if (!isImageMime(file.type)) return null;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, THUMB_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.75));
    if (!blob) return null;
    return new File([blob], `thumb-${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  } catch {
    return null; // e.g. HEIC the browser can't decode: the grid uses the original
  }
}

async function uploadToDrive(
  file: File,
  target: { accessToken: string; folderId?: string },
  onProgress?: (fraction: number) => void
): Promise<string> {
  const init = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${target.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": file.type || "application/octet-stream",
    },
    body: JSON.stringify({ name: file.name, ...(target.folderId ? { parents: [target.folderId] } : {}) }),
  });
  const location = init.headers.get("Location");
  if (!init.ok || !location) throw new Error(`Google Drive refused the upload (${init.status}).`);
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", location, true);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve((JSON.parse(xhr.responseText) as { id: string }).id)
        : reject(new Error(`Upload to Google Drive failed (${xhr.status}).`));
    xhr.onerror = () => reject(new Error("The upload was interrupted."));
    xhr.send(file);
  });
}

const blankInput = (): MediaInput => ({ name: "", description: "", tags: [], moduleId: "", sceneId: "", assetId: "" });

/** Sentinel for the Asset select's "+ New asset…" row — never a real asset id. */
const NEW_ASSET = "__new__";

/**
 * Name, module, asset, tags and description — shared by the add and edit forms.
 * Asset is scoped to whichever module is picked, since an asset belongs to one
 * module and the two selects need to agree: switching the module drops an asset
 * choice that no longer belongs to it, rather than leaving a mismatched pair.
 *
 * The asset list also offers "+ New asset…" — picking that opens a name field
 * right here, so the asset can be created and linked without leaving the upload
 * or link form to go build out the module's asset list first.
 */
function Fields({
  value,
  onChange,
  modules,
  assets,
  knownTags,
  nameOptional,
  mediaId,
  linkedAssetIds = [],
}: {
  value: MediaInput;
  onChange: (v: MediaInput) => void;
  modules: ModuleOption[];
  assets: AssetOption[];
  knownTags: string[];
  nameOptional?: boolean;
  /** Set when editing an existing item, so its current asset links can be shown. */
  mediaId?: string;
  linkedAssetIds?: string[];
}) {
  const set = <K extends keyof MediaInput>(k: K, v: MediaInput[K]) => onChange({ ...value, [k]: v });
  const [unlinking, startUnlink] = useTransition();
  const linked = linkedAssetIds
    .map((id) => assets.find((a) => a.id === id))
    .filter((a): a is AssetOption => Boolean(a));
  const assetsInModule = assets.filter((a) => a.moduleId === value.moduleId);
  const [newAssetName, setNewAssetName] = useState<string | null>(null);
  const [creatingAsset, setCreatingAsset] = useState(false);
  const [newAssetError, setNewAssetError] = useState("");

  async function addNewAsset() {
    const name = (newAssetName ?? "").trim();
    if (!name) return;
    setCreatingAsset(true);
    setNewAssetError("");
    const res = await createQuickAsset(value.moduleId, name);
    setCreatingAsset(false);
    if (res.errors?.length) return setNewAssetError(res.errors[0]);
    set("assetId", res.id!);
    setNewAssetName(null);
  }

  return (
    <div className="space-y-2">
      <input
        aria-label="Name"
        className={inputCls}
        placeholder={nameOptional ? "Name (optional — the filename is used)" : "Name"}
        value={value.name}
        onChange={(e) => set("name", e.target.value)}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          aria-label="Module"
          className={inputCls}
          value={value.moduleId}
          onChange={(e) => {
            const moduleId = e.target.value;
            const stillValid = assets.some((a) => a.id === value.assetId && a.moduleId === moduleId);
            onChange({ ...value, moduleId, assetId: stillValid ? value.assetId : "" });
            setNewAssetName(null);
          }}
        >
          <option value="">No module</option>
          {modules.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Asset"
          className={inputCls}
          value={newAssetName !== null ? NEW_ASSET : value.assetId}
          disabled={!value.moduleId}
          onChange={(e) => {
            if (e.target.value === NEW_ASSET) {
              setNewAssetName("");
              setNewAssetError("");
            } else {
              setNewAssetName(null);
              set("assetId", e.target.value);
            }
          }}
        >
          <option value="">
            {!value.moduleId
              ? "Pick a module first"
              : linked.length
                ? "+ Link to another asset…"
                : "+ Link to an asset…"}
          </option>
          {assetsInModule.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
          {value.moduleId && <option value={NEW_ASSET}>+ New asset…</option>}
        </select>
      </div>
      {/* What it is already on, so "+ Link to another asset…" reads as an addition and
          it is obvious that linking somewhere new takes nothing away. */}
      {linked.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {linked.map((a) => (
            <li
              key={a.id}
              className="flex items-center gap-1 rounded-full bg-teal-light px-2 py-0.5 text-xs text-brand dark:bg-teal/20 dark:text-teal-light"
            >
              <span>{a.name}</span>
              {mediaId && (
                <button
                  type="button"
                  aria-label={`Unlink from ${a.name}`}
                  title={`Unlink from ${a.name}. The file stays in the library and on any other asset using it.`}
                  className="font-bold opacity-60 hover:opacity-100"
                  disabled={unlinking}
                  onClick={() => startUnlink(async () => void (await unlinkAssetMedia(mediaId, a.id)))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {newAssetName !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="New asset name"
            className={inputCls}
            placeholder="New asset's name"
            autoFocus
            value={newAssetName}
            onChange={(e) => setNewAssetName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void addNewAsset();
              }
            }}
          />
          <button
            type="button"
            className={secondaryBtn}
            disabled={creatingAsset || !newAssetName.trim()}
            onClick={() => void addNewAsset()}
          >
            {creatingAsset ? "Adding…" : "Add"}
          </button>
          <button
            type="button"
            className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
            onClick={() => {
              setNewAssetName(null);
              setNewAssetError("");
            }}
          >
            Cancel
          </button>
          {newAssetError && <p className="w-full text-xs text-red-700 dark:text-red-400">{newAssetError}</p>}
        </div>
      )}
      <TagsInput
        value={value.tags}
        onChange={(tags) => set("tags", tags)}
        knownTags={knownTags}
        listId="media-tag-options"
        placeholder="Tags, comma separated — e.g. reference, wafer carrier"
      />
      <textarea
        aria-label="Description"
        className={`${inputCls} min-h-16`}
        placeholder="Description (optional)"
        value={value.description}
        onChange={(e) => set("description", e.target.value)}
      />
    </div>
  );
}

export function MediaTile({
  item,
  modules,
  assets = [],
  knownTags,
  albums = [],
  album,
  view = "large",
}: {
  item: MediaRow;
  modules: ModuleOption[];
  assets?: AssetOption[];
  knownTags: string[];
  /** Albums this item can be added to, from the "Add to album" picker. */
  albums?: AlbumOption[];
  /** Present when the tile is being shown inside an album. */
  album?: AlbumContext;
  view?: MediaView;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<MediaInput>({
    name: item.name,
    description: item.description ?? "",
    tags: item.tags,
    moduleId: item.moduleId ?? "",
    sceneId: item.sceneId ?? "",
    // Starts blank on purpose: the picker ADDS an asset link, so pre-filling it with one
    // the item already has would read as "this is the asset", which stopped being true
    // once an item could serve several.
    assetId: "",
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  const href = item.url ?? `/api/media/${item.id}`;
  const image = item.hasFile && item.mimeType && isImageMime(item.mimeType);

  // A plain function, not a nested component — it just returns JSX, so calling it
  // doesn't give React a new component identity to remount on every render.
  const thumb = (className: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" title={item.name} className={className}>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route
        <img
          src={`/api/media/${item.id}?thumb=1`}
          alt={item.name}
          loading="lazy"
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-xs font-semibold tracking-wide text-zinc-500 uppercase">
          {item.url ? "Link" : fileKind(item.mimeType ?? "")}
        </span>
      )}
    </a>
  );

  const formBody = (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const res = await updateMedia(item.id, form);
          if (res.errors?.length) return setErrors(res.errors);
          setErrors([]);
          setEditing(false);
        });
      }}
    >
      {errors.length > 0 && (
        <ul role="alert" className="list-disc pl-5 text-xs text-red-700 dark:text-red-400">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <Fields
        value={form}
        onChange={setForm}
        modules={modules}
        assets={assets}
        knownTags={knownTags}
        mediaId={item.id}
        linkedAssetIds={item.assetIds}
      />
      <div className="flex gap-2">
        <button type="submit" className={primaryBtn} disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" className={secondaryBtn} disabled={pending} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );

  const actionsRow = (
    <div className="flex flex-wrap gap-3 text-xs text-zinc-500">
      <button type="button" className="hover:text-zinc-900 dark:hover:text-zinc-100" onClick={() => setEditing(true)}>
        Edit
      </button>
      {album ? (
        album.pinned ? (
          <button
            type="button"
            className="hover:text-zinc-900 dark:hover:text-zinc-100"
            disabled={pending}
            onClick={() => startTransition(async () => void (await setAlbumPin(album.id, item.id, false)))}
          >
            Take out of album
          </button>
        ) : (
          // It is in by tag, so there is no pin to remove: re-tagging it is the
          // only way out, and saying so beats a button that does nothing.
          <span title="Remove the matching tag to take it out">In by tag</span>
        )
      ) : null}
      <button
        type="button"
        className="hover:text-red-700 dark:hover:text-red-400"
        disabled={pending}
        onClick={() => {
          if (!confirm(`Remove "${item.name}" from the library? The file stays in Drive.`)) return;
          startTransition(async () => {
            await removeMedia(item.id);
          });
        }}
      >
        Remove
      </button>
    </div>
  );

  // Albums this item is already in — by pin or by tag — so the picker only offers
  // ones it isn't in yet, and the tile can say where it already lives. The album
  // this tile is being shown inside of is left out: that's already obvious from
  // "Take out of album" / "In by tag" right next to it.
  const albumsIn = (item.albumsIn ?? []).filter((a) => a.id !== album?.id);
  const albumsAvailable = albums.filter((a) => !albumsIn.some((x) => x.id === a.id));

  const albumsInLine = albumsIn.length > 0 && (
    <p className="text-xs text-zinc-500">
      In:{" "}
      {albumsIn.map((a, i) => (
        <span key={a.id}>
          {i > 0 && ", "}
          <Link href={`/media/albums/${a.id}`} className="hover:underline">
            {a.name}
          </Link>
        </span>
      ))}
    </p>
  );

  const albumPicker = albumsAvailable.length > 0 && (
    <select
      aria-label={`Add "${item.name}" to an album`}
      className="w-full rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300"
      value=""
      disabled={pending}
      onChange={(e) => {
        const albumId = e.target.value;
        if (!albumId) return;
        e.target.value = "";
        startTransition(async () => void (await setAlbumPin(albumId, item.id, true)));
      }}
    >
      <option value="">Add to album…</option>
      {albumsAvailable.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  );

  if (view === "list") {
    return (
      <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
        {editing ? (
          <div className="w-full">{formBody}</div>
        ) : (
          <>
            {thumb(
              "block h-12 w-12 shrink-0 overflow-hidden rounded border border-zinc-300 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900"
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{item.name}</p>
              <p className="flex flex-wrap items-center gap-x-1 truncate text-xs text-zinc-500">
                {item.moduleLabel ? (
                  <Link href={`/modules/${item.moduleId}`} className="hover:underline underline-offset-4">
                    {item.moduleLabel}
                  </Link>
                ) : (
                  "No module"
                )}
                {item.tags.length > 0 && (
                  <>
                    {" · "}
                    {item.tags.map((t, i) => (
                      <span key={t}>
                        {i > 0 && ", "}
                        <Link
                          href={`/media?tag=${encodeURIComponent(t)}`}
                          className="text-brand hover:underline dark:text-teal-light"
                        >
                          {t}
                        </Link>
                      </span>
                    ))}
                  </>
                )}
                {item.addedBy && ` · ${item.addedBy}`}
              </p>
              {albumsInLine}
              {album?.needsReview && <ReviewControl albumId={album.id} item={item} />}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3 sm:ml-auto">{actionsRow}</div>
            {albumPicker && <div className="w-full sm:w-44">{albumPicker}</div>}
          </>
        )}
      </li>
    );
  }

  if (view === "small") {
    return (
      <li
        className={`flex flex-col overflow-hidden rounded-lg border border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-950 ${
          editing ? "col-span-2 row-span-2 sm:col-span-3" : ""
        }`}
      >
        {thumb("block aspect-square bg-zinc-100 dark:bg-zinc-900")}
        <div className="flex flex-1 flex-col gap-1 p-2">
          {editing ? (
            formBody
          ) : (
            <>
              <p className="truncate text-xs font-medium" title={item.name}>
                {item.name}
              </p>
              {albumsIn.length > 0 && (
                <p className="truncate text-[10px] text-zinc-500" title={`In: ${albumsIn.map((a) => a.name).join(", ")}`}>
                  In: {albumsIn.map((a) => a.name).join(", ")}
                </p>
              )}
              {album?.needsReview && <ReviewControl albumId={album.id} item={item} />}
              {actionsRow}
              {albumPicker}
            </>
          )}
        </div>
      </li>
    );
  }

  // Large icons: the original grid tile, full detail.
  return (
    <li className="flex flex-col overflow-hidden rounded-lg border border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-950">
      {thumb("block aspect-square bg-zinc-100 dark:bg-zinc-900")}
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        {editing ? (
          formBody
        ) : (
          <>
            <p className="text-sm font-medium break-words">{item.name}</p>
            {/* Only visible when older versions are being shown on purpose, so it is a
                label on something deliberately looked up, not a warning in the way. */}
            {item.isSuperseded && (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-500">
                Older version — a newer file is current on its asset
              </p>
            )}
            {item.description && (
              <p className="line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400" title={item.description}>
                {item.description}
              </p>
            )}
            {item.tags.length > 0 && (
              <ul className="flex flex-wrap gap-1">
                {item.tags.map((t) => (
                  <li key={t}>
                    <Link
                      href={`/media?tag=${encodeURIComponent(t)}`}
                      className="block rounded-full bg-teal-light px-2 py-0.5 text-xs font-medium text-brand hover:underline dark:bg-teal/25 dark:text-teal-light"
                    >
                      {t}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-auto pt-1 text-xs text-zinc-500">
              {item.moduleLabel ? (
                <Link href={`/modules/${item.moduleId}`} className="hover:underline underline-offset-4">
                  {item.moduleLabel}
                </Link>
              ) : (
                "No module"
              )}
              {item.addedBy && ` · ${item.addedBy}`}
            </p>
            {albumsInLine}
            {album?.needsReview && <ReviewControl albumId={album.id} item={item} />}
            {actionsRow}
            {albumPicker && <div className="mt-1">{albumPicker}</div>}
          </>
        )}
      </div>
    </li>
  );
}

export function MediaLibrary({
  items,
  modules,
  assets = [],
  knownTags,
  albums = [],
  initialAsset,
  view = "large",
}: {
  items: MediaRow[];
  modules: ModuleOption[];
  assets?: AssetOption[];
  knownTags: string[];
  albums?: AlbumOption[];
  /** Arriving from an asset's "Media library" link: open the uploader pre-filled. */
  initialAsset?: AssetOption;
  view?: MediaView;
}) {
  // Arriving pre-filled for an asset no longer forces straight into "upload new" —
  // there's now a real alternative (an existing item), so the choice is left visible.
  const [adding, setAdding] = useState<"file" | "link" | "pick" | null>(null);
  const [form, setForm] = useState<MediaInput>(() =>
    initialAsset ? { ...blankInput(), moduleId: initialAsset.moduleId, assetId: initialAsset.id } : blankInput()
  );
  const [linkUrl, setLinkUrl] = useState("");
  const [pickQuery, setPickQuery] = useState("");
  const [status, setStatus] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pickMatches = useMemo(() => {
    const q = pickQuery.trim().toLowerCase();
    return q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;
  }, [items, pickQuery]);
  useEffect(() => {
    if (adding === "file") panel.current?.focus();
  }, [adding]);

  async function upload(picked: File[]) {
    const ok = picked.filter((f) => isAllowedMime(f.type));
    if (!ok.length) return setErrors(["None of those files can go in the library."]);
    const tooBig = ok.find((f) => f.size > MAX_UPLOAD_BYTES);
    if (tooBig) {
      return setErrors([`${tooBig.name} is ${formatBytes(tooBig.size)} — the limit is ${formatBytes(MAX_UPLOAD_BYTES)}.`]);
    }
    setBusy(true);
    setErrors([]);
    try {
      const prep = await prepareMediaUpload();
      if (prep.errors?.length || !prep.accessToken) throw new Error(prep.errors?.[0] ?? "Couldn't start the upload.");
      for (const [i, file] of ok.entries()) {
        const which = ok.length > 1 ? `${i + 1} of ${ok.length}` : file.name;
        setStatus(`Uploading ${which}…`);
        const fileId = await uploadToDrive(file, { accessToken: prep.accessToken, folderId: prep.folderId }, (p) =>
          setStatus(`Uploading ${which}… ${Math.round(p * 100)}%`)
        );
        const thumb = await makeThumb(file);
        const thumbId = thumb
          ? await uploadToDrive(thumb, { accessToken: prep.accessToken, folderId: prep.folderId })
          : null;
        // Several files share the tags and module, but each keeps its own filename
        // unless exactly one was picked and a name was typed.
        const res = await registerMedia(fileId, thumbId, {
          ...form,
          name: ok.length === 1 ? form.name : "",
        });
        if (res.errors?.length) throw new Error(res.errors[0]);
      }
      setAdding(null);
      setForm(blankInput());
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  return (
    <>
      {initialAsset && adding === null && (
        <p className="mb-2 text-sm text-zinc-600 dark:text-zinc-400">
          Adding media for <span className="font-medium text-zinc-900 dark:text-zinc-100">{initialAsset.name}</span>.
        </p>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {adding === null && (
          <>
            <button type="button" className={primaryBtn} onClick={() => setAdding("file")}>
              + Upload files
            </button>
            <button type="button" className={secondaryBtn} onClick={() => setAdding("link")}>
              + Add a link
            </button>
            {initialAsset && (
              <button type="button" className={secondaryBtn} onClick={() => setAdding("pick")}>
                Choose from library
              </button>
            )}
          </>
        )}
      </div>

      {adding === "file" && (
        <div
          tabIndex={-1}
          ref={panel}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) {
              e.preventDefault();
              void upload(files);
            }
          }}
          className="mb-6 space-y-3 rounded-lg border border-dashed border-zinc-400 bg-zinc-50 p-4 outline-none focus:border-zinc-600 dark:border-zinc-500 dark:bg-zinc-900/50"
        >
          {initialAsset && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Adding media for <span className="font-medium text-zinc-900 dark:text-zinc-100">{initialAsset.name}</span> — change
              the Asset field below if that&apos;s not right.
            </p>
          )}
          {errors.length > 0 && (
            <ul role="alert" className="list-disc pl-5 text-sm text-red-700 dark:text-red-400">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          <Fields value={form} onChange={setForm} modules={modules} assets={assets} knownTags={knownTags} nameOptional />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={primaryBtn} disabled={busy} onClick={() => fileInput.current?.click()}>
              Choose files…
            </button>
            <span className="text-xs text-zinc-500">{busy ? status : "or paste a screenshot (Ctrl+V)"}</span>
            <button
              type="button"
              className="ml-auto text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              disabled={busy}
              onClick={() => {
                setAdding(null);
                setErrors([]);
              }}
            >
              Cancel
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT_ATTR}
            multiple
            hidden
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length) void upload(files);
            }}
          />
        </div>
      )}

      {adding === "link" && (
        <form
          className="mb-6 space-y-3 rounded-lg border border-zinc-300 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-900/50"
          onSubmit={(e) => {
            e.preventDefault();
            startTransition(async () => {
              const res = await addMediaLink(linkUrl, form);
              if (res.errors?.length) return setErrors(res.errors);
              setErrors([]);
              setLinkUrl("");
              setForm(blankInput());
              setAdding(null);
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
            aria-label="Link"
            type="url"
            required
            className={inputCls}
            placeholder="https://… a Drive file, a stock photo page, anything"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
          />
          <Fields value={form} onChange={setForm} modules={modules} assets={assets} knownTags={knownTags} />
          <div className="flex gap-2">
            <button type="submit" className={primaryBtn} disabled={pending}>
              {pending ? "Saving…" : "Add to library"}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              disabled={pending}
              onClick={() => {
                setAdding(null);
                setErrors([]);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {adding === "pick" && initialAsset && (
        <div className="mb-6 space-y-3 rounded-lg border border-zinc-300 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-900/50">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Pick something already in the library to attach to{" "}
            <span className="font-medium text-zinc-900 dark:text-zinc-100">{initialAsset.name}</span>.
          </p>
          {errors.length > 0 && (
            <ul role="alert" className="list-disc pl-5 text-sm text-red-700 dark:text-red-400">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          <input
            aria-label="Search the library"
            className={inputCls}
            placeholder="Search by name…"
            value={pickQuery}
            onChange={(e) => setPickQuery(e.target.value)}
            autoFocus
          />
          <ul className="max-h-96 divide-y divide-zinc-200 overflow-y-auto rounded-md border border-zinc-300 bg-white dark:divide-zinc-800 dark:border-zinc-700 dark:bg-zinc-950">
            {(() => {
              if (pickMatches.length === 0) {
                return <li className="p-3 text-sm text-zinc-500">Nothing matches.</li>;
              }
              return pickMatches.map((i) => {
                const pickImage = i.hasFile && isImageMime(i.mimeType ?? "");
                const already = i.assetIds.includes(initialAsset.id);
                const alsoUsedBy = i.assetIds.filter((id) => id !== initialAsset.id).length;
                return (
                  <li key={i.id} className="flex items-center gap-3 p-2">
                    <span className="block h-10 w-10 shrink-0 overflow-hidden rounded border border-zinc-300 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900">
                      {pickImage ? (
                        // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route
                        <img src={`/api/media/${i.id}?thumb=1`} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-[9px] font-semibold tracking-wide text-zinc-500 uppercase">
                          {i.url ? "Link" : fileKind(i.mimeType ?? "")}
                        </span>
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{i.name}</p>
                      <p className="truncate text-xs text-zinc-500">
                        {/* No warning about other assets any more: being used by several is
                            the normal state of a reusable graphic, and attaching adds a
                            link rather than moving the one it had. */}
                        {alsoUsedBy > 0
                          ? `Also used by ${alsoUsedBy} other asset${alsoUsedBy === 1 ? "" : "s"}`
                          : (i.moduleLabel ?? "No module")}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={secondaryBtn}
                      disabled={pending || already}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await attachExistingMedia(i.id, initialAsset.id);
                          if (res.errors?.length) return setErrors(res.errors);
                          setErrors([]);
                          setAdding(null);
                        })
                      }
                    >
                      {already ? "Attached" : "Attach"}
                    </button>
                  </li>
                );
              });
            })()}
          </ul>
          <button
            type="button"
            className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
            disabled={pending}
            onClick={() => {
              setAdding(null);
              setErrors([]);
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-300 p-10 text-center dark:border-zinc-600">
          <p className="font-medium">Nothing in the library yet</p>
          <p className="mt-1 text-sm text-zinc-500">
            Upload images, video, documents or audio — tag them so they can be found again.
          </p>
        </div>
      ) : (
        <ul
          className={
            view === "list"
              ? "divide-y divide-zinc-300 rounded-lg border border-zinc-300 bg-white dark:divide-zinc-700 dark:border-zinc-700 dark:bg-zinc-950"
              : view === "small"
                ? "grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8"
                : "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
          }
        >
          {items.map((item) => (
            <MediaTile
              key={item.id}
              item={item}
              modules={modules}
              assets={assets}
              knownTags={knownTags}
              albums={albums}
              view={view}
            />
          ))}
        </ul>
      )}
    </>
  );
}
