// Functional check of the brief's write path: adds a reference link through the real UI,
// screenshots it, then removes it again so nothing is left behind.
import fs from "node:fs";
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
const before = await prisma.assetReference.count();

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
await sleep(800);

// Type a reference link into the panel and submit it.
const urlBox = await page.$('[role="dialog"] input[type="url"]');
await urlBox.type("https://docs.blender.org/manual/en/latest/physics/particles/index.html");
const labelBox = await page.$('[role="dialog"] input:not([type="url"]):not([type="checkbox"])');
await labelBox.type("Blender particles manual");
await page.evaluate(() => {
  const b = [...document.querySelectorAll('[role="dialog"] button')].find((x) => x.textContent.trim() === "Add link");
  b.click();
});

// Poll: how long until the new link actually shows in the open panel?
const t0 = Date.now();
let appearedAfter = null;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const seen = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    return d ? /Blender particles manual/.test(d.textContent || "") : false;
  });
  if (seen) {
    appearedAfter = Date.now() - t0;
    break;
  }
}
console.log(appearedAfter === null ? "link NEVER appeared in the panel (20s)" : `link appeared after ${appearedAfter}ms`);

const after = await prisma.assetReference.count();
console.log(`asset_references rows: ${before} -> ${after}`);
await page.screenshot({ path: path.join(OUT, "03-brief-with-link.png") });

const shown = await page.evaluate(() => {
  const d = document.querySelector('[role="dialog"]');
  const a = [...d.querySelectorAll("a")].find((x) => /Blender particles/.test(x.textContent || ""));
  return a ? { text: a.textContent.trim(), href: a.getAttribute("href") } : null;
});
console.log("link rendered in panel:", JSON.stringify(shown));

// Put it back the way it was.
const removed = await prisma.assetReference.deleteMany({ where: { label: "Blender particles manual" } });
console.log("cleaned up:", removed.count, "row(s); now", await prisma.assetReference.count());

await prisma.$disconnect();
await browser.close();
