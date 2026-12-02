"use client";

import { useState, useTransition } from "react";
import { MentionTextarea, withMentions } from "@/components/mention-textarea";
import { addTaskComment, deleteTaskComment, updateTaskComment } from "./comment-actions";

export type CommentRow = {
  id: string;
  authorName: string | null;
  /** Already formatted server-side, in the team's time zone. */
  when: string;
  body: string;
  /** Whether the person reading this is the one who wrote it. */
  mine: boolean;
};

const btn = "rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const primaryBtn = `${btn} bg-brand text-white hover:bg-brand-hover dark:bg-gold dark:text-brand dark:hover:bg-gold-dark`;
const secondaryBtn = `${btn} border border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800`;

function Entry({ moduleId, entry, names }: { moduleId: string; entry: CommentRow; names: string[] }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(entry.body);
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  if (editing) {
    return (
      <form
        className="space-y-2 rounded-md border border-zinc-300 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950"
        onSubmit={(e) => {
          e.preventDefault();
          startTransition(async () => {
            const res = await updateTaskComment(moduleId, entry.id, body);
            if (res.errors?.length) return setErrors(res.errors);
            setErrors([]);
            setEditing(false);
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
        <MentionTextarea value={body} onChange={setBody} names={names} autoFocus />
        <div className="flex gap-2">
          <button type="submit" className={primaryBtn} disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className={secondaryBtn}
            disabled={pending}
            onClick={() => {
              setBody(entry.body);
              setEditing(false);
              setErrors([]);
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <article className="rounded-md border border-zinc-300 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950">
      <header className="mb-1.5 flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold">{entry.authorName ?? "Someone"}</p>
        <div className="flex shrink-0 items-baseline gap-3">
          <span className="text-xs text-zinc-500">{entry.when}</span>
          {entry.mine && (
            <>
              <button type="button" className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100" onClick={() => setEditing(true)}>
                Edit
              </button>
              <button
                type="button"
                className="text-xs text-zinc-500 hover:text-red-700 dark:hover:text-red-400"
                disabled={pending}
                onClick={() => {
                  if (!confirm("Delete this comment?")) return;
                  startTransition(async () => void (await deleteTaskComment(moduleId, entry.id)));
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
      </header>
      <p className="text-sm whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{withMentions(entry.body, names)}</p>
    </article>
  );
}

/** Comments on a task, with @mentions that Slack-ping the person named. */
export function TaskComments({
  moduleId,
  taskId,
  entries,
  names,
}: {
  moduleId: string;
  taskId: string;
  entries: CommentRow[];
  /** Team names offered in the @mention dropdown. */
  names: string[];
}) {
  const [writing, setWriting] = useState(false);
  const [body, setBody] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
        Comments{entries.length > 0 && ` · ${entries.length}`}
      </h2>
      {entries.length === 0 && !writing && <p className="text-sm text-zinc-500">No comments yet.</p>}
      {entries.map((e) => (
        <Entry key={e.id} moduleId={moduleId} entry={e} names={names} />
      ))}

      {writing ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            startTransition(async () => {
              const res = await addTaskComment(moduleId, taskId, body);
              if (res.errors?.length) return setErrors(res.errors);
              setErrors([]);
              setBody("");
              setWriting(false);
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
          <MentionTextarea
            value={body}
            onChange={setBody}
            names={names}
            placeholder="Add a comment… type @ to tag someone"
            autoFocus
          />
          <div className="flex gap-2">
            <button type="submit" className={primaryBtn} disabled={pending || !body.trim()}>
              {pending ? "Posting…" : "Post comment"}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              disabled={pending}
              onClick={() => {
                setWriting(false);
                setErrors([]);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className={secondaryBtn} onClick={() => setWriting(true)}>
          + Add comment
        </button>
      )}
    </section>
  );
}
