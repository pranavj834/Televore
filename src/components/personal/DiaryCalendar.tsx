"use client";

import Link from "@/components/shell/Link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, type CSSProperties } from "react";
import Picture from "@/components/catalog/Picture";
import Icon from "@/components/shell/Icon";
import { useLogger } from "@/components/shell/Logger";
import { plural } from "@/lib/catalog/format";
import { blockOf } from "@/lib/design/colors";
import { addToMonth, daysInMonth, firstWeekday, formatFullDay, formatMonth, fromDay, toDay, type Month } from "@/lib/personal/days";
import type { Diary, DiaryEntry } from "@/lib/personal/queries";
import { entryId, EntryLists } from "./EntryRow";
import { useToday } from "./useToday";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]; // as in the date field of the form
const monthPath = (month: Month, page = 1) => `/diary?month=${month}${page > 1 ? `&page=${page}` : ""}`;
const nameOf = (month: Month) => formatMonth(`${month}-01`);

// A month as a calendar, with its entries beside it, and those without a date.
export default function DiaryCalendar({ owner, month, entries, undated, items, earlier, later, page, pages }: Diary) {
  const router = useRouter();
  const today = useToday();
  const chosen = useSearchParams().has("month");
  const isLatest = today !== null && month >= today.slice(0, 7);

  // Without a month in the address, the server showed the current one in their time zone.
  // If it didn't know that yet, or they have just travelled, it can be another one here.
  const theirs = !chosen && today !== null && today.slice(0, 7) !== month ? today.slice(0, 7) : null;
  useEffect(() => {
    if (theirs) router.replace(monthPath(theirs));
  }, [theirs, router]);

  return (
    <div className="cal settle">
      <section className="sheet month" aria-labelledby="month-heading">
        <div className="head">
          <h2 id="month-heading" className="h2">{nameOf(month)}</h2>
          <div className="acts">
            <Link href={monthPath(addToMonth(month, -1))} scroll={false} aria-label="Previous month" className="icon-btn"><Icon name="left" /></Link>
            {isLatest ? (
              <span className="icon-btn opacity-30"><Icon name="right" /></span>
            ) : (
              <Link href={monthPath(addToMonth(month, 1))} scroll={false} aria-label="Next month" className="icon-btn"><Icon name="right" /></Link>
            )}
          </div>
        </div>
        <Days month={month} today={today} entries={entries} items={items} />
      </section>

      <section className="sheet list cut" aria-label="Entries">
        <EntryLists of={`${owner} diary`} path="/diary" items={items}>
          {(row) => (
            <>
              <h2 className="h2">{entries.length > 0 ? plural(entries.length, "entry", "entries") : "No entries this month"}</h2>
              {entries.length > 0 ? <ul aria-label={nameOf(month)}>{entries.map(row)}</ul> : <p className="dim">Pick a day in the calendar to log something.</p>}
              {entries.length === 0 && (earlier || later) && (
                <p className="mt-2 flex flex-wrap gap-x-5">
                  {[earlier, later].map((other) => other && <Link key={other} href={monthPath(other)} scroll={false} className="more-link">{nameOf(other)}</Link>)}
                </p>
              )}
              {undated.length > 0 && (
                <>
                  <h2 className="h2 undated">Without a date</h2>
                  <ul aria-label="Without a date">{undated.map(row)}</ul>
                </>
              )}
              {pages > 1 && (
                <nav aria-label="Entries without a date" className="pages">
                  {page > 1 && <Link rel="prev" href={monthPath(month, page - 1)} scroll={false} className="btn">Newer</Link>}
                  <span>{page} of {pages}</span>
                  {page < pages && <Link rel="next" href={monthPath(month, page + 1)} scroll={false} className="btn">Older</Link>}
                </nav>
              )}
            </>
          )}
        </EntryLists>
      </section>
    </div>
  );
}

function Days({ month, today, entries, items }: { month: Month; today: string | null } & Pick<Diary, "entries" | "items">) {
  const log = useLogger();
  const { year, month: number } = fromDay(`${month}-01`);

  // Goes to the first entry of a day, and lights it up.
  const find = ({ id }: DiaryEntry) => {
    const row = document.getElementById(entryId(id));
    if (!row) return;
    const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ block: "nearest", behavior: isCalm ? "auto" : "smooth" });
    row.classList.remove("ping");
    void row.offsetWidth; // so that the animation starts again
    row.classList.add("ping");
    row.querySelector<HTMLElement>("h3 a")?.focus({ preventScroll: true });
  };

  return (
    <div className="days">
      {WEEKDAYS.map((weekday) => <p key={weekday}>{weekday}</p>)}
      {Array.from({ length: firstWeekday(year, number) }, (_, i) => <i key={i} />)}
      {Array.from({ length: daysInMonth(year, number) }, (_, i) => {
        const day = toDay(year, number, i + 1);
        const its = entries.filter((entry) => entry.finishedOn === day);
        const full = formatFullDay(day);
        return its.length > 0 ? (
          <button key={day} type="button" data-day={day} data-show={items[its[0].about].item.showId} style={{ "--melt": blockOf(its[0].color) } as CSSProperties} onClick={() => find(its[0])} aria-label={`${full}: ${its.map(({ title }) => title).join(", ")}`} className="day has">
            <Picture sources={[its[0].poster]} shape="tall" label={its[0].title} sizes="(max-width: 1180px) 14vw, 120px" eager />
            <span className="chip">{i + 1}</span>
            {its.length > 1 && <em className="chip">+{its.length - 1}</em>}
          </button>
        ) : (
          <button key={day} type="button" data-day={day} disabled={today === null || day > today} onClick={() => log({ date: day })} aria-label={`Log something on ${full}`} className={`day ${day === today ? "today" : ""}`}>
            <span>{i + 1}</span>
            <Icon name="plus" />
          </button>
        );
      })}
    </div>
  );
}
