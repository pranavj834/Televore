// Calendar days, as text like "2026-12-23". A day has no time or time zone,
// so it can't shift when it's sent, saved or shown.

export type Day = string;
export type Month = string; // "2026-12"

// Which days can be chosen: from the day something first aired, if that's known,
// to today.
export type Range = { earliest: Day | null; today: Day };
const FIRST_DAY: Day = "1000-01-01"; // years have four digits

const two = (n: number) => String(n).padStart(2, "0");
// `month` goes from 1 to 12, here and below.
export const toDay = (year: number, month: number, day: number): Day => `${String(year).padStart(4, "0")}-${two(month)}-${two(day)}`;
export const fromDay = (day: Day) => {
  const [year, month, date] = day.split("-").map(Number);
  return { year, month, day: date };
};

export const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

// A day that exists: not February 30, for example.
export function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const { year, month, day } = fromDay(text);
  return text >= FIRST_DAY && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export const isMonth = (text: string) => isDay(`${text}-01`);

export function addToMonth(month: Month, count: number): Month {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + count;
  return toDay(Math.floor(at / 12), (at % 12) + 1, 1).slice(0, 7);
}

// Today, where this code runs. In the browser, that's the person's own day.
export const localToday = (now = new Date()): Day => toDay(now.getFullYear(), now.getMonth() + 1, now.getDate());

// The cookie that says which time zone someone is in: see TimeZone.tsx.
export const TIME_ZONE = "time-zone";

// Today in a time zone like "Asia/Kolkata", or in UTC if there's no such zone.
export function todayIn(timeZone: string, now = new Date()): Day {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return toDay(part("year"), part("month"), part("day"));
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export const firstDay = ({ earliest }: Range): Day => earliest ?? FIRST_DAY;

export const clampDay = (day: Day, range: Range): Day =>
  day > range.today ? range.today : day < firstDay(range) ? firstDay(range) : day;

// The nearest day that exists and can be chosen: January 31, a month later,
// becomes February 28.
export const nearestDay = (year: number, month: number, day: number, range: Range): Day =>
  clampDay(toDay(year, month, Math.min(day, daysInMonth(year, month))), range);

// From the first known air date on. Null if there's none: then there's nothing
// to go by. Something can have aired "tomorrow" for someone west of it, so
// today is always possible.
export function rangeFor(airDays: (Day | null)[], today: Day): Range {
  const known = airDays.filter((day) => day !== null).sort();
  return { earliest: known.length === 0 ? null : known[0] > today ? today : known[0], today };
}

export function addDays(from: Day, count: number): Day {
  const { year, month, day } = fromDay(from);
  return new Date(Date.UTC(year, month - 1, day + count)).toISOString().slice(0, 10);
}

export function addMonths(from: Day, count: number, range: Range): Day {
  const { year, month, day } = fromDay(from);
  const months = year * 12 + (month - 1) + count;
  return nearestDay(Math.floor(months / 12), (months % 12) + 1, day, range);
}

// The weekday a month starts on: 0 for Sunday.
export const firstWeekday = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).getUTCDay();

export const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(Date.UTC(2020, i, 1)),
);

const SHORT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const FULL = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" });
export const formatDay = (day: Day) => SHORT.format(new Date(day)); // "Dec 23, 2026"
export const formatMonth = (day: Day) => {
  const { year, month } = fromDay(day);
  return `${MONTHS[month - 1]} ${year}`; // "December 2026"
};
export const formatFullDay = (day: Day) => FULL.format(new Date(day)); // "Wednesday, December 23, 2026"
