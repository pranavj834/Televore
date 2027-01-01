"use client";

import { useRef, useTransition } from "react";
import { useToast } from "@/components/shell/Toaster";
import { signInPath } from "@/lib/auth/rules";
import { undoMarkWatchedAction } from "@/lib/personal/actions";
import { save, type Refused } from "./save";

// Changes something on the server. `now` shows it at once (with useOptimistic), and
// it goes back by itself if it couldn't be saved; a message then says why. `key`
// is what's being changed: while that's being saved, more clicks do nothing,
// and it returns false. `again` is offered if it fails, for what has no button
// of its own to try once more, such as "Undo".
export function useChange() {
  const toast = useToast();
  const [, start] = useTransition();
  const saving = useRef(new Set<string | number>());

  return function change<T extends { ok: true }>(key: string | number, action: () => Promise<T | Refused>, { now, done, again }: { now?: () => void; done?: (answer: T) => void; again?: () => void } = {}) {
    if (saving.current.has(key)) return false;
    saving.current.add(key);
    toast(null);
    start(async () => {
      now?.();
      const answer = await save(action);
      saving.current.delete(key);
      start(() => {
        if (answer.ok) return done?.(answer);
        const here = window.location.pathname + window.location.search;
        toast({ text: answer.message, action: answer.signedOut ? { label: "Sign in", href: signInPath(here) } : again && { label: "Try again", run: again } });
      });
    });
    return true;
  };
}

// The "Undo" for episodes that were just marked as watched.
export function useUndoMarks() {
  const change = useChange();
  return (added: number[]) => {
    const run = () => void change("undo", () => undoMarkWatchedAction(added), { again: run });
    return { label: "Undo", run };
  };
}
