"use client";

import type { ComponentProps } from "react";
import { EntryLists } from "@/components/personal/EntryRow";
import type { Entries } from "@/lib/personal/queries";

// Everything someone logged about a show, season or episode, and what's in it.
export default function ShowEntries({ owner, path, of, entries, items }: Entries & { owner: string; path: string; of: NonNullable<ComponentProps<typeof EntryLists>["onPageOf"]> }) {
  return (
    <section className="sheet" aria-labelledby="entries-heading">
      <h2 id="entries-heading" className="h2 mb-2">Your entries</h2>
      <EntryLists onPageOf={of} of={`${owner} ${path} entries`} path={path} items={items}>
        {(row) => <ul>{entries.map(row)}</ul>}
      </EntryLists>
    </section>
  );
}
