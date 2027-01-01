"use client";

import Icon from "@/components/shell/Icon";
import { useLogger } from "@/components/shell/Logger";
import type { CatalogItem } from "@/lib/personal/queries";

// Opens the form for logging the show, season or episode a page is about.
export default function LogItemButton({ item, main = true }: { item: CatalogItem; main?: boolean }) {
  const log = useLogger();
  return (
    <button type="button" data-log onClick={() => log({ item })} className={main ? "btn main" : "btn"}>
      <Icon name="pen" />
      Log, rate or review
    </button>
  );
}
