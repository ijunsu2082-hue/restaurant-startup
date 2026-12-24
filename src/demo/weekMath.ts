import type { WeeklyReport } from '../sim/types';

const FULL_DAY: Record<string, string> = {
  Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday',
};
export const dayName = (short: string) => FULL_DAY[short] ?? short;

/** 11 -> "11 AM", 18 -> "6 PM" */
export const hourName = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;
export const hourShort = (h: number) => `${h % 12 || 12}${h % 24 < 12 ? 'a' : 'p'}`;
/** "6 to 9 PM", "11 AM to 2 PM" */
export function span(from: number, to: number): string {
  const a = hourName(from);
  const b = hourName(to);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} to ${b}` : `${a} to ${b}`;
}

export const waiters = (n: number) => `${n} ${n === 1 ? 'waiter' : 'waiters'}`;

export interface Change {
  day: number;
  from: number; // hour
  to: number; // hour, end
  /** Waiters to add (+) or take off (-). */
  by: number;
}

/** Neighbouring hours with the same gap between need and rota become one change someone could write on a rota. */
export function changesForDay(r: WeeklyReport, day: number): Change[] {
  const out: Change[] = [];
  r.hours.forEach((hour, h) => {
    const by = r.staff[day][h] - r.rota[day][h];
    const last = out.at(-1);
    if (by === 0) return;
    if (last && last.by === by && last.to === hour) last.to = hour + 1;
    else out.push({ day, from: hour, to: hour + 1, by });
  });
  return out;
}

export interface WeekFindings {
  /** The evening missing the most waiter-hours, at its worst hour. */
  short: { day: number; hour: number; by: number } | null;
  /** The longest stretch with waiters to spare, and every day that has that same stretch. */
  over: { days: number[]; from: number; to: number; by: number } | null;
  busiest: { day: number; hour: number; guests: number };
  shortHours: number;
  overHours: number;
}

export function findings(r: WeeklyReport): WeekFindings {
  const all = r.days.flatMap((_, d) => changesForDay(r, d));
  const hours = (list: Change[]) => list.reduce((n, c) => n + (c.to - c.from) * Math.abs(c.by), 0);
  const adds = all.filter((c) => c.by > 0);
  const cuts = all.filter((c) => c.by < 0);

  const evening = adds.some((c) => c.from >= 17) ? adds.filter((c) => c.from >= 17) : adds;
  const worstDay = r.days
    .map((_, day) => evening.filter((c) => c.day === day))
    .reduce((best, list) => (hours(list) > hours(best) ? list : best), []);
  const worst = worstDay.reduce<Change | null>((best, c) => (!best || c.by > best.by ? c : best), null);

  const loosest = cuts.reduce<Change | null>((best, c) => (!best || hours([c]) > hours([best]) ? c : best), null);
  const sameAs = (a: Change) => cuts.filter((c) => c.from === a.from && c.to === a.to && c.by === a.by).map((c) => c.day);

  const busiest = r.days
    .flatMap((_, day) => r.hours.map((hour, h) => ({ day, hour, guests: r.guests[day][h] })))
    .reduce((best, x) => (x.guests > best.guests ? x : best));

  return {
    short: worst && { day: worst.day, hour: worst.from, by: worst.by },
    over: loosest && { days: sameAs(loosest), from: loosest.from, to: loosest.to, by: -loosest.by },
    busiest,
    shortHours: hours(adds),
    overHours: hours(cuts),
  };
}

const partOfDay = (h: number) => (h >= 17 ? 'evening' : h >= 14 ? 'afternoon' : 'lunch');

/** [0, 1, 2] -> "Monday to Wednesday", [1, 4] -> "Tuesday and Friday" */
function dayList(r: WeeklyReport, days: number[]): string {
  const names = days.map((d) => dayName(r.days[d]));
  if (days.length > 2 && days.at(-1)! - days[0] === days.length - 1) return `${names[0]} to ${names.at(-1)}`;
  return names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export function headline(r: WeeklyReport, { short, over }: WeekFindings): string {
  const out: string[] = [];
  if (short) out.push(`${dayName(r.days[short.day])} ${partOfDay(short.hour)} is ${waiters(short.by)} short at ${hourName(short.hour)}.`);
  if (over) {
    const spare = short ? `${over.by} too many` : `${waiters(over.by)} too many`;
    out.push(`${dayList(r, over.days)} ${over.days.length > 1 ? 'have' : 'has'} ${spare} from ${span(over.from, over.to)}.`);
  }
  return out.join(' ') || 'The rota matches the guests in every hour of the week.';
}
