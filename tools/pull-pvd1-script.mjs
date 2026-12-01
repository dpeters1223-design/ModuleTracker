import { PrismaClient } from "@prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";
import fs from "node:fs";
import path from "node:path";

const REPO = "c:/Users/dpp49/ModuleTracker";
const OUT = process.argv[2] || ".";

const env = Object.fromEntries(
  fs
    .readFileSync(path.join(REPO, ".env.local"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^\s*[A-Z_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    })
);

const adapter = new PrismaNeon({ connectionString: env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

// Per machine notes: use David's account, NOT .env.local DRIVE_OWNER_EMAIL (stale, names Jay).
const owner = await prisma.user.findUnique({ where: { email: "dpp49@cornell.edu" } });
if (!owner) {
  console.log("NO_OWNER");
  process.exit(1);
}

let token = owner.googleAccessToken;
const fresh =
  token && owner.googleTokenExpiresAt && new Date(owner.googleTokenExpiresAt).getTime() > Date.now() + 60000;
if (!fresh) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.AUTH_GOOGLE_ID,
      client_secret: env.AUTH_GOOGLE_SECRET,
      grant_type: "refresh_token",
      refresh_token: owner.googleRefreshToken,
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    console.log("REFRESH_FAILED", JSON.stringify(json));
    process.exit(1);
  }
  token = json.access_token;
}

const mod = await prisma.module.findFirst({
  where: { number: "PVD1" },
  include: {
    scenes: { orderBy: { order: "asc" } },
    documentLinks: true,
    assets: { orderBy: { order: "asc" } },
  },
});

if (!mod) {
  console.log("NO_PVD1");
  process.exit(1);
}

console.log("MODULE", mod.id, mod.number, mod.title);
console.log("SCENES", mod.scenes.length);
console.log("ASSETS", mod.assets.length);
for (const d of mod.documentLinks) {
  console.log("DOC", d.type, "|", d.label, "|", d.url);
}

fs.writeFileSync(
  path.join(OUT, "pvd1-db.json"),
  JSON.stringify({ module: { ...mod, assets: mod.assets, scenes: mod.scenes } }, null, 2)
);

const idFrom = (url) => {
  const m = String(url || "").match(/[-\w]{25,}/);
  return m ? m[0] : null;
};

const scriptDocs = mod.documentLinks.filter((d) => d.type === "script" || d.type === "script_draft");
for (const d of scriptDocs) {
  const fileId = idFrom(d.url);
  if (!fileId) {
    console.log("NO_FILE_ID", d.label);
    continue;
  }
  const meta = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,mimeType,modifiedTime`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const metaJson = await meta.json().catch(() => ({}));
  console.log("META", d.type, meta.status, JSON.stringify(metaJson));
  if (meta.status !== 200) continue;

  const isDoc = metaJson.mimeType === "application/vnd.google-apps.document";
  const dl = isDoc
    ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=text/plain`
    : `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
  const body = await fetch(dl, { headers: { Authorization: `Bearer ${token}` } });
  console.log("BODY", body.status);
  if (body.status !== 200) continue;
  const text = await body.text();
  const safe = `${d.type}-${(metaJson.name || fileId).replace(/[^\w.-]+/g, "_")}.txt`;
  fs.writeFileSync(path.join(OUT, safe), text);
  console.log("WROTE", safe, text.length, "chars");
}

await prisma.$disconnect();
