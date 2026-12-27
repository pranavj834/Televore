"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import type { Interest } from "@/generated/prisma/enums";
import { setInterestAction } from "@/lib/personal/actions";
import { save } from "./save";

const CHOICES: [Interest, string][] = [["INTERESTED", "Interested"], ["NOT_INTERESTED", "Not interested"]];

// Whether a show interests them. Choosing the same one again makes it neutral.
export default function InterestButtons({ showId, interest }: { showId: number; interest: Interest | null }) {
  const [shown, setShown] = useOptimistic(interest);
  const [, start] = useTransition();
  const saving = useRef<Interest | null>(null); // what was clicked last: a double click doesn't count twice
  const [problem, setProblem] = useState<string | null>(null);

  const choose = (choice: Interest) => {
    // Another choice does count. They're saved in order, so the last one stays.
    if (saving.current === choice) return;
    saving.current = choice;
    setProblem(null);
    const wanted = choice === shown ? null : choice;
    start(async () => {
      setShown(wanted);
      const answer = await save(() => setInterestAction({ showId, interest: wanted }));
      if (saving.current !== choice) return; // the last one has the last word
      saving.current = null;
      start(() => setProblem(answer.ok ? null : answer.message));
    });
  };

  return (
    <div>
      <div role="group" aria-label="Interest in this show" className="flex gap-2">
        {CHOICES.map(([choice, label]) => (
          <button
            key={choice}
            type="button"
            data-interest={choice}
            aria-pressed={shown === choice}
            onClick={() => choose(choice)}
            className="min-h-10 flex-auto rounded-full border border-line px-2 py-1.5 font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper"
          >
            {label}
          </button>
        ))}
      </div>
      {problem && <p role="alert" className="mt-3 text-pop">{problem}</p>}
    </div>
  );
}
