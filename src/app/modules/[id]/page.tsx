import { teamNames } from "@/lib/team";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getModule } from "@/lib/modules";
import { getScript } from "@/lib/scripts";
import { prisma } from "@/lib/prisma";
import { ModuleStatusSelect } from "@/components/module-status-select";
import { TaskList, type TaskRow } from "./task-list";
import { ModuleTaskBoard } from "@/components/module-task-board";
import { DocumentList, type DocumentRow } from "./document-list";
import { VersionList, type VersionRow } from "./version-list";
import { AssetList, type AssetRow } from "./asset-list";
import { sceneAssetCandidates } from "@/lib/assets";
import { ChangeOrderList } from "@/components/change-order-list";
import { getChangeOrderRows, getModuleOptions } from "@/lib/change-orders";
import { dayInZone, timeInZone, todayInZone } from "@/lib/dates";
import { requireUser } from "@/lib/session";
import { canSignOff } from "@/lib/signoff";
import { ModuleSignOff } from "./module-signoff";
import { dayLabel, getActivity } from "@/lib/activity-feed";
import { ActivityList } from "@/components/activity-list";
import { GanttChart } from "@/components/gantt-chart";
import { SceneActivity } from "@/components/scene-activity";
import { moduleTitle } from "@/lib/script-template";
import { listAlbums } from "@/lib/media";
import { AlbumCoverMosaic } from "@/app/media/albums/album-cover";
import { categoryCounts, getFeedbackRows } from "@/lib/feedback";
import { FeedbackList } from "@/components/feedback-list";
import { FeedbackBubbleChart } from "@/components/feedback-bubble-chart";
import { canViewDependencyGraph, getDependencyGraph } from "@/lib/dependency-graph";
import { DependencyGraph } from "@/components/dependency-graph";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">{title}</h2>
      {children}
    </section>
  );
}

function Lines({ text }: { text: string | null }) {
  if (!text) return <p className="text-sm text-zinc-400">Not provided</p>;
  return <p className="whitespace-pre-wrap text-sm">{text}</p>;
}

export default async function ModuleOverviewPage(props: PageProps<"/modules/[id]">) {
  const { id } = await props.params;
  const { submitted, saved, tasks: tasksView, asset: assetParam } = await props.searchParams;
  // ?asset=<id> comes from an @mention's link, and opens that asset's brief on arrival.
  const openBriefFor = Array.isArray(assetParam) ? assetParam[0] : assetParam;
  const taskBoard = tasksView === "board";
  const taskTimeline = tasksView === "timeline";
  const mod = await getModule(id);
  if (!mod) notFound();

  const objectives = mod.learningObjectives?.split("\n").filter(Boolean) ?? [];
  const script = await getScript(mod.id);
  const user = await requireUser();

  const showDependencyGraph = canViewDependencyGraph(user.email);
  const [
    taskRecords,
    ownerRows,
    documentRecords,
    versionRecords,
    changeOrders,
    moduleOptions,
    activity,
    assetRecords,
    albums,
    mediaByAsset,
    feedbackRows,
    dependencyGraph,
  ] = await Promise.all([
    prisma.task.findMany({
      where: { moduleId: mod.id },
      include: {
        attachments: { select: { id: true, name: true, mimeType: true }, orderBy: { addedAt: "asc" } },
        feedback: {
          select: { id: true, authorId: true, authorName: true, body: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: [{ dueDate: "asc" }, { order: "asc" }],
    }),
    prisma.task.findMany({
      where: { owner: { not: null } },
      distinct: ["owner"],
      select: { owner: true },
      orderBy: { owner: "asc" },
    }),
    prisma.documentLink.findMany({
      // Scripts and their drafts have their own tab; this is everything else.
      where: { moduleId: mod.id, type: { notIn: ["script", "script_draft"] } },
      include: { addedBy: { select: { name: true, email: true } } },
      orderBy: { addedAt: "asc" },
    }),
    prisma.moduleVersion.findMany({
      where: { moduleId: mod.id },
      orderBy: [{ releasedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
    }),
    // This module's change orders plus the ones that apply to every module
    getChangeOrderRows({ OR: [{ moduleId: mod.id }, { moduleId: null }] }),
    getModuleOptions(),
    getActivity({ moduleId: mod.id }, 10),
    prisma.moduleAsset.findMany({
      where: { moduleId: mod.id },
      include: {
        attachments: { select: { id: true, name: true, mimeType: true }, orderBy: { addedAt: "asc" } },
        sceneLinks: { select: { sceneId: true, note: true } },
        references: { orderBy: { addedAt: "asc" } },
        briefUpdatedBy: { select: { name: true, email: true } },
      },
      orderBy: { order: "asc" },
    }),
    listAlbums({ moduleId: mod.id }),
    // Media library items linked to one of this module's assets — the asset's own
    // picture, as opposed to the module-wide albums above. Queried through the links
    // rather than by module, because a shared piece of the UI kit is filed under
    // whichever module first used it and would otherwise vanish from the rest.
    prisma.assetMedia.findMany({
      where: { asset: { moduleId: mod.id } },
      orderBy: [{ order: "asc" }, { addedAt: "asc" }],
      select: {
        assetId: true,
        isCurrent: true,
        media: { select: { id: true, name: true, mimeType: true, driveFileId: true, url: true } },
      },
    }),
    getFeedbackRows({ task: { moduleId: mod.id } }, user.id),
    showDependencyGraph ? getDependencyGraph(mod.id) : Promise.resolve(null),
  ]);
  const assets: AssetRow[] = assetRecords.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    sceneIds: a.sceneLinks.map((l) => l.sceneId),
    sceneNotes: Object.fromEntries(a.sceneLinks.map((l) => [l.sceneId, l.note])),
    owner: a.owner ?? "",
    status: a.status,
    url: a.url ?? "",
    notes: a.notes ?? "",
    brief: a.brief ?? "",
    briefUpdatedAt: a.briefUpdatedAt ? a.briefUpdatedAt.toLocaleDateString() : null,
    briefUpdatedBy: a.briefUpdatedBy?.name ?? a.briefUpdatedBy?.email ?? null,
    references: a.references.map((r) => ({
      id: r.id,
      kind: r.kind,
      label: r.label,
      url: r.url,
      driveFileId: r.driveFileId,
      mimeType: r.mimeType,
      isCurrent: r.isCurrent,
    })),
    media: mediaByAsset
      .filter((l) => l.assetId === a.id)
      .map((l) => ({
        id: l.media.id,
        name: l.media.name,
        mimeType: l.media.mimeType,
        hasFile: Boolean(l.media.driveFileId),
        url: l.media.url,
        isCurrent: l.isCurrent,
      })),
  }));
  const listedKeys = new Set(assetRecords.map((a) => a.sourceKey));
  const assetsFromScenes = sceneAssetCandidates(mod.scenes).filter((c) => !listedKeys.has(c.sourceKey)).length;
  const sceneOptions = [...mod.scenes]
    .sort((a, b) => a.order - b.order)
    .map((s) => ({ id: s.id, label: `Scene ${s.order}${s.title ? `: ${s.title}` : ""}` }));
  const versions: VersionRow[] = versionRecords.map((v) => ({
    id: v.id,
    version: v.version,
    platform: v.platform ?? "",
    workspace: v.workspace ?? "",
    experienceId: v.experienceId ?? "",
    launchUrl: v.launchUrl ?? "",
    releasedAt: v.releasedAt ? v.releasedAt.toISOString().slice(0, 10) : "",
    notes: v.notes ?? "",
  }));
  const documents: DocumentRow[] = documentRecords.map((d) => ({
    id: d.id,
    type: d.type,
    label: d.label,
    url: d.url,
    addedBy: d.addedBy?.name ?? d.addedBy?.email ?? null,
  }));
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
  const tasks: TaskRow[] = taskRecords.map((t) => ({
    id: t.id,
    title: t.title,
    phase: t.phase,
    owner: t.owner ?? "",
    status: t.status,
    startDate: day(t.startDate),
    dueDate: day(t.dueDate),
    notes: t.notes ?? "",
    isPlaythrough: t.isPlaythrough,
    parentId: t.parentId,
    images: t.attachments,
    feedback: t.feedback.map((f) => ({
      id: f.id,
      authorName: f.authorName,
      when: `${dayLabel(dayInZone(f.createdAt))} at ${timeInZone(f.createdAt)}`,
      body: f.body,
      mine: f.authorId === user.id,
    })),
  }));
  // Suggest the team's names first, so new tasks name people the same way.
  const owners = [...new Set([...teamNames(), ...ownerRows.map((o) => o.owner!).filter(Boolean)])];
  const today = todayInZone();

  return (
    <main className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:px-6">
      {submitted && (
        <div
          role="status"
          className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200"
        >
          Discovery Form submitted. The module has been created.{" "}
          <Link href={`/scripts/${mod.id}`} className="font-medium underline underline-offset-4">
            Start its script →
          </Link>
        </div>
      )}
      {saved && (
        <div
          role="status"
          className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200"
        >
          Changes saved.
        </div>
      )}

      <header className="space-y-2">
        <Link
          href="/modules"
          className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          ← All modules
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            {mod.number && <span className="text-zinc-500">{mod.number} · </span>}
            {mod.name}
          </h1>
          <Link
            href={`/modules/${mod.id}/edit`}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            Edit
          </Link>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
          <ModuleStatusSelect moduleId={mod.id} status={mod.status} />
          {mod.audience && <span>Audience: {mod.audience}</span>}
          {mod.targetCompletion && <span>Target: {mod.targetCompletion}</span>}
          {mod.runtimeMinutes && <span>~{mod.runtimeMinutes} min</span>}
        </div>
      </header>

      <ModuleSignOff
        moduleId={mod.id}
        moduleTitle={mod.number ? `${mod.number} – ${mod.name}` : mod.name}
        signedOffAt={
          mod.signedOffAt ? `${dayLabel(dayInZone(mod.signedOffAt))} at ${timeInZone(mod.signedOffAt)}` : null
        }
        signedOffBy={mod.signedOffBy?.name ?? mod.signedOffBy?.email ?? null}
        canSignOff={canSignOff(user.email)}
      />

      <Link
        href={`/scripts/${mod.id}`}
        className="flex items-center justify-between gap-4 rounded-lg border border-zinc-300 bg-white px-4 py-3 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:hover:bg-zinc-900"
      >
        <span>
          <span className="font-medium">Script: </span>
          {script
            ? script.lastEdited
              ? `last edited ${new Date(script.lastEdited).toLocaleDateString()}${
                  script.lastEditedBy ? ` by ${script.lastEditedBy}` : ""
                }`
              : "linked"
            : "not started"}
        </span>
        <span className="text-zinc-500">{script ? "Open →" : "Start →"}</span>
      </Link>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Tasks & timeline</h2>
          <nav className="flex gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900" aria-label="Task view">
            {(
              [
                ["List", `/modules/${mod.id}`, !taskBoard && !taskTimeline],
                ["Board", `/modules/${mod.id}?tasks=board`, taskBoard],
                ["Timeline", `/modules/${mod.id}?tasks=timeline`, taskTimeline],
              ] as const
            ).map(([label, href, active]) => (
              <Link
                key={label}
                href={href}
                scroll={false}
                aria-current={active ? "page" : undefined}
                className={`rounded-md px-3 py-1 text-xs font-medium ${
                  active
                    ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
        <TaskList moduleId={mod.id} tasks={tasks} owners={owners} today={today} addOnly={taskBoard || taskTimeline} />
        {taskBoard && <ModuleTaskBoard module={mod} tasks={taskRecords} today={today} />}
        {taskTimeline && (
          <GanttChart
            today={today}
            tasks={taskRecords.map((t) => ({
              id: t.id,
              moduleId: mod.id,
              moduleLabel: moduleTitle(mod),
              title: t.title,
              phase: t.phase,
              status: t.status,
              owner: t.owner,
              start: day(t.startDate),
              due: day(t.dueDate),
              parent: t.parentId ? taskRecords.find((p) => p.id === t.parentId)?.title : null,
            }))}
          />
        )}
      </section>

      <section id="assets" className="scroll-mt-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Assets</h2>
          <p className="text-sm text-zinc-500">The images, videos and 3D objects this module needs. Tick each one when it&apos;s received.</p>
        </div>
        <AssetList
          moduleId={mod.id}
          assets={assets}
          scenes={sceneOptions}
          owners={owners}
          fromScenes={assetsFromScenes}
          mentionNames={teamNames()}
          openBriefFor={openBriefFor ?? null}
        />
      </section>

      <section id="feedback" className="scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Feedback</h2>
            <p className="text-sm text-zinc-500">Every playthrough write-up for this module, in one place.</p>
          </div>
          <Link href="/feedback" className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
            All modules →
          </Link>
        </div>
        <FeedbackBubbleChart counts={categoryCounts(feedbackRows)} />
        <FeedbackList rows={feedbackRows} />
      </section>

      {showDependencyGraph && dependencyGraph && (
        <section id="dependencies" className="scroll-mt-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Dependency graph</h2>
            <p className="text-sm text-zinc-500">
              How this module&apos;s tags/pieces depend on each other — independent of Uptale, laid out and
              saved by hand. Only visible to people building in Uptale.
            </p>
          </div>
          <DependencyGraph moduleId={mod.id} assets={assets.map((a) => ({ id: a.id, name: a.name }))} graph={dependencyGraph} />
        </section>
      )}

      {/* Albums attached to this module. Hidden when there are none, so a module that
          doesn't work in albums isn't given an empty box. */}
      {albums.length > 0 && (
        <section id="albums" className="scroll-mt-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Media albums</h2>
              <p className="text-sm text-zinc-500">Sets of media for this module, from the library.</p>
            </div>
            <Link href="/media/albums" className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
              All albums →
            </Link>
          </div>
          <ul className="flex flex-wrap gap-4">
            {albums.map((a) => (
              <li key={a.id} className="w-36">
                <Link href={`/media/albums/${a.id}`} className="group block">
                  <AlbumCoverMosaic
                    covers={a.covers}
                    className="aspect-square overflow-hidden rounded-lg border border-zinc-300 dark:border-zinc-700"
                  />
                  <p className="mt-1.5 text-sm font-medium break-words group-hover:underline underline-offset-4">
                    {a.name}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {a.count} item{a.count === 1 ? "" : "s"}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Section title="Documents">
        <DocumentList moduleId={mod.id} documents={documents} />
      </Section>

      <Section title="Versions">
        <VersionList moduleId={mod.id} versions={versions} today={today} />
      </Section>

      <Section title="Change orders">
        <ChangeOrderList items={changeOrders} modules={moduleOptions} today={today} defaultModuleId={mod.id} />
      </Section>

      <Section title="Activity">
        <ActivityList
          items={activity}
          dayLabels={Object.fromEntries([...new Set(activity.map((a) => a.day))].map((d) => [d, dayLabel(d)]))}
          showModule={false}
        />
        <Link
          href={`/activity?module=${mod.id}`}
          className="inline-block pt-1 text-sm text-zinc-500 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          Full history for this module →
        </Link>
      </Section>

      <Section title="What it's about">
        <Lines text={mod.description} />
      </Section>

      <Section title="Learning objectives">
        {objectives.length ? (
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {objectives.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </ol>
        ) : (
          <Lines text={null} />
        )}
      </Section>

      <Section title="Tools">
        <Lines text={mod.toolsUsed} />
      </Section>

      {mod.featuresDiscussed && (
        <Section title="Features discussed">
          <Lines text={mod.featuresDiscussed} />
        </Section>
      )}

      <Section title={`Scenes (${mod.scenes.length})`}>
        {mod.scenes.length === 0 && <Lines text={null} />}
        <ol className="space-y-3">
          {mod.scenes.map((s) => (
            <li
              key={s.id}
              className="rounded-lg border border-zinc-300 p-4 text-sm dark:border-zinc-700"
            >
              <p className="font-medium">
                {s.order}. {s.title || <span className="text-zinc-400">Untitled scene</span>}
              </p>
              <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[9rem_1fr]">
                {(
                  [
                    ["Description", s.description],
                    ["Location", s.location],
                    ["Speaker", s.speaker],
                    ["On-screen talent", s.talent],
                    ["Tool", s.toolUsed],
                    ["Scene type", s.backgroundMediaType],
                    ["Interactivity", s.interactivityLevel ? `Level ${s.interactivityLevel}` : null],
                    ["Highlighted", s.interactionHighlighted],
                    ["Activity notes", s.activities],
                    ["Learning objectives", s.learningObjectives],
                    ["Media assets", s.mediaAssets],
                    ["Notes", s.notes],
                  ] as const
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-zinc-500">{k}</dt>
                      <dd className="whitespace-pre-wrap">{v}</dd>
                    </div>
                  ))}
              </dl>
              <SceneActivity interactions={s.interactions} questions={s.questions} />
            </li>
          ))}
        </ol>
      </Section>
    </main>
  );
}
