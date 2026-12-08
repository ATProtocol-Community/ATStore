import { useEffect, useRef, useState } from "react";

/**
 * Local draft for a text query that lives in the URL. Typing updates the draft
 * right away and commits it (trimmed) after `delayMs` of quiet.
 *
 * A commit only reaches `query` once the route loader resolves, which can be
 * well after the user has kept typing. Those echoes of our own commits are
 * ignored so they can't overwrite newer keystrokes (or eat a trailing space).
 * Any other change to `query` — a "clear search" button, back/forward — still
 * replaces the draft.
 */
export function useDebouncedQueryDraft(
  query: string,
  commit: (next: string) => void,
  delayMs: number,
) {
  const [draft, setDraft] = useState(query);
  const lastCommitted = useRef(query);
  const inFlight = useRef(new Set<string>());
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    if (inFlight.current.has(query)) {
      if (query === lastCommitted.current) inFlight.current.clear();
      return;
    }
    if (query === lastCommitted.current) return;
    inFlight.current.clear();
    lastCommitted.current = query;
    setDraft(query);
  }, [query]);

  useEffect(() => {
    const next = draft.trim();
    if (next === lastCommitted.current) return;
    const timeout = setTimeout(() => {
      lastCommitted.current = next;
      inFlight.current.add(next);
      commitRef.current(next);
    }, delayMs);
    return () => clearTimeout(timeout);
  }, [draft, delayMs]);

  return [draft, setDraft] as const;
}
