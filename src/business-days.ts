import { addDays, weekdayOf } from "./clock";

/**
 * Public holidays per region, when nobody reads cold email. The interview picks one (outreach settings `holidays`);
 * extra days can be added there. Extend the list when a year runs out.
 */
export const HOLIDAYS: Record<string, string[]> = {
  none: [],
  us: ["2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-10-11", "2027-11-11", "2027-11-25", "2027-12-24"],
  canada: ["2026-12-25", "2026-12-28", "2027-01-01", "2027-03-26", "2027-05-24", "2027-07-01", "2027-08-02", "2027-09-06", "2027-10-11", "2027-12-27", "2027-12-28"],
  quebec: ["2026-12-25", "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-24", "2027-06-24", "2027-07-01", "2027-09-06", "2027-10-11", "2027-12-27"],
  uk: ["2026-12-25", "2026-12-28", "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28"],
};

/** Inclusive date ranges with no sending (e.g. a holiday closure). */
export type Blackout = [string, string];

export interface Calendar {
  holidays: string[];
  blackouts: Blackout[];
}

export function isBusinessDay(date: string, cal: Calendar): boolean {
  const wd = weekdayOf(date);
  if (wd === 0 || wd === 6) return false;
  if (cal.holidays.includes(date)) return false;
  return !cal.blackouts.some(([from, to]) => date >= from && date <= to);
}

/** The first business day on or after `date`. */
export function nextBusinessDay(date: string, cal: Calendar): string {
  let d = date;
  for (let i = 0; i < 400 && !isBusinessDay(d, cal); i++) d = addDays(d, 1);
  return d;
}

/** Business day number `day` of a sequence whose day 1 is `start` (day 5 = four business days later). */
export function businessDay(start: string, day: number, cal: Calendar): string {
  let d = nextBusinessDay(start, cal);
  for (let left = day - 1; left > 0; left--) d = nextBusinessDay(addDays(d, 1), cal);
  return d;
}

/**
 * `count` send times spread across [startMin, endMin) local minutes: one slot each, a random point inside it, so the
 * day's emails never go out in a burst.
 */
export function spreadMinutes(count: number, startMin: number, endMin: number, random: () => number = Math.random): number[] {
  if (count <= 0) return [];
  const width = (endMin - startMin) / count;
  return Array.from({ length: count }, (_, i) => Math.floor(startMin + width * i + random() * width * 0.9));
}
