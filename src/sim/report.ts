import type { WeeklyReport } from './types';

// Stub: replaced by the simulation agent.
export function weeklyReport(): WeeklyReport {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hours = Array.from({ length: 12 }, (_, i) => 11 + i);
  const grid = (v: number) => days.map(() => hours.map(() => v));
  return { days, hours, guests: grid(20), staff: grid(3), rota: grid(3), avgGreetByDay: days.map(() => 180) };
}
