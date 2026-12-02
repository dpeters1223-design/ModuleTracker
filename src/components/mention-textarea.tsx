"use client";

import { useMemo, useRef, useState } from "react";

/**
 * The "@Full Name" composer, shared by task comments, album comments and asset briefs.
 * It lived inside task-comments.tsx until briefs needed it too.
 *
 * The names it suggests come from the team roster; `parseMentions` on the server does
 * the matching for real, so what gets typed here only has to be something that roster
 * recognises — "@Tom", "@Thomas Pennell" and "@Tom Pennell" all resolve to the same
 * person.
 */

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 " +
  "focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200 " +
  "dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-zinc-800";

/** Highlights "@Full Name" tokens so a mention reads as one even in plain text. */
export function withMentions(body: string, names: string[]) {
  if (!names.length) return body;
  const pattern = names
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const re = new RegExp(`@(${pattern})\\b`, "gi");
  const parts: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    if (m.index > last) parts.push(body.slice(last, m.index));
    parts.push(
      <span key={m.index} className="font-medium text-brand dark:text-gold">
        {m[0]}
      </span>
    );
    last = m.index + m[0].length;
  }
  parts.push(body.slice(last));
  return parts;
}

/** A plain textarea where typing "@" opens a dropdown of team names to mention. */
export function MentionTextarea({
  value,
  onChange,
  names,
  placeholder,
  autoFocus,
  label = "Comment",
  rows = "min-h-20",
  hint = "Type @ to mention someone — they'll get a message in the app, and on Slack if they use it.",
}: {
  value: string;
  onChange: (v: string) => void;
  names: string[];
  placeholder?: string;
  autoFocus?: boolean;
  /** Accessible name for the box — "Comment" reads wrong on a brief. */
  label?: string;
  /** Height class, so a brief can be taller than a comment. */
  rows?: string;
  hint?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [start, setStart] = useState(0);

  const matches = useMemo(
    () => (open ? names.filter((n) => n.toLowerCase().includes(query.toLowerCase())).slice(0, 6) : []),
    [open, names, query]
  );

  const checkTrigger = (text: string, caret: number) => {
    const upTo = text.slice(0, caret);
    const at = upTo.lastIndexOf("@");
    if (at === -1 || /\s/.test(upTo.slice(at + 1)) || (at > 0 && /\S/.test(upTo[at - 1]) && upTo[at - 1] !== "\n")) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setQuery(upTo.slice(at + 1));
    setStart(at);
  };

  const pick = (name: string) => {
    const caret = ref.current?.selectionStart ?? value.length;
    const next = `${value.slice(0, start)}@${name} ${value.slice(caret)}`;
    onChange(next);
    setOpen(false);
    requestAnimationFrame(() => {
      const pos = start + name.length + 2;
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="relative">
      <textarea
        ref={ref}
        aria-label={label}
        className={`${inputCls} ${rows}`}
        placeholder={placeholder}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => {
          onChange(e.target.value);
          checkTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onKeyUp={(e) => checkTrigger(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && matches.length > 0 && (
        <ul className="absolute z-10 mt-1 w-56 overflow-hidden rounded-md border border-zinc-300 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
          {matches.map((n) => (
            <li key={n}>
              <button
                type="button"
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(n)}
              >
                {n}
              </button>
            </li>
          ))}
        </ul>
      )}
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}
