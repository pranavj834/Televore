"use client";

import { useRef } from "react";
import Icon from "@/components/shell/Icon";
import { MAX_QUERY_LENGTH } from "@/lib/catalog/browse";

// Searches what someone has themselves, on the page where that is. (The field at the top
// of every page finds shows in the catalog.) Escape empties it.
export default function FindField({ label, value, onChange, busy }: { label: string; value: string; onChange: (typed: string) => void; busy: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <label className="find-box own" data-busy={busy || undefined}>
      <Icon name="search" />
      <input
        ref={field}
        type="search"
        name="find"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || value === "") return;
          event.preventDefault();
          onChange("");
        }}
        maxLength={MAX_QUERY_LENGTH}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
      />
      {value !== "" && (
        <button
          type="button"
          aria-label="Clear the search"
          onClick={() => {
            onChange("");
            field.current?.focus();
          }}
        >
          <Icon name="x" />
        </button>
      )}
    </label>
  );
}
