// What can be attached to a task or an asset. Shared by the browser (which filters
// before uploading) and the server action (which re-checks after the upload).

/**
 * An explicit allowlist, not "anything that isn't dangerous". The file is served back
 * from our own domain, so a type the browser will run — SVG and HTML both carry
 * scripts — must never be on it.
 */
const IMAGE_MIME = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"];

const FILE_MIME = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/csv",
  "application/zip",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/mp4",
  "video/mp4",
  "video/quicktime",
  "video/webm",
];

const ALLOWED = new Set([...IMAGE_MIME, ...FILE_MIME]);

export const isImageMime = (mime: string) => IMAGE_MIME.includes(mime);
export const isAllowedMime = (mime: string) => ALLOWED.has(mime);

/** For the file input's accept attribute. */
export const ACCEPT_ATTR = [...ALLOWED].join(",");

/**
 * A brief's files take ANY type, so there is one place to put a .blend, a render, a
 * spec sheet or a zip, rather than two controls split by format.
 *
 * That is safe only because of how they are stored and served: the type is forced to
 * octet-stream, so serveDriveFile sends them with Content-Disposition: attachment plus
 * nosniff and a sandbox CSP. An .html or .svg therefore downloads and can never render
 * or run from our domain — which is the risk the allowlist above exists to prevent.
 *
 * The exception is the vetted image list, stored with its real type so a render still
 * shows as a thumbnail. Note SVG is deliberately absent from IMAGE_MIME.
 */
export const SOURCE_MIME = "application/octet-stream";

/** The extension, lowercased and without the dot, or "" if the name has none. */
export const fileExtension = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");

/**
 * What to store a brief's file as: its real type when it is an image we already serve
 * inline anywhere else, otherwise octet-stream so it can only be downloaded.
 */
export const storedSourceMime = (mime: string) => (isImageMime(mime) ? mime : SOURCE_MIME);

/**
 * A single PUT with no resume, going through one Drive account, so a huge file is a
 * bad bet. Big enough for a module's video, small enough to fail fast and clearly.
 */
export const MAX_UPLOAD_BYTES = 300_000_000;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/**
 * The library lets a file be retitled freely, and that title (not the original
 * filename) is what gets downloaded — so without this, a renamed title loses its
 * extension and the OS has no idea what kind of file it just saved.
 */
const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/zip": "zip",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

/** The extension a download needs to be recognized as this type, if any. */
export function extensionForMime(mime: string): string | null {
  return EXT_BY_MIME[mime] ?? null;
}

/** A short word for the kind of file, for the icon-less file rows. */
export function fileKind(mime: string): string {
  if (isImageMime(mime)) return "Image";
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("video/")) return "Video";
  if (mime.startsWith("audio/")) return "Audio";
  if (mime.includes("word")) return "Word";
  if (mime.includes("spreadsheet") || mime.includes("excel") || mime === "text/csv") return "Sheet";
  if (mime.includes("presentation") || mime.includes("powerpoint")) return "Slides";
  if (mime === "application/zip") return "Zip";
  if (mime.startsWith("text/")) return "Text";
  return "File";
}
