// Read-only check that the deployed build serves PVD1's asset list against the new
// schema. Signs in as David with a forged session cookie, same as the guide captures.
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { encode } from "next-auth/jwt";
import { PrismaClient } from "@prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";

const HOST = process.argv[2] || "https://vr-module-tracker.vercel.app";
const OUT = process.argv[3] || ".";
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

const token = await encode({
  salt: "__Secure-authjs.session-token",
  secret: env.AUTH_SECRET,
  token: { sub: david.id, email: david.email, uid: david.id, driveGranted: true },
});

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage();
const host = new URL(HOST).hostname;
await page.setCookie({ name: "__Secure-authjs.session-token", value: token, domain: host, path: "/", httpOnly: true, secure: true });
await page.setViewport({ width: 1280, height: 1000, deviceScaleFactor: 1 });

const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const res = await page.goto(`${HOST}/modules/${mod.id}`, { waitUntil: "domcontentloaded", timeout: 120000 });
console.log("status:", res.status());
await new Promise((r) => setTimeout(r, 6000));

const state = await page.evaluate(() => {
  const txt = document.body.innerText;
  const sceneHeads = [...document.querySelectorAll("h3")].map((h) => h.textContent.trim()).filter((t) => /received/.test(t));
  return {
    signedIn: !/sign in/i.test(document.title) && !/Sign in with Google/i.test(txt),
    serverError: /Application error|500|Internal Server Error|sceneId/i.test(txt),
    assetCount: (txt.match(/(\d+) of (\d+) received/) || [])[0] ?? null,
    sceneHeads,
    inTwoScenes: (txt.match(/In 2 scenes/g) || []).length,
    title: document.title,
  };
});
console.log(JSON.stringify(state, null, 2));
if (errors.length) console.log("page errors:", errors.slice(0, 5));

await page.screenshot({ path: path.join(OUT, "prod-asset-list.png"), fullPage: false });
await browser.close();
