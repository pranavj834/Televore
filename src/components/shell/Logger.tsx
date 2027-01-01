"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import Picture from "@/components/catalog/Picture";
import EntryForm, { newDraft, type Draft } from "@/components/personal/EntryForm";
import { localToday, type Day } from "@/lib/personal/days";
import { diaryPath } from "@/lib/personal/diaryPath";
import type { CatalogItem, LogChoices, LogItem, LogShow } from "@/lib/personal/queries";
import Icon from "./Icon";
import { useToast } from "./Toaster";

// What to log: a show, season or episode, or whatever is likely. And when.
type Request = { item?: CatalogItem; date?: Day };
const LoggerContext = createContext<(request?: Request) => void>(() => {});
export const useLogger = () => useContext(LoggerContext);

// On the page of a show, season or episode, it's probably about that. After its
// number, an address can have the ID of a season or episode: see paths.ts.
function itemAt(pathname: string): CatalogItem | undefined {
  const [, ...found] = /^\/shows\/(\d+)(?:\/seasons\/(\d+)(?:-\d+)?(?:\/episodes\/(\d+)(?:-\d+)?)?)?$/.exec(pathname) ?? [];
  const [showId, seasonNumber, episodeNumber] = found.map((number) => (number === undefined ? undefined : Number(number)));
  return showId === undefined ? undefined : { showId, seasonNumber, episodeNumber };
}

export function LogButton() {
  const log = useLogger();
  const pathname = usePathname();
  const item = itemAt(pathname);
  return (
    <button type="button" data-log-any aria-label="Log something" onClick={() => log(item ? { item } : undefined)} className="btn main log-button">
      <Icon name="plus" />
      <span>Log</span>
    </button>
  );
}

async function ask<T>(address: string): Promise<T> {
  const response = await fetch(address, { cache: "no-store" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

type Opened = { owner: string; date: Day; draft: Draft; choices: LogChoices; item: CatalogItem; show: LogShow };

const isSame = (a: CatalogItem, b: CatalogItem) => a.showId === b.showId && a.seasonNumber === b.seasonNumber && a.episodeNumber === b.episodeNumber;

// The form for logging something, which can be opened from every page. It belongs
// to the frame, so that what's written in it stays if the page changes. `owner` is
// who is signed in: if their session ends, the form stays, but not for someone else.
export function Logger({ owner, children }: { owner: string | null; children: ReactNode }) {
  const toast = useToast();
  const pathname = usePathname();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [loading, setLoading] = useState<CatalogItem | null>(null); // what was chosen, until it's there

  if (opened && owner !== null && owner !== opened.owner) setOpened(null);

  const open = useCallback(async (request: Request = {}) => {
    if (owner === null) return;
    try {
      const choices = await ask<LogChoices>("/api/log");
      const item = request.item ?? choices.suggested ?? { showId: choices.shows[0].id };
      const show = await ask<LogShow>(addressOf(item));
      const date = request.date ?? localToday();
      setOpened({ owner, date, draft: newDraft({ finishedOn: date }), choices, item, show });
    } catch {
      toast({ text: "The form couldn’t be opened. Check your connection, or try again in a moment." });
    }
  }, [owner, toast]);

  const choose = async (item: CatalogItem) => {
    setLoading(item);
    try {
      const show = await ask<LogShow>(addressOf(item));
      setOpened((now) => now && { ...now, item, show });
    } catch {
      toast({ text: "That couldn’t be loaded. Try again in a moment." });
    }
    setLoading((now) => (now && isSame(now, item) ? null : now));
  };

  const facts = opened && factsOf(opened.show, opened.item);
  return (
    <LoggerContext value={open}>
      {children}
      {opened && (
        <EntryForm
          key={opened.draft.requestId}
          item={facts!.item}
          title="Log something"
          path={pathname}
          initial={opened.draft}
          entries={facts!.viewings}
          aired={facts!.aired}
          unwatched={facts!.unwatched}
          airDays={[facts!.firstAired]}
          blocked={loading !== null ? "loading" : facts!.isAvailable ? undefined : "Not out yet."}
          artwork={<Picture sources={[opened.show.posterUrl]} shape="tall" label={opened.show.title} sizes="46px" className="w-11.5 flex-none rounded-lg" />}
          picker={<Picker choices={opened.choices} show={opened.show} item={loading ?? opened.item} onChoose={choose} />}
          onChange={() => {}}
          onClose={(saved, finishedOn) => {
            setOpened(null);
            setLoading(null);
            if (saved) toast({ text: "Saved to your diary.", action: { label: "See it", href: diaryPath(finishedOn) } });
          }}
        />
      )}
    </LoggerContext>
  );
}

const addressOf = ({ showId, seasonNumber }: CatalogItem) => `/api/log/${showId}${seasonNumber === undefined ? "" : `?season=${seasonNumber}`}`;

// What's known about the chosen item, with the IDs of its season or episode: see
// CatalogItem. If the catalog no longer has it, it's about what it's part of.
function factsOf(show: LogShow, { showId, episodeNumber }: CatalogItem): LogItem & { item: CatalogItem } {
  const { season } = show;
  if (!season) return { ...show, item: { showId } };
  const { seasonNumber } = season;
  const episode = season.episodes.find((other) => other.episodeNumber === episodeNumber);
  if (episode) return { ...episode, item: { showId, seasonNumber, episodeNumber, rowId: episode.id } };
  return { ...season, item: { showId, seasonNumber, rowId: show.seasons.find((other) => other.seasonNumber === seasonNumber)?.id } };
}

function Picker({ choices, show, item, onChoose }: { choices: LogChoices; show: LogShow; item: CatalogItem; onChoose: (item: CatalogItem) => void }) {
  const isShow = show.id === item.showId; // and not one still being loaded
  const inSeason = isShow && show.season?.seasonNumber === item.seasonNumber ? show.season : null;
  const number = (value: string) => (value === "" ? undefined : Number(value));
  return (
    <div className="space-y-3">
      <Choice label="Show" name="show" value={item.showId} onChange={(value) => onChoose({ showId: Number(value) })}>
        {choices.shows.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </Choice>
      <div className="grid grid-cols-2 gap-3">
        <Choice label="Season" name="season" value={item.seasonNumber ?? ""} onChange={(value) => onChoose({ showId: item.showId, seasonNumber: number(value) })}>
          <option value="">Whole show</option>
          {isShow && show.seasons.map(({ seasonNumber, name }) => <option key={seasonNumber} value={seasonNumber}>{name}</option>)}
        </Choice>
        <Choice label="Episode" name="episode" value={item.episodeNumber ?? ""} disabled={!inSeason} onChange={(value) => onChoose({ ...item, episodeNumber: number(value) })}>
          <option value="">{item.seasonNumber === undefined ? "All episodes" : "Whole season"}</option>
          {inSeason?.episodes.map(({ episodeNumber, title, isAvailable }) => <option key={episodeNumber} value={episodeNumber} disabled={!isAvailable}>{episodeNumber}. {title}</option>)}
        </Choice>
      </div>
    </div>
  );
}

function Choice({ label, name, value, disabled, onChange, children }: { label: string; name: string; value: string | number; disabled?: boolean; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <label className="label">
      {label}
      <span className="relative mt-1.5 block">
        <select name={name} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="field select-like text-base">
          {children}
        </select>
        <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rotate-90 [&_.i]:size-4"><Icon name="right" /></span>
      </span>
    </label>
  );
}
