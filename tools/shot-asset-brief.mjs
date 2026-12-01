// Screenshots the real PVD1 asset list and an open Asset Brief panel, signed in as David.
// Read-only against the app. Run with the dev server up:
//   node tools/shot-asset-brief.mjs <outDir>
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
await prisma.$disconnect();
if (!david || !mod) throw new Error("No David user or PVD1 module");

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
page.on("console", (m) => {
  if (m.type() === "error") console.log("CONSOLE:", m.text().slice(0, 300));
});

const url = `http://localhost:3000/modules/${mod.id}`;
const res = await page.goto(url, { waitUntil: "networkidle0", timeout: 120000 });
console.log("status", res.status());
await sleep(1200);

// Jump to the assets section, whatever heading it sits under.
const jumped = await page.evaluate(() => {
  const h = [...document.querySelectorAll("h2,h3")].find((e) => /asset/i.test(e.textContent || ""));
  if (!h) return null;
  h.scrollIntoView({ block: "start" });
  return h.textContent.trim();
});
console.log("assets heading:", jumped);
await sleep(600);
await page.screenshot({ path: path.join(OUT, "01-asset-list.png") });

// Count what the list shows, then open one brief.
const info = await page.evaluate(() => {
  const headings = [...document.querySelectorAll("h3")].map((h) => h.textContent.trim()).filter((t) => /scene|not tied/i.test(t));
  const names = [...document.querySelectorAll("button")]
    .filter((b) => /No brief/i.test(b.textContent || ""))
    .map((b) => b.textContent.replace(/No brief/i, "").trim());
  return { headings, briefButtons: names.length, firstFew: names.slice(0, 4) };
});
console.log(JSON.stringify(info, null, 2));

const opened = await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => /Dep\/Etch Bay, in front of AJA1/.test(x.textContent || ""));
  if (!b) return null;
  b.click();
  return b.textContent.trim();
});
console.log("opened brief for:", opened);
await sleep(900);
await page.screenshot({ path: path.join(OUT, "02-brief-panel.png") });

const panel = await page.evaluate(() => {
  const d = document.querySelector('[role="dialog"]');
  if (!d) return null;
  return {
    label: d.getAttribute("aria-label"),
    sections: [...d.querySelectorAll("h3")].map((h) => h.textContent.trim()),
    scenes: [...d.querySelectorAll("li")].map((l) => l.textContent.trim()).slice(0, 8),
    text: (d.textContent || "").slice(0, 400),
  };
});
console.log(JSON.stringify(panel, null, 2));

await browser.close();
console.log("shots written to", OUT);
