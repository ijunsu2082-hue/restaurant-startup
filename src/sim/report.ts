import type { WeeklyReport } from './types';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 12 }, (_, i) => 11 + i);

/** Guests in the room during each hour of an ordinary Thursday, 11:00 to 22:00. */
const ORDINARY = [9, 24, 23, 12, 7, 8, 18, 31, 34, 30, 18, 8];
/** How each day differs from that, before and after 17:00. */
const DAYTIME = [0.7, 0.78, 0.88, 0.96, 1.12, 1.35, 1.72];
const EVENING = [0.6, 0.72, 0.86, 1, 1.6, 1.72, 0.92];

const GUESTS_PER_WAITER = 14;
const MIN_WAITERS = 2;

/** Small fixed wobble so the grid does not look computed. Between -1 and 1. */
const wobble = (day: number, hour: number) => Math.sin(day * 12.9898 + hour * 78.233);

/** Made-up week for a neighbourhood restaurant. The same every time. */
export function weeklyReport(): WeeklyReport {
  const guests = DAYS.map((_, d) =>
    HOURS.map((h, i) => Math.round(ORDINARY[i] * (h < 17 ? DAYTIME[d] : EVENING[d]) * (1 + 0.05 * wobble(d, h)))),
  );
  const staff = guests.map((row) => row.map((g) => Math.max(MIN_WAITERS, Math.ceil(g / GUESTS_PER_WAITER))));
  // The same shifts every day: two to open and close, three in between.
  const rota = DAYS.map(() => HOURS.map((h) => (h === 11 || h === 22 ? 2 : 3)));
  return {
    days: [...DAYS],
    hours: [...HOURS],
    guests,
    staff,
    rota,
    avgGreetByDay: [124, 131, 158, 176, 254, 281, 203],
  };
}
