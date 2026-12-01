"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ASSET_TYPE_LABELS } from "@/lib/assets";
import { fileKind, isImageMime, formatBytes, MAX_UPLOAD_BYTES } from "@/lib/attachments";
import { uploadToDrive } from "@/components/feature-request-attachments";
import { saveAssetBrief } from "@/app/modules/[id]/asset-actions";
import {
  addReferenceLink,
  prepareSourceUpload,
  registerSourceFile,
  removeReference,
  setCurrentSource,
} from "@/app/modules/[id]/reference-actions";

export type BriefReference = {
  id: string;
  kind: "reference" | "source";
  label: string | null;
  url: string | null;
  driveFileId: string | null;
  mimeType: string | null;
  isCurrent: boolean;
};

export type BriefMedia = { id: string; name: string; mimeType: string | null; hasFile: boolean; url: string | null };

export type BriefAsset = {
  id: string;
  name: string;
  type: string;
  owner: string;
  status: string;
  notes: string;
  brief: string;
  briefUpdatedAt: string | null;
  briefUpdatedBy: string | null;
  /** Scenes this asset appears in, in scene order. */
  scenes: { id: string; label: string; note: string | null }[];
  references: BriefReference[];
  media: BriefMedia[];
};

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 " +
  "focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200 " +
  "dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-800";
const btn = "rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const primaryBtn = `${btn} bg-brand text-white hover:bg-brand-hover dark:bg-gold dark:text-brand dark:hover:bg-gold-dark`;
const secondaryBtn = `${btn} border border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800`;
const linkBtn = "text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100";

function SectionHeading({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <h3 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
      {children}
      {hint && <span className="ml-2 font-normal normal-case tracking-normal text-zinc-400">{hint}</span>}
    </h3>
  );
}

/** The brief body: what the asset is, written by whoever knows the subject. */
function BriefEditor({ moduleId, asset }: { moduleId: string; asset: BriefAsset }) {
  const [text, setText] = useState(asset.brief);
  const [editing, setEditing] = useState(!asset.brief);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  if (!editing) {
    return (
      <div className="space-y-2">
        <p className="whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">{text}</p>
        <div className="flex items-center gap-3">
          <button type="button" className={linkBtn} onClick={() => setEditing(true)}>
            Edit brief
          </button>
          {asset.briefUpdatedBy && (
            <span className="text-xs text-zinc-400">
              Last written by {asset.briefUpdatedBy}
              {asset.briefUpdatedAt ? ` · ${asset.briefUpdatedAt}` : ""}
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <textarea
        className={`${inputCls} min-h-40`}
        placeholder={
          "What is this asset, and what does whoever builds it need to know?\n\n" +
          "• What it shows and why the learner is looking at it\n" +
          "• Dimensions, labels, colours, anything that must be accurate\n" +
          "• What it must NOT imply"
        }
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoFocus
      />
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryBtn}
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const res = await saveAssetBrief(moduleId, asset.id, text);
              if (res.errors?.length) setError(res.errors[0]);
              else {
                setError("");
                setEditing(Boolean(!text.trim()));
              }
            })
          }
        >
          {pending ? "Saving…" : "Save brief"}
        </button>
        {asset.brief && (
          <button
            type="button"
            className={secondaryBtn}
            disabled={pending}
            onClick={() => {
              setText(asset.brief);
              setEditing(false);
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/** Reference links: pages, papers, a file that lives somewhere else. */
function ReferenceLinks({ moduleId, asset }: { moduleId: string; asset: BriefAsset }) {
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const links = asset.references.filter((r) => !r.driveFileId);
  // A saved link takes a few seconds to come back down from the server, so the row it
  // will become is shown straight away. Cleared once the real one arrives.
  const [saving, setSaving] = useState<{ url: string; text: string } | null>(null);
  const arrived = saving ? links.some((r) => r.url === saving.url) : false;

  return (
    <div className="space-y-2">
      <SectionHeading hint="what it should look like">References</SectionHeading>
      {links.length > 0 && (
        <ul className="space-y-1">
          {links.map((r) => (
            <li key={r.id} className="flex items-start gap-2 text-sm">
              <span aria-hidden className="text-zinc-400">
                ↗
              </span>
              <a
                href={r.url ?? "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1 break-words underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                {r.label || r.url}
              </a>
              <button
                type="button"
                className={linkBtn}
                disabled={pending}
                onClick={() => startTransition(async () => void (await removeReference(moduleId, r.id)))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {saving && !arrived && (
        <p className="flex items-center gap-2 text-sm text-zinc-500">
          <span aria-hidden>↗</span>
          <span className="truncate">{saving.text}</span>
          <span className="shrink-0 text-xs">saving…</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          className={`${inputCls} min-w-48 flex-1`}
          type="url"
          placeholder="https://… a reference page, image or video"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <input
          className={`${inputCls} min-w-36 flex-1`}
          placeholder="What it shows (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button
          type="button"
          className={secondaryBtn}
          disabled={pending || !url.trim()}
          onClick={() =>
            startTransition(async () => {
              const submitted = url.trim();
              const res = await addReferenceLink(moduleId, asset.id, { url: submitted, label, kind: "reference" });
              if (res.error) setError(res.error);
              else {
                setError("");
                setSaving({ url: submitted, text: label.trim() || submitted });
                setUrl("");
                setLabel("");
              }
            })
          }
        >
          {pending ? "Adding…" : "Add link"}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/** Source files: the work itself — a .blend, an .fbx, a script. */
function SourceFiles({ moduleId, asset }: { moduleId: string; asset: BriefAsset }) {
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const files = asset.references.filter((r) => r.driveFileId);

  async function upload(picked: File[]) {
    const ok = picked;
    const tooBig = ok.find((f) => f.size > MAX_UPLOAD_BYTES);
    if (tooBig) {
      setError(`${tooBig.name} is ${formatBytes(tooBig.size)} — the limit is ${formatBytes(MAX_UPLOAD_BYTES)}.`);
      return;
    }
    if (!ok.length) return;
    setBusy(true);
    setError("");
    try {
      const prep = await prepareSourceUpload(moduleId, asset.id);
      if (prep.error || !prep.accessToken) throw new Error(prep.error ?? "Couldn't start the upload.");
      for (const file of ok) {
        setStatus(`Uploading ${file.name}…`);
        const fileId = await uploadToDrive(
          file,
          { accessToken: prep.accessToken, folderId: prep.folderId },
          (fraction) => setStatus(`Uploading ${file.name}… ${Math.round(fraction * 100)}%`)
        );
        const res = await registerSourceFile(moduleId, asset.id, fileId);
        if (res.error) throw new Error(res.error);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  return (
    <div className="space-y-2">
      <SectionHeading hint="the work itself, renders, anything">Files</SectionHeading>
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
              {isImageMime(r.mimeType ?? "") ? (
                // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route
                <img
                  src={`/api/asset-files/${r.id}`}
                  alt={r.label ?? "Attached image"}
                  loading="lazy"
                  className="h-10 w-10 shrink-0 rounded border border-zinc-300 object-cover dark:border-zinc-600"
                />
              ) : (
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-zinc-600 uppercase dark:bg-zinc-800 dark:text-zinc-300">
                  {r.label?.split(".").pop() ?? "file"}
                </span>
              )}
              <a
                href={`/api/asset-files/${r.id}`}
                className="min-w-0 flex-1 break-words underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                {r.label ?? "File"}
              </a>
              {/* Only a working file has a "which one do I open" question; a render doesn't. */}
              {r.isCurrent ? (
                <span className="text-xs font-medium text-green-800 dark:text-green-400">✓ Current</span>
              ) : (
                !isImageMime(r.mimeType ?? "") && (
                  <button
                    type="button"
                    className={linkBtn}
                    disabled={pending}
                    title="Mark this as the file whoever builds this asset should open"
                    onClick={() => startTransition(async () => void (await setCurrentSource(moduleId, asset.id, r.id)))}
                  >
                    Make current
                  </button>
                )
              )}
              <button
                type="button"
                className={linkBtn}
                disabled={pending}
                onClick={() => startTransition(async () => void (await removeReference(moduleId, r.id)))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={secondaryBtn} disabled={busy} onClick={() => fileInput.current?.click()}>
          Add a file…
        </button>
        <span className="text-xs text-zinc-500">
          {busy ? status : "Any type — a .blend, an image, a PDF, a zip. Images show; everything else downloads."}
        </span>
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            e.target.value = "";
            if (picked.length) void upload(picked);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Everything the person building one asset needs, opened from its name in the asset
 * list. A drawer rather than a page so the list stays in view behind it.
 */
export function AssetBriefPanel({
  moduleId,
  asset,
  onClose,
}: {
  moduleId: string;
  asset: BriefAsset;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button type="button" aria-label="Close the brief" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-label={`Brief for ${asset.name}`}
        className="relative flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-zinc-300 bg-white outline-none dark:border-zinc-700 dark:bg-zinc-950"
      >
        <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-zinc-200 bg-white/95 px-5 py-4 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
          <div className="min-w-0 flex-1">
            <p className="text-xs tracking-wide text-zinc-500 uppercase">Asset brief</p>
            <h2 className="text-lg font-semibold break-words">{asset.name}</h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              {[ASSET_TYPE_LABELS[asset.type as keyof typeof ASSET_TYPE_LABELS], asset.owner || "No owner yet"]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <button type="button" className={secondaryBtn} onClick={onClose}>
            Close
          </button>
        </div>

        <div className="space-y-6 px-5 py-5">
          <BriefEditor moduleId={moduleId} asset={asset} />

          {asset.scenes.length > 0 && (
            <div className="space-y-2">
              <SectionHeading hint={asset.scenes.length > 1 ? "it appears in all of these" : undefined}>
                Scenes
              </SectionHeading>
              <ul className="space-y-1 text-sm">
                {asset.scenes.map((s) => (
                  <li key={s.id}>
                    {s.label}
                    {s.note && <span className="text-zinc-500"> — {s.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <ReferenceLinks moduleId={moduleId} asset={asset} />
          <SourceFiles moduleId={moduleId} asset={asset} />

          <div className="space-y-2">
            <SectionHeading hint="filed under this asset in the library">Media</SectionHeading>
            {asset.media.length === 0 ? (
              <p className="text-sm text-zinc-500">
                Nothing yet.{" "}
                <Link href={`/media?asset=${asset.id}`} className="underline underline-offset-2">
                  Add it in the media library
                </Link>
                .
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {asset.media.map((m) => {
                  const href = m.url ?? `/api/media/${m.id}`;
                  const image = m.hasFile && isImageMime(m.mimeType ?? "");
                  return (
                    <li key={m.id}>
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={m.name}
                        className="block overflow-hidden rounded-md border border-teal/50 dark:border-teal/40"
                      >
                        {image ? (
                          // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route
                          <img src={`/api/media/${m.id}?thumb=1`} alt={m.name} loading="lazy" className="h-20 w-20 object-cover" />
                        ) : (
                          <span className="flex h-20 w-20 items-center justify-center bg-teal-light text-[10px] font-semibold tracking-wide text-brand uppercase dark:bg-teal/20 dark:text-teal-light">
                            {m.url ? "Link" : fileKind(m.mimeType ?? "")}
                          </span>
                        )}
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {asset.notes && (
            <div className="space-y-2">
              <SectionHeading hint="production aside">Notes</SectionHeading>
              <p className="whitespace-pre-wrap text-sm text-zinc-600 dark:text-zinc-400">{asset.notes}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
