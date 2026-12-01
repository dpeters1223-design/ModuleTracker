// Builds PVD1's asset list from the official script (the "Clean" rewrite below the
// divider in the Nov 4 doc). Idempotent: every row carries a sourceKey, so re-running
// adds only what is missing and never duplicates.
//
//   node tools/seed-pvd1-assets.mjs           # dry run — prints what it would do
//   node tools/seed-pvd1-assets.mjs --apply   # writes
import { PrismaClient } from "@prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";
import fs from "node:fs";

const APPLY = process.argv.includes("--apply");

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

// scenes: the scene ORDER numbers an asset appears in.
// adopt:  the exact name of a row already in PVD1 that this entry takes over, instead
//         of creating a near-duplicate beside it. The row keeps its id and history.
const ASSETS = [
  // ---- Background plates. These are shared: one capture serves several scenes, which
  // is the whole reason an asset is no longer tied to a single scene.
  {
    key: "plate-gowning-video",
    name: "360 video plate — gowning room (intro)",
    type: "video2d",
    scenes: [1],
    brief:
      "The 360 video background for the opening scene. Tom pieces to camera holding a silicon wafer as a prop.\n\n" +
      "From the script: Location is the gowning room or a central lab location, interactivity level 1, speaker Tom Pennell. Runtime about 39 seconds.\n\n" +
      "Needs: a clean 360 plate with room for the PVD/Evaporation/Sputtering text pop-up, and a door hotspot through to Scene 2.",
  },
  {
    key: "plate-depetch-video",
    name: "360 video plate — Dep/Etch Bay, in front of AJA1",
    type: "video2d",
    scenes: [2, 4],
    brief:
      "The 360 video background in front of AJA Sputter Deposition 1, used by both Scene 2 (Sputter Basics) and Scene 4 (Practical Sputtering).\n\n" +
      "One capture serves both scenes — shoot it once with enough clean framing that pop-ups and quiz breaks can sit over it in either.\n\n" +
      "From the script: Dep/Etch Bay in front of AJA1, speaker Tom Pennell, interactivity level 2 in Scene 2.",
  },
  {
    key: "plate-depetch-still",
    name: "360 still plate — Dep/Etch Bay, in front of AJA1 (click-through)",
    type: "image2d",
    scenes: [3, 5],
    brief:
      "The 360 STILL of the tool that Scenes 3 and 5 hang their hotspots on. The script flags this deliberately: " +
      '"It could definitely save on file size if we do a 360 still and have them click around."\n\n' +
      "Must be high enough resolution to zoom into individual controllers and read their labels, because Scene 3 " +
      "puts 17 separate hotspots on the tool and its rack.",
  },
  {
    key: "plate-gowning-still",
    name: "360 still plate — gowning room (wrap up)",
    type: "image2d",
    scenes: [6],
    brief: "The 360 photo background for the wrap-up scene. Standard module close with a review of the learning objectives.",
  },

  // ---- Scene 1
  {
    key: "s1-pvd-family-popup",
    name: "Text pop-up graphic — PVD: Evaporation / Sputtering",
    type: "image2d",
    scenes: [1],
    brief:
      "A simple family tree or three-term graphic: Physical Vapor Deposition, splitting into Evaporation and Sputtering, " +
      "with SPUTTERING highlighted as the branch this module follows.\n\n" +
      "Script direction: \"Text pop-up: Physical Vapor Deposition: Evaporation: Sputtering (highlight sputtering)\".",
  },
  {
    key: "s1-wafer-prop",
    name: "Silicon wafer (physical prop for Tom)",
    type: "other",
    scenes: [1],
    brief:
      "Not a digital asset — a real silicon wafer for Tom to hold on camera in the intro. Listed so it is not forgotten on shoot day.\n\n" +
      'Script: "Tom might hold a silicon wafer as a prop."',
  },

  // ---- Scene 2
  {
    key: "s2-billiards-animation",
    name: "2D animation — argon ions striking the target, atoms travelling to the wafer",
    type: "video2d",
    scenes: [2],
    brief:
      "The core mechanism animation for this module: energetic argon ions hitting the high-purity target, knocking atoms " +
      "off the surface, and those atoms travelling to and landing on the wafer.\n\n" +
      "The script frames it as billiards: the argon ion is the cue ball; it strikes another ball, does not stick, and " +
      "transfers momentum. If that reads well visually, lean into it.\n\n" +
      "Script cue: \"[Interaction: 2D video pop-up of argon ions striking the target and sputtered atoms traveling to the wafer]\" at about 1:17.",
  },
  {
    key: "s2-parameters-popup",
    name: "Text pop-up — the key process parameters",
    type: "image2d",
    scenes: [2],
    brief:
      "A list pop-up of the knobs this tool offers: Gas flow, Pressure, Power, Temperature, and Advanced techniques " +
      "(reactive sputtering and bias).\n\n" +
      "Script asks for each item to be able to highlight as Tom names it, so build it as five separately addressable " +
      "rows rather than one flat image.\n\n" +
      "These same five terms are the spine of Scene 4, so keep the wording identical in both.",
  },
  {
    key: "s2-target-types",
    name: "2D image — target types (large vs. small, 3\", bonded 3\")",
    type: "image2d",
    scenes: [2],
    adopt: 'Target types (large vs. small, 3", bonded 3")',
    brief:
      "Photo or render comparing target sizes and formats: a large target against a small one, a plain 3-inch target, " +
      "and a 3-inch target bonded to a copper backing plate.\n\n" +
      "The bonding is the teaching point — the script explains targets are bonded to copper to prevent thermal damage " +
      "and cracking during deposition, so the backing plate needs to be visible, not implied.\n\n" +
      "This tool uses three-inch targets, so the 3-inch ones should read as the default.",
  },
  {
    key: "s2-mean-free-path",
    name: "2D animation — mean free path (REUSE from the etching module)",
    type: "video2d",
    scenes: [2],
    adopt:
      "Animation of mean free path (from etching module), animation of energetic ions hitting surface of target and travelling to the wafer surface.",
    brief:
      "Already exists. The script explicitly reuses the mean free path animation from the plasma etching module rather " +
      "than commissioning a new one: \"You'll remember from the plasma etching module…\"\n\n" +
      "Action is to locate the file from that module and confirm it still matches this narration, not to build it. " +
      "If it needs re-cutting for this context, that is a much smaller job than a new animation.\n\n" +
      "Note: this row previously covered two animations at once. The energetic-ions/billiards animation is a separate " +
      "build and is now listed on its own.",
  },
  {
    key: "s2-throttle-loop",
    name: "Diagram — throttle valve feedback loop",
    type: "image2d",
    scenes: [2],
    brief:
      "A simple loop diagram: Pump → pressure gauge → controller → throttle valve, and back round.\n\n" +
      "Script cue: \"[Interaction: text pop-up or simple diagram of the loop: Pump -> gauge → controller → throttle valve]\".\n\n" +
      "The point being made is that the valve adjusts its position in real time to hold the pressure at a setpoint. " +
      "The learner meets the physical throttle valve controller as a hotspot in Scene 3, so the diagram and that " +
      "hotspot should be recognisably the same component.",
  },
  {
    key: "s2-magnetron-animation",
    name: "2D animation — magnetron sputter source (Blender?)",
    type: "video2d",
    scenes: [2],
    brief:
      "How a magnetron source works: a negative voltage on the target, an array of strong magnets behind it trapping " +
      "free electrons in a spiral path near the target surface, those electrons ionising the argon, and the positive " +
      "argon ions accelerating into the target. Atoms then eject in all directions, coating the wafer AND the chamber interior.\n\n" +
      "The script flags the format as an open question: \"(graphic/gif required - blender animation?)\". Worth deciding " +
      "early, because the magnetic field lines and the spiral electron path are the hard part to draw convincingly.\n\n" +
      "This tool has five of these sources, so the chamber-level view should not imply a single gun.",
  },
  {
    key: "s2-dc-vs-rf",
    name: "Text pop-up — DC vs RF power supplies",
    type: "image2d",
    scenes: [2],
    brief:
      "A side-by-side comparison of the two sputtering power supplies: what each can deposit, relative cost, and " +
      "relative deposition rate.\n\n" +
      "DC: connects to four of the guns through a software-controlled switch; deposits conductive materials (metals and " +
      "their reactive compounds); cheaper and faster.\n" +
      "RF: deposits a wide range including insulators such as aluminium oxide and silicon oxide, as well as metals; " +
      "costs more, lower rate, and adds process time because power must be ramped up and down to protect the target.\n\n" +
      "The question the pop-up has to answer is the one the narration asks: so why not use RF for everything?",
  },

  // ---- Scene 3
  {
    key: "s3-hotspots-chamber",
    name: "Hotspot set A — main chamber and transfer (6+ labelled parts)",
    type: "image2d",
    scenes: [3],
    brief:
      "The first ring of click-through hotspots on the 360 still, each with its own text pop-up. From the script:\n\n" +
      "1. Main Chamber — high vacuum, 5 sputter sources, substrate heating, substrate bias\n" +
      "2. Loadlock — vented and pumped quickly while the main chamber holds vacuum\n" +
      "3. Manual Gate Valve — opened once the loadlock reaches about 5x10⁻⁵ Torr\n" +
      "4. Wafer transfer arm — linear arm delivering wafer and carrier into the chamber\n" +
      "5. Computer Control — regulates gas flow, pressure, power and temperature\n" +
      "6. Transfer Hardware — carrier engagement, substrate rotation, and the RF bias path\n\n" +
      "Two items are still open questions in the script and need Tom: \"Add chamber view port…\" and \"Show back of chamber?\"",
  },
  {
    key: "s3-hotspots-rack",
    name: "Hotspot set B — controllers and power supplies (11 labelled parts)",
    type: "image2d",
    scenes: [3],
    brief:
      "The second ring of hotspots. The script says the first set disappears and these replace them, so this is a " +
      "separate image/state, not more pins on the same one.\n\n" +
      "Loadlock Vent Switch · Temperature Controller (to 800 °C, also manual chamber bake-out) · Throttle Valve " +
      "Controller · Quartz Crystal Monitor (QCM) · Main Chamber Ion Gauge · Substrate rotation controller · Cryogenic " +
      "Pump Temperature Monitor (10–20 K) · Loadlock Turbo Controller · RF Bias Power Supply and Matching Network · " +
      "RF Deposition Power Supply and Matching Network · DC Power Supply.\n\n" +
      "Each needs to be individually readable when zoomed, and each carries its own explanation from the script.",
  },
  {
    key: "s3-chamber-interior",
    name: "2D video — inside the chamber",
    type: "video2d",
    scenes: [3],
    brief:
      "Interior of the deposition chamber, shown after the two hotspot rings.\n\n" +
      "The script leaves this one open: \"Next show the inside of the chamber. 2D video assets to come\". So the content " +
      "is not specified yet — needs Tom to say what the shot should show (the five guns? the carrier? the shutter?) " +
      "before anyone builds or films it.",
  },

  // ---- Scene 4
  {
    key: "s4-rate-vs-pressure",
    name: "Chart — deposition rate vs. argon pressure (Al vs. Pt)",
    type: "image2d",
    scenes: [4],
    adopt: "2D image for scene 4",
    brief:
      "The data chart behind the module's best bit of physics. Raising argon pressure from 3 to 20 millitorr LOWERS the " +
      "aluminium deposition rate but RAISES the platinum rate.\n\n" +
      "The explanation the chart has to support: argon has an atomic mass of about 40, aluminium about 27, platinum " +
      "about 195. Light aluminium gets knocked off course by collisions with argon; heavy platinum has the inertia to " +
      "push argon aside and reach the wafer.\n\n" +
      "Both curves on one set of axes so the crossing behaviour is the thing you see first. Source data needed from Tom.",
  },
  {
    key: "s4-stoney-equation",
    name: "Graphic — Stoney equation for thin-film stress",
    type: "image2d",
    scenes: [4],
    brief:
      "The Stoney equation, with the film thickness term \"h\" emphasised because it is squared — the narration's point " +
      "is that added thickness increases film stress exponentially.\n\n" +
      "HOLD before building. The script carries an unresolved note on exactly this: \"[Check with Tom: in the Stoney " +
      "equation the squared thickness is the substrate's, and stress is divided by film thickness, so these two " +
      "sentences may need revising.]\" Tom is double-checking with other SMEs.\n\n" +
      "Do not typeset this until the narration is settled, or it will be built twice.",
  },
  {
    key: "s4-stress-vs-pressure",
    name: "Chart — film stress vs. chamber pressure",
    type: "image2d",
    scenes: [4],
    brief:
      "Film stress against chamber pressure, showing aluminium and titanium both staying close to neutral stress as " +
      "pressure rises.\n\n" +
      "The script notes \"Add more examples here\", so the material list is not final — check with Tom whether other " +
      "films should appear before this is drawn.",
  },
  {
    key: "s4-sputter-up-down",
    name: "Diagram — sputter-up vs. sputter-down configuration",
    type: "image2d",
    scenes: [4],
    brief:
      "Side-by-side cross sections. Sputter-up (this tool): targets at the bottom, sample facing down toward them. " +
      "Sputter-down: target above the wafer.\n\n" +
      "The teaching point is the failure mode — in a sputter-down tool, stress in the film building up inside the " +
      "chamber can cause flakes to fall onto the wafer and create defects. The diagram should make the falling-flake " +
      "risk legible, since that is why this tool is configured the way it is.",
  },
  {
    key: "s4-sem-conformal",
    name: "SEM image — sputtered film on photoresist (conformality)",
    type: "image2d",
    scenes: [4],
    owner: "Chris Martin",
    brief:
      "An SEM of a sputtered film over photoresist, where the film visibly covers BOTH horizontal and vertical surfaces.\n\n" +
      "That conformality is the point: it helps for filling holes and hurts for lift-off, and it is also why the view " +
      "ports get closed during deposition.\n\n" +
      "The script marks this as an existing asset to obtain rather than create (margin note: \"pop up image asset\"). " +
      "Likely from Chris Martin along with the bias comparison.",
  },
  {
    key: "s4-sem-bias",
    name: "SEM images — standard vs. bias-deposited aluminium",
    type: "image2d",
    scenes: [4],
    owner: "Chris Martin",
    brief:
      "A pair of SEMs comparing a standard aluminium deposition with a bias deposition of the same material. The grains " +
      "in the biased film are nearly 100 times smaller.\n\n" +
      "Script says plainly where these come from: \"SEM assets from Chris Martin\". So this is a request, not a build.\n\n" +
      "Present them at matched magnification, or the 100x grain difference will not read.",
  },
  {
    key: "s4-knob-summary",
    name: "Summary pop-up — knob → main effect",
    type: "image2d",
    scenes: [4],
    brief:
      "The recap table that closes Scene 4: each process knob against its main effect.\n\n" +
      "Power → deposition rate. Chamber pressure → deposition rate, film stress, resistivity. Gas flow → process " +
      "pressure and, with reactive gasses, film composition. Substrate bias → adhesion and film density. " +
      "Temperature → [the script leaves this blank: \"[TOM: add the main effect of temperature here]\"].\n\n" +
      "Blocked on Tom for the temperature row, and he also owes a whole narration block on substrate temperature " +
      "earlier in this scene. Use the same five terms as the Scene 2 parameters pop-up.",
  },

  // ---- Scene 5
  {
    key: "s5-process-video",
    name: "2D video — sputter deposition process in the chamber",
    type: "video2d",
    scenes: [5],
    adopt: "Sputter deposition process in chamber",
    brief:
      "Plays during the hands-on scene, where the learner runs the tool from loading the wafer through to unloading it.\n\n" +
      "Scene 5's narration is still unwritten (\"[Write the narration for this scene here]\", speaker listed as Text / AI), " +
      "and the step sequence drives what this video needs to show, so it is worth settling the steps first.\n\n" +
      "Reference point from the script: similar to the youth outreach module, but with more steps.",
  },

  // ---- Scene 6
  {
    key: "s6-objectives-review",
    name: "Graphic — learning objectives review",
    type: "image2d",
    scenes: [6],
    brief:
      "The wrap-up card reviewing the module's five learning objectives: the fundamentals of sputter deposition; the " +
      "process parameters that change device outcomes; advanced techniques (reactive sputtering and bias); the key " +
      "components of a sputtering system including sputter up/down configuration; and operating the system.\n\n" +
      "Should mirror the objectives table at the top of the script so the learner recognises them.",
  },
];

const mod = await prisma.module.findFirst({
  where: { number: "PVD1" },
  include: { scenes: { orderBy: { order: "asc" } }, assets: { include: { sceneLinks: true } } },
});
if (!mod) {
  console.log("No PVD1 module found.");
  process.exit(1);
}

const sceneByOrder = new Map(mod.scenes.map((s) => [s.order, s]));
const existingByKey = new Map(mod.assets.filter((a) => a.sourceKey).map((a) => [a.sourceKey, a]));
const existingByName = new Map(mod.assets.map((a) => [a.name.trim(), a]));
let order = Math.max(0, ...mod.assets.map((a) => a.order));

const plan = { create: [], adopt: [], link: [], brief: [], skip: [] };

for (const a of ASSETS) {
  const sourceKey = `pvd1:${a.key}`;
  const sceneIds = a.scenes.map((n) => sceneByOrder.get(n)?.id).filter(Boolean);
  if (sceneIds.length !== a.scenes.length) {
    console.log(`! ${a.key}: missing scene(s) ${a.scenes.join(",")} — skipped`);
    continue;
  }
  let found = existingByKey.get(sourceKey);
  // Not claimed yet, but an older row says the same thing: take that one over.
  if (!found && a.adopt) {
    const old = existingByName.get(a.adopt.trim());
    if (old && !String(old.sourceKey ?? "").startsWith("pvd1:")) {
      plan.adopt.push({
        key: a.key,
        id: old.id,
        from: old.name,
        to: a.name,
        type: a.type,
        owner: a.owner ?? null,
        brief: old.brief?.trim() ? null : a.brief,
        sourceKey,
        addLinks: sceneIds.filter((id) => !old.sceneLinks.some((l) => l.sceneId === id)),
      });
      continue;
    }
  }
  if (!found) {
    plan.create.push({ ...a, sourceKey, sceneIds });
    continue;
  }
  const haveLinks = new Set(found.sceneLinks.map((l) => l.sceneId));
  const addLinks = sceneIds.filter((id) => !haveLinks.has(id));
  if (addLinks.length) plan.link.push({ key: a.key, id: found.id, addLinks });
  // Only writes a brief where there is none; never overwrites what a person has written.
  if (!found.brief?.trim()) plan.brief.push({ key: a.key, id: found.id, brief: a.brief });
  if (!addLinks.length && found.brief?.trim()) plan.skip.push(a.key);
}

console.log(`PVD1: ${mod.scenes.length} scenes, ${mod.assets.length} assets listed now.`);
console.log(
  `Would create ${plan.create.length}, take over ${plan.adopt.length} existing row(s), ` +
    `add scene links to ${plan.link.length}, fill ${plan.brief.length} briefs, leave ${plan.skip.length} alone.`
);
for (const c of plan.create) console.log(`  + ${c.name}  [scenes ${c.scenes.join(", ")}]`);
for (const a of plan.adopt) console.log(`  * "${a.from}"\n      -> "${a.to}"  [+${a.addLinks.length} scene link(s)]`);
for (const l of plan.link) console.log(`  ~ ${l.key}: +${l.addLinks.length} scene link(s)`);
for (const b of plan.brief) console.log(`  ~ ${b.key}: brief`);

if (!APPLY) {
  console.log("\nDry run. Re-run with --apply to write.");
  await prisma.$disconnect();
  process.exit(0);
}

for (const c of plan.create) {
  await prisma.moduleAsset.create({
    data: {
      moduleId: mod.id,
      name: c.name,
      type: c.type,
      owner: c.owner ?? null,
      brief: c.brief,
      sourceKey: c.sourceKey,
      order: ++order,
      sceneLinks: { create: c.sceneIds.map((sceneId, i) => ({ sceneId, order: i })) },
    },
  });
}
for (const a of plan.adopt) {
  await prisma.moduleAsset.update({
    where: { id: a.id },
    data: {
      name: a.to,
      type: a.type,
      sourceKey: a.sourceKey,
      ...(a.owner ? { owner: a.owner } : {}),
      ...(a.brief ? { brief: a.brief } : {}),
    },
  });
  if (a.addLinks.length) {
    await prisma.sceneAsset.createMany({ data: a.addLinks.map((sceneId) => ({ sceneId, assetId: a.id })), skipDuplicates: true });
  }
}
for (const l of plan.link) {
  await prisma.sceneAsset.createMany({ data: l.addLinks.map((sceneId) => ({ sceneId, assetId: l.id })), skipDuplicates: true });
}
for (const b of plan.brief) {
  await prisma.moduleAsset.update({ where: { id: b.id }, data: { brief: b.brief } });
}
console.log("\nApplied.");
await prisma.$disconnect();
