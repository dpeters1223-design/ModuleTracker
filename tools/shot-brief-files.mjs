// Uploads a fake .blend and a real PNG to an asset's brief through the UI, screenshots
// the result, then deletes both rows and their Drive files so nothing is left behind.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { encode } from "next-auth/jwt";
import { PrismaClient } from "@prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";

const OUT = process.argv[2] || ".";
fs.mkdirSync(OUT, { recursive: true });

const env = Object.fromEntries(
  fs
    .readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^\s*[A-Z_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    })
);

const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString: env.DATABASE_URL }) });
const david = await prisma.user.findUnique({ where: { email: "dpp49@cornell.edu" } });
const mod = await prisma.module.findFirst({ where: { number: "PVD1" }, select: { id: true } });

// Two throwaway files in the scratch dir: a .blend (binary, must download) and a PNG
// (vetted image, must thumbnail).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brieffiles-"));
const blendPath = path.join(tmp, "magnetron-source-test.blend");
fs.writeFileSync(blendPath, Buffer.concat([Buffer.from("BLENDER-v300"), Buffer.alloc(2048, 7)]));
const pngPath = path.join(tmp, "magnetron-render-test.png");
fs.writeFileSync(
  pngPath,
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHUlEQVR42mNkYPhfz0AEYBxVSF+Fo4qGFQ0rAgCuNwQBtZ3NwwAAAABJRU5ErkJggg==",
    "base64"
  )
);

const token = await encode({
  salt: "authjs.session-token",
  secret: env.AUTH_SECRET,
  token: { sub: david.id, email: david.email, uid: david.id, driveGranted: true },
});

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage();
await page.setCookie({ name: "authjs.session-token", value: token, domain: "localhost", path: "/", httpOnly: true });
await page.setViewport({ width: 1280, height: 1000, deviceScaleFactor: 1 });
await page.evaluateOnNewDocument(() => {
  const s = document.createElement("style");
  s.textContent = "nextjs-portal,[data-nextjs-toast]{display:none!important}*,*::before,*::after{transition:none!important;animation:none!important}";
  document.addEventListener("DOMContentLoaded", () => document.head.appendChild(s));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));

await page.goto(`http://localhost:3000/modules/${mod.id}`, { waitUntil: "networkidle0", timeout: 120000 });
await sleep(1200);
const opened = await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => /magnetron sputter source/.test(x.textContent || ""));
  if (!b) return null;
  b.click();
  return b.textContent.trim();
});
console.log("opened:", opened);
await sleep(900);

const input = await page.$('[role="dialog"] input[type="file"]');
console.log("file input accept attr:", await page.evaluate((el) => el.getAttribute("accept"), input));
await input.uploadFile(blendPath, pngPath);

const LABELS = ["magnetron-source-test.blend", "magnetron-render-test.png"];

// Wait on the DATABASE, not the panel: the panel's busy line reads "Uploading <name>…",
// which would match the filename before the upload has actually finished.
let rows = [];
for (let i = 0; i < 90; i++) {
  await sleep(1000);
  rows = await prisma.assetReference.findMany({
    where: { label: { in: LABELS } },
    select: { id: true, label: true, mimeType: true, driveFileId: true },
  });
  if (rows.length === 2) break;
}
console.log("stored rows:", JSON.stringify(rows, null, 2));

// Then wait for both to actually render as rows in the panel.
let seen = null;
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  seen = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return null;
    const links = [...d.querySelectorAll('a[href^="/api/asset-files/"]')].map((a) => a.textContent.trim());
    return { fileLinks: links, thumbs: d.querySelectorAll('img[src^="/api/asset-files/"]').length };
  });
  if (seen?.fileLinks?.length === 2) break;
}
console.log("panel shows:", JSON.stringify(seen));

// Check how each one comes back over HTTP.
for (const r of rows) {
  const res = await page.evaluate(async (id) => {
    const r = await fetch(`/api/asset-files/${id}`);
    return { status: r.status, type: r.headers.get("content-type"), disp: r.headers.get("content-disposition") };
  }, r.id);
  console.log(`served ${r.label}:`, JSON.stringify(res));
}

await page.screenshot({ path: path.join(OUT, "04-brief-files.png") });

// Clean up the Drive files as whoever the app uploads as (DRIVE_OWNER_EMAIL), not as
// David — drive.file scope only lets an account touch what it created itself.
const ownerEmail = (env.DRIVE_OWNER_EMAIL ?? "").trim().toLowerCase();
const owner = ownerEmail ? await prisma.user.findUnique({ where: { email: ownerEmail } }) : null;
let ownerToken = null;
if (owner?.googleRefreshToken) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.AUTH_GOOGLE_ID,
      client_secret: env.AUTH_GOOGLE_SECRET,
      grant_type: "refresh_token",
      refresh_token: owner.googleRefreshToken,
    }),
  });
  if (res.ok) ownerToken = (await res.json()).access_token;
}
console.log(`drive owner: ${ownerEmail || "(unset)"} token: ${ownerToken ? "ok" : "none"}`);
for (const r of rows) {
  if (!r.driveFileId || !ownerToken) continue;
  const del = await fetch(`https://www.googleapis.com/drive/v3/files/${r.driveFileId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  console.log(`drive delete ${r.label}: ${del.status}`);
}
const gone = await prisma.assetReference.deleteMany({ where: { label: { in: LABELS } } });
console.log("cleaned up rows:", gone.count, "| remaining:", await prisma.assetReference.count());

fs.rmSync(tmp, { recursive: true, force: true });
await prisma.$disconnect();
await browser.close();
